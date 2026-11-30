-- Pacote 4.3.3. A consolidação do relatório passa para a view.
-- A RPC permanece para o contrato { rows, resumo, error } da tela de relatórios.
-- Não grava, não recalcula conferência e não altera fechamento.

CREATE OR REPLACE VIEW public.com_vw_relatorio_divergencias_caixa
WITH (security_invoker = true) AS
WITH ef AS (
  SELECT
    e.empresa_id,
    e.caixa_id,
    e.fechamento_id,
    e.created_at,
    e.recebimento_id,
    f.pedido_id,
    f.solicitante_id,
    f.decisor_id,
    f.observacao
  FROM public.com_caixa_efetivacoes e
  JOIN public.com_caixa_fechamentos f
    ON f.id = e.fechamento_id
   AND f.empresa_id = e.empresa_id
   AND f.caixa_id = e.caixa_id
   AND f.status = 'aprovada'
  WHERE e.empresa_id = public.current_empresa_id()
),
divergente AS (
  SELECT
    ef.empresa_id,
    ef.created_at AS data_fechamento,
    p.numero AS pedido,
    forn.nome AS fornecedor,
    cx.codigo AS caixa,
    COALESCE(s.codigo, NULLIF(btrim(fi.codigo_lido), '')) AS codigo,
    COALESCE(
      NULLIF(btrim(fi.descricao_informada), ''),
      NULLIF(btrim(pi.descricao), ''),
      s.nome,
      ''
    ) AS descricao,
    COALESCE(NULLIF(btrim(s.unidade_estoque), ''), NULLIF(btrim(pi.unidade), '')) AS unidade,
    fi.quantidade_prevista AS qtd_prevista,
    COALESCE(lq.fisica, fi.quantidade_encontrada) AS qtd_fisica,
    CASE
      WHEN fi.tipo = 'produto_diferente' THEN NULL
      ELSE COALESCE(lq.recebida, 0)
    END AS qtd_recebida,
    CASE
      WHEN fi.tipo = 'produto_diferente' THEN COALESCE(fi.diferenca, fi.quantidade_encontrada)
      ELSE fi.diferenca
    END AS qtd_divergente,
    CASE fi.tipo
      WHEN 'falta' THEN 'Falta'
      WHEN 'sobra' THEN 'Sobra física'
      ELSE 'Produto diferente'
    END AS tipo,
    fi.tipo AS tipo_codigo,
    COALESCE(op.nome_completo, op.email, '') AS operador,
    COALESCE(ap.nome_completo, ap.email, '') AS aprovador,
    COALESCE(NULLIF(btrim(fi.observacao), ''), NULLIF(btrim(ef.observacao), ''), '') AS observacao
  FROM ef
  JOIN public.com_caixa_fechamento_itens fi
    ON fi.fechamento_id = ef.fechamento_id
   AND fi.empresa_id = ef.empresa_id
  JOIN public.com_pedidos p
    ON p.id = ef.pedido_id
   AND p.empresa_id = ef.empresa_id
  JOIN public.com_caixas cx
    ON cx.id = ef.caixa_id
   AND cx.empresa_id = ef.empresa_id
  LEFT JOIN public.crm_leads forn
    ON forn.id = p.fornecedor_id
   AND forn.empresa_id = p.empresa_id
  LEFT JOIN public.com_pedido_itens pi
    ON pi.id = fi.pedido_item_id
   AND pi.empresa_id = fi.empresa_id
  LEFT JOIN public.cad_skus s
    ON s.id = COALESCE(fi.sku_id, pi.sku_id)
   AND s.empresa_id = fi.empresa_id
  LEFT JOIN public.usuarios op
    ON op.id = ef.solicitante_id
   AND op.empresa_id = ef.empresa_id
  LEFT JOIN public.usuarios ap
    ON ap.id = ef.decisor_id
   AND ap.empresa_id = ef.empresa_id
  LEFT JOIN LATERAL (
    SELECT
      SUM(l.quantidade) AS fisica,
      SUM(l.quantidade_recebida) AS recebida
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = ef.empresa_id
      AND l.caixa_id = ef.caixa_id
      AND l.pedido_item_id = fi.pedido_item_id
      AND l.quantidade_recebida IS NOT NULL
  ) lq ON fi.pedido_item_id IS NOT NULL
),
saldo AS (
  SELECT
    ef.empresa_id,
    ef.created_at AS data_fechamento,
    p.numero AS pedido,
    forn.nome AS fornecedor,
    cx.codigo AS caixa,
    s.codigo AS codigo,
    COALESCE(NULLIF(btrim(pi.descricao), ''), s.nome, '') AS descricao,
    COALESCE(NULLIF(btrim(s.unidade_estoque), ''), NULLIF(btrim(pi.unidade), '')) AS unidade,
    ci.quantidade AS qtd_prevista,
    lq.fisica AS qtd_fisica,
    COALESCE(lq.recebida, 0) AS qtd_recebida,
    lq.excedente - COALESCE(sob.diferenca, 0) AS qtd_divergente,
    'Não recebida por saldo comercial' AS tipo,
    'saldo_comercial' AS tipo_codigo,
    COALESCE(op.nome_completo, op.email, '') AS operador,
    COALESCE(ap.nome_completo, ap.email, '') AS aprovador,
    COALESCE(NULLIF(btrim(ef.observacao), ''), '') AS observacao
  FROM ef
  JOIN public.com_caixa_itens ci
    ON ci.empresa_id = ef.empresa_id
   AND ci.caixa_id = ef.caixa_id
  JOIN public.com_pedidos p
    ON p.id = ef.pedido_id
   AND p.empresa_id = ef.empresa_id
  JOIN public.com_caixas cx
    ON cx.id = ef.caixa_id
   AND cx.empresa_id = ef.empresa_id
  JOIN public.com_pedido_itens pi
    ON pi.id = ci.pedido_item_id
   AND pi.empresa_id = ci.empresa_id
  JOIN public.cad_skus s
    ON s.id = pi.sku_id
   AND s.empresa_id = pi.empresa_id
  LEFT JOIN public.crm_leads forn
    ON forn.id = p.fornecedor_id
   AND forn.empresa_id = p.empresa_id
  LEFT JOIN public.usuarios op
    ON op.id = ef.solicitante_id
   AND op.empresa_id = ef.empresa_id
  LEFT JOIN public.usuarios ap
    ON ap.id = ef.decisor_id
   AND ap.empresa_id = ef.empresa_id
  LEFT JOIN public.com_caixa_fechamento_itens sob
    ON sob.fechamento_id = ef.fechamento_id
   AND sob.empresa_id = ef.empresa_id
   AND sob.tipo = 'sobra'
   AND sob.pedido_item_id = ci.pedido_item_id
  JOIN LATERAL (
    SELECT
      SUM(l.quantidade) AS fisica,
      SUM(l.quantidade_recebida) AS recebida,
      SUM(l.quantidade_excedente) AS excedente
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = ef.empresa_id
      AND l.caixa_id = ef.caixa_id
      AND l.pedido_item_id = ci.pedido_item_id
      AND l.quantidade_recebida IS NOT NULL
  ) lq ON true
  WHERE COALESCE(lq.excedente, 0) - COALESCE(sob.diferenca, 0) > 0
)
SELECT
  empresa_id,
  data_fechamento,
  pedido,
  fornecedor,
  caixa,
  codigo,
  descricao,
  unidade,
  qtd_prevista,
  qtd_fisica,
  qtd_recebida,
  qtd_divergente,
  tipo,
  tipo_codigo,
  operador,
  aprovador,
  observacao
