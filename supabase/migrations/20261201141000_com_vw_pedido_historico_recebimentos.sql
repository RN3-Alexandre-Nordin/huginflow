-- H04: uma linha por item de recebimento comercial.
-- Acumulado sobre todo o histórico do item, não sobre a página da interface.
-- Leituras, caixas e destinos entram agregados. Não há JOIN 1:N solto.
-- quantidade_pedido_atual é o saldo comercial vigente, não um snapshot imutável.
-- Movimento de estoque e divergência de caixa ficam fora desta view.

CREATE OR REPLACE VIEW public.com_vw_pedido_historico_recebimentos
WITH (security_invoker = true) AS
SELECT
  base.empresa_id,
  base.pedido_id,
  base.pedido_item_id,
  base.recebimento_id,
  base.recebimento_item_id,
  base.sku_id,
  base.sku_codigo,
  base.descricao,
  base.unidade,
  base.efetivado_em,
  base.usuario_id,
  base.usuario_nome,
  base.observacao,
  base.quantidade_pedido_atual,
  base.quantidade_evento,
  base.quantidade_acumulada,
  (base.quantidade_pedido_atual - base.quantidade_acumulada) AS quantidade_pendente_apos,
  base.divergencia_quantidade,
  base.divergencia_preco,
  ops.caixas,
  ops.destinos,
  ops.quantidade_fisica
FROM (
  SELECT
    ri.empresa_id,
    r.pedido_id,
    ri.pedido_item_id,
    ri.recebimento_id,
    ri.id AS recebimento_item_id,
    i.sku_id,
    s.codigo AS sku_codigo,
    i.descricao,
    i.unidade,
    r.created_at AS efetivado_em,
    r.usuario_id,
    u.nome_completo AS usuario_nome,
    r.observacao,
    i.quantidade AS quantidade_pedido_atual,
    ri.quantidade AS quantidade_evento,
    ri.divergencia_quantidade,
    ri.divergencia_preco,
    SUM(ri.quantidade) OVER (
      PARTITION BY ri.empresa_id, ri.pedido_item_id
      ORDER BY r.created_at ASC, ri.id ASC
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS quantidade_acumulada
  FROM public.com_recebimento_itens ri
  JOIN public.com_recebimentos r
    ON r.id = ri.recebimento_id
   AND r.empresa_id = ri.empresa_id
  JOIN public.com_pedido_itens i
    ON i.id = ri.pedido_item_id
   AND i.empresa_id = ri.empresa_id
   AND i.pedido_id = r.pedido_id
  LEFT JOIN public.cad_skus s
    ON s.id = i.sku_id
   AND s.empresa_id = i.empresa_id
  LEFT JOIN public.usuarios u
    ON u.id = r.usuario_id
   AND u.empresa_id = r.empresa_id
  WHERE ri.empresa_id = public.current_user_empresa_id()
    AND public.check_permission('compras_pedidos', 'view')
) base
LEFT JOIN LATERAL (
  SELECT
    (
      SELECT SUM(l.quantidade)
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = base.empresa_id
        AND l.recebimento_id = base.recebimento_id
        AND l.pedido_item_id = base.pedido_item_id
        AND l.quantidade_recebida IS NOT NULL
    ) AS quantidade_fisica,
    (
      SELECT COALESCE(
        jsonb_agg(jsonb_build_object('id', x.id, 'codigo', x.codigo) ORDER BY x.codigo),
        '[]'::jsonb
      )
      FROM (
        SELECT DISTINCT c.id, c.codigo
        FROM public.com_importado_leituras l
        JOIN public.com_caixas c
          ON c.id = l.caixa_id
         AND c.empresa_id = l.empresa_id
        WHERE l.empresa_id = base.empresa_id
          AND l.recebimento_id = base.recebimento_id
          AND l.pedido_item_id = base.pedido_item_id
          AND l.quantidade_recebida IS NOT NULL
      ) x
    ) AS caixas,
    (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'local_id', y.local_id,
            'nome', y.nome,
            'temporario', (y.local_temporario IS NOT NULL),
            'codigo_temporario', y.local_temporario
          )
          ORDER BY y.nome, y.local_temporario
        ),
        '[]'::jsonb
      )
      FROM (
        SELECT DISTINCT l.local_id, loc.nome, l.local_temporario
        FROM public.com_importado_leituras l
        LEFT JOIN public.cad_locais_estoque loc
          ON loc.id = l.local_id
         AND loc.empresa_id = l.empresa_id
        WHERE l.empresa_id = base.empresa_id
          AND l.recebimento_id = base.recebimento_id
          AND l.pedido_item_id = base.pedido_item_id
          AND l.quantidade_recebida IS NOT NULL
      ) y
    ) AS destinos
) ops ON true;

COMMENT ON VIEW public.com_vw_pedido_historico_recebimentos IS
  'Uma linha por com_recebimento_itens. Acumulado cronológico por empresa e item do pedido. Caixas e destinos agregados a partir de leituras já vinculadas ao recebimento. quantidade_fisica é NULL sem leitura classificada. codigo_temporario preserva local_temporario. security_invoker. Sem movimento de estoque e sem divergência de caixa.';

REVOKE ALL ON public.com_vw_pedido_historico_recebimentos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.com_vw_pedido_historico_recebimentos TO authenticated;