FROM (
  SELECT * FROM divergente
  UNION ALL
  SELECT * FROM saldo
) linhas
WHERE public.check_permission('compras_relatorios', 'view')
  AND EXISTS (
    SELECT 1
    FROM public.com_config cfg
    WHERE cfg.empresa_id = linhas.empresa_id
      AND cfg.planilha_pedido_modelo = 'atlas'
  );

COMMENT ON VIEW public.com_vw_relatorio_divergencias_caixa IS
  'Divergências do fechamento de caixa efetivado. security_invoker preserva o RLS. Só a empresa autenticada, modelo Atlas e permissão compras_relatorios/view. Datas e quantidades nos tipos nativos. Não gravar por esta view.';

REVOKE ALL ON public.com_vw_relatorio_divergencias_caixa FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.com_vw_relatorio_divergencias_caixa TO authenticated;

CREATE OR REPLACE FUNCTION public.com_rpc_relatorio_divergencias_caixa(
  p_empresa_id uuid,
  p_slug text,
  p_filtros jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE((p_filtros->>'limit')::int, 50), 1), 200);
  v_offset int := GREATEST(COALESCE((p_filtros->>'offset')::int, 0), 0);
  v_inicio date := NULLIF(p_filtros->>'data_inicio', '')::date;
  v_fim date := NULLIF(p_filtros->>'data_fim', '')::date;
  v_tipo text := NULLIF(p_filtros->>'tipo_divergencia', '');
  v_sku text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'sku_codigo', '')), '%', ''), '_', ''), '');
  v_forn text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'fornecedor', '')), '%', ''), '_', ''), '');
  v_pedido text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'pedido', '')), '%', ''), '_', ''), '');
  v_caixa text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'caixa', '')), '%', ''), '_', ''), '');
  v_empresa_sessao uuid;
BEGIN
  IF p_slug IS DISTINCT FROM 'divergencias-caixa' THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: relatório não reconhecido.';
  END IF;
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: empresa_id é obrigatório.';
  END IF;
  IF auth.role() = 'service_role' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de compras.';
  END IF;
  IF auth.role() = 'authenticated' THEN
    SELECT u.empresa_id
      INTO v_empresa_sessao
    FROM public.usuarios u
    WHERE u.auth_user_id = auth.uid()
      AND COALESCE(u.ativo, true);
    IF v_empresa_sessao IS NULL OR v_empresa_sessao IS DISTINCT FROM p_empresa_id THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: usuário fora do tenant.';
    END IF;
    IF NOT public.check_permission('compras_relatorios', 'view')
       AND NOT public.current_user_is_superadmin() THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de compras.';
    END IF;
  END IF;
  IF v_tipo IS NOT NULL AND v_tipo NOT IN ('falta', 'sobra', 'produto_diferente', 'saldo_comercial') THEN
    v_tipo := NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_config cfg
    WHERE cfg.empresa_id = v_empresa_sessao
      AND cfg.planilha_pedido_modelo = 'atlas'
  ) THEN
    RETURN jsonb_build_object(
      'rows', '[]'::jsonb,
      'resumo', jsonb_build_object(
        'total_count', 0,
        'sobras', 0,
        'faltas', 0,
        'produtos_diferentes', 0,
        'saldo_comercial', 0
      ),
      'error', 'Esta consulta só está disponível quando o modelo de planilha da empresa é Atlas.'
    );
  END IF;

  RETURN (
    WITH filtrada AS (
      SELECT *
      FROM public.com_vw_relatorio_divergencias_caixa
      WHERE (v_inicio IS NULL OR (data_fechamento AT TIME ZONE 'America/Sao_Paulo')::date >= v_inicio)
        AND (v_fim IS NULL OR (data_fechamento AT TIME ZONE 'America/Sao_Paulo')::date <= v_fim)
        AND (v_tipo IS NULL OR tipo_codigo = v_tipo)
        AND (v_forn IS NULL OR fornecedor ILIKE '%' || v_forn || '%')
        AND (v_pedido IS NULL OR pedido ILIKE '%' || v_pedido || '%')
        AND (v_caixa IS NULL OR caixa ILIKE '%' || v_caixa || '%')
        AND (
          v_sku IS NULL
          OR codigo ILIKE '%' || v_sku || '%'
          OR descricao ILIKE '%' || v_sku || '%'
        )
    ),
    agg AS (
      SELECT
        count(*)::int AS total_count,
        count(*) FILTER (WHERE tipo_codigo = 'sobra')::int AS sobras,
        count(*) FILTER (WHERE tipo_codigo = 'falta')::int AS faltas,
        count(*) FILTER (WHERE tipo_codigo = 'produto_diferente')::int AS produtos_diferentes,
        count(*) FILTER (WHERE tipo_codigo = 'saldo_comercial')::int AS saldo_comercial
      FROM filtrada
    ),
    page AS (
      SELECT
        pedido, fornecedor, caixa, codigo, descricao, unidade,
        qtd_prevista, qtd_fisica, qtd_recebida, qtd_divergente,
        tipo, operador, aprovador,
        to_char(data_fechamento AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS data_fechamento,
        observacao,
        row_number() OVER (
          ORDER BY data_fechamento DESC, pedido, caixa, codigo NULLS LAST, tipo_codigo
        ) AS seq
      FROM filtrada
      ORDER BY data_fechamento DESC, pedido, caixa, codigo NULLS LAST, tipo_codigo
      LIMIT v_limit OFFSET v_offset
    )
    SELECT jsonb_build_object(
      'rows', COALESCE((
        SELECT jsonb_agg((to_jsonb(page) - 'seq') ORDER BY page.seq) FROM page
      ), '[]'::jsonb),
      'resumo', (
        SELECT jsonb_build_object(
          'total_count', total_count,
          'sobras', sobras,
          'faltas', faltas,
          'produtos_diferentes', produtos_diferentes,
          'saldo_comercial', saldo_comercial
        )
        FROM agg
      )
    )
  );
END;
$$;

COMMENT ON FUNCTION public.com_rpc_relatorio_divergencias_caixa(uuid, text, jsonb) IS
  'Relatório das divergências do fechamento de caixa efetivado. Lê com_vw_relatorio_divergencias_caixa. A empresa do parâmetro tem de ser a da sessão.';

REVOKE ALL ON FUNCTION public.com_rpc_relatorio_divergencias_caixa(uuid, text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_relatorio_divergencias_caixa(uuid, text, jsonb) TO authenticated;
