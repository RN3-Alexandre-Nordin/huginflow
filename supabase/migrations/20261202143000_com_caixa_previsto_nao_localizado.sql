-- DIV-01C: produto previsto com quantidade desconhecida.
-- Não altera a migration DIV-01B. Não mexe em recebimento, estoque nem no motor comercial.
-- Registros anteriores de falta, sobra e produto_diferente continuam válidos.

ALTER TABLE public.com_caixa_fechamento_itens
  DROP CONSTRAINT com_caixa_fechamento_itens_tipo_check;

ALTER TABLE public.com_caixa_fechamento_itens
  ADD CONSTRAINT com_caixa_fechamento_itens_tipo_check
  CHECK (tipo IN ('falta', 'sobra', 'produto_diferente', 'previsto_nao_localizado'));

ALTER TABLE public.com_caixa_fechamento_itens
  DROP CONSTRAINT com_caixa_fechamento_itens_qtd_check;

ALTER TABLE public.com_caixa_fechamento_itens
  ADD CONSTRAINT com_caixa_fechamento_itens_qtd_check
  CHECK (
    (tipo = 'produto_diferente' AND quantidade_encontrada IS NOT NULL AND quantidade_encontrada > 0 AND quantidade_prevista IS NULL)
    OR (tipo IN ('falta', 'sobra') AND quantidade_prevista IS NOT NULL AND quantidade_encontrada IS NOT NULL AND diferenca IS NOT NULL AND diferenca > 0)
    OR (
      tipo = 'previsto_nao_localizado'
      AND pedido_item_id IS NOT NULL
      AND caixa_item_id IS NOT NULL
      AND quantidade_prevista IS NULL
      AND quantidade_encontrada IS NOT NULL
      AND quantidade_encontrada = 0
      AND diferenca IS NULL
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS com_caixa_fechamento_itens_nao_localizado_uq
  ON public.com_caixa_fechamento_itens (fechamento_id, pedido_item_id)
  WHERE tipo = 'previsto_nao_localizado' AND pedido_item_id IS NOT NULL;

COMMENT ON CONSTRAINT com_caixa_fechamento_itens_qtd_check ON public.com_caixa_fechamento_itens IS
  'Falta e sobra exigem quantidade prevista. Produto fora da composição tem quantidade encontrada positiva. Previsto não localizado exige quantidade encontrada zero, prevista nula e diferença nula.';

CREATE OR REPLACE FUNCTION public.com_solicitar_fechamento_caixa(p_caixa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_usuario uuid;
  v_caixa public.com_caixas%ROWTYPE;
  v_pedido_status text;
  v_assinatura text;
  v_id uuid;
  v_status text;
  v_prevista numeric;
  v_encontrada numeric;
  v_item record;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || p_caixa_id::text));

  SELECT *
    INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id
    AND c.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrada.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
  IF v_caixa.status IS DISTINCT FROM 'aberta' THEN
    RAISE EXCEPTION 'Esta caixa não está aberta para conferência.';
  END IF;

  SELECT p.status
    INTO v_pedido_status
  FROM public.com_pedidos p
  WHERE p.id = v_caixa.pedido_id
    AND p.empresa_id = v_empresa;
  IF v_pedido_status IS NULL OR v_pedido_status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Este pedido não está em conferência.';
  END IF;

  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, p_caixa_id);
  v_assinatura := public.com_caixa_assinatura_conferencia(v_empresa, p_caixa_id);

  SELECT f.id, f.status
    INTO v_id, v_status
  FROM public.com_caixa_fechamentos f
  WHERE f.empresa_id = v_empresa
    AND f.caixa_id = p_caixa_id
    AND f.status IN ('em_analise', 'aprovada')
    AND f.assinatura = v_assinatura
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    RETURN public.com_caixa_fechamento_json(v_id, v_empresa);
  END IF;

  INSERT INTO public.com_caixa_fechamentos (
    empresa_id, caixa_id, pedido_id, status, solicitante_id, assinatura
  ) VALUES (
    v_empresa, v_caixa.id, v_caixa.pedido_id, 'em_analise', v_usuario, v_assinatura
  )
  RETURNING id INTO v_id;

  FOR v_item IN
    SELECT ci.id,
           ci.pedido_item_id,
           ci.quantidade,
           i.sku_id,
           NULLIF(pg_catalog.btrim(i.unidade), '') AS unidade,
           NULLIF(pg_catalog.btrim(s.codigo), '') AS codigo,
           COALESCE(
             NULLIF(pg_catalog.btrim(s.descricao), ''),
             NULLIF(pg_catalog.btrim(s.nome), ''),
             NULLIF(pg_catalog.btrim(i.descricao), '')
           ) AS descricao
    FROM public.com_caixa_itens ci
    JOIN public.com_pedido_itens i
      ON i.id = ci.pedido_item_id
     AND i.empresa_id = ci.empresa_id
    LEFT JOIN public.cad_skus s
      ON s.id = i.sku_id
     AND s.empresa_id = i.empresa_id
    WHERE ci.empresa_id = v_empresa
      AND ci.caixa_id = v_caixa.id
  LOOP
    SELECT COALESCE(pg_catalog.sum(l.quantidade), 0)
      INTO v_encontrada
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.caixa_id = v_caixa.id
      AND l.pedido_item_id = v_item.pedido_item_id;
    IF v_item.quantidade IS NULL THEN
      IF v_encontrada <= 0 THEN
        INSERT INTO public.com_caixa_fechamento_itens (
          empresa_id, fechamento_id, tipo, caixa_item_id, pedido_item_id,
          quantidade_prevista, quantidade_encontrada, diferenca,
          codigo_lido, descricao_informada, sku_id, unidade
        ) VALUES (
          v_empresa, v_id, 'previsto_nao_localizado', v_item.id, v_item.pedido_item_id,
          NULL, 0, NULL,
          v_item.codigo, v_item.descricao, v_item.sku_id, v_item.unidade
        );
      END IF;
    ELSE
      v_prevista := v_item.quantidade;
      IF v_encontrada < v_prevista THEN
      INSERT INTO public.com_caixa_fechamento_itens (
        empresa_id, fechamento_id, tipo, caixa_item_id, pedido_item_id,
        quantidade_prevista, quantidade_encontrada, diferenca
      ) VALUES (
        v_empresa, v_id, 'falta', v_item.id, v_item.pedido_item_id,
        v_prevista, v_encontrada, v_prevista - v_encontrada
      );
    ELSIF v_encontrada > v_prevista THEN
      INSERT INTO public.com_caixa_fechamento_itens (
        empresa_id, fechamento_id, tipo, caixa_item_id, pedido_item_id,
        quantidade_prevista, quantidade_encontrada, diferenca
      ) VALUES (
        v_empresa, v_id, 'sobra', v_item.id, v_item.pedido_item_id,
        v_prevista, v_encontrada, v_encontrada - v_prevista
      );
      END IF;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM public.com_caixa_produtos_fora f
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa.id
      AND f.retirada_em IS NULL
    GROUP BY f.sku_id
    HAVING COUNT(DISTINCT pg_catalog.btrim(f.unidade)) > 1
        OR BOOL_OR(NULLIF(pg_catalog.btrim(f.unidade), '') IS NULL)
  ) THEN
    RAISE EXCEPTION 'O mesmo SKU foi registrado com unidades incompatíveis ou sem unidade. Regularize o cadastro antes de solicitar o fechamento.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.com_caixa_produtos_fora f
    JOIN public.com_caixa_fechamento_itens i
      ON i.fechamento_id = v_id
     AND i.empresa_id = v_empresa
     AND i.tipo = 'produto_diferente'
     AND pg_catalog.lower(i.codigo_normalizado) = pg_catalog.lower('sku:' || f.sku_id::text)
     AND i.sku_id IS DISTINCT FROM f.sku_id
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa.id
      AND f.retirada_em IS NULL
  ) THEN
    RAISE EXCEPTION 'A identidade canônica do SKU colide com um produto diferente já registrado. Regularize o código.';
  END IF;

  INSERT INTO public.com_caixa_fechamento_itens (
    empresa_id, fechamento_id, tipo, quantidade_encontrada,
    codigo_lido, codigo_normalizado, descricao_informada, sku_id, unidade
  )
  SELECT v_empresa,
         v_id,
         'produto_diferente',
         g.quantidade,
         g.codigo_lido,
         'sku:' || g.sku_id::text,
         g.descricao_sku,
         g.sku_id,
         g.unidade
  FROM (
    SELECT DISTINCT ON (f.sku_id)
           f.sku_id,
           f.codigo_lido,
           f.descricao_sku,
           f.unidade,
           pg_catalog.sum(f.quantidade) OVER (PARTITION BY f.sku_id) AS quantidade
    FROM public.com_caixa_produtos_fora f
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa.id
      AND f.retirada_em IS NULL
    ORDER BY f.sku_id, f.created_at, f.id
  ) g;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_caixa_fechamento_itens i
    WHERE i.fechamento_id = v_id
      AND i.empresa_id = v_empresa
  ) THEN
    UPDATE public.com_caixa_fechamentos
    SET status = 'aprovada',
        decisao = 'sem_divergencia',
        decisor_id = v_usuario,
        decidida_em = pg_catalog.now()
    WHERE id = v_id
      AND empresa_id = v_empresa;
  END IF;

  IF public.com_caixa_assinatura_conferencia(v_empresa, p_caixa_id) IS DISTINCT FROM v_assinatura THEN
    RAISE EXCEPTION 'A conferência mudou durante a análise. Solicite novamente.';
  END IF;

  RETURN public.com_caixa_fechamento_json(v_id, v_empresa);
END;
$$;


COMMENT ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) IS
  'Abre a análise da caixa. Quantidade prevista nula com leitura positiva não gera falta nem sobra. Sem leitura, registra previsto não localizado. Produtos fora da composição seguem a regra do DIV-01B.';

REVOKE ALL ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) TO authenticated;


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
    CASE
      WHEN fi.tipo = 'previsto_nao_localizado' THEN NULLIF(btrim(fi.codigo_lido), '')
      ELSE COALESCE(s.codigo, NULLIF(btrim(fi.codigo_lido), ''))
    END AS codigo,
    CASE
      WHEN fi.tipo = 'previsto_nao_localizado' THEN COALESCE(
        NULLIF(btrim(fi.descricao_informada), ''),
        NULLIF(btrim(pi.descricao), ''),
        NULLIF(btrim(s.descricao), ''),
        s.nome,
        ''
      )
      ELSE COALESCE(
        NULLIF(btrim(fi.descricao_informada), ''),
        NULLIF(btrim(pi.descricao), ''),
        s.nome,
        ''
      )
    END AS descricao,
    CASE
      WHEN fi.tipo = 'previsto_nao_localizado' THEN COALESCE(NULLIF(btrim(fi.unidade), ''), NULLIF(btrim(pi.unidade), ''), NULLIF(btrim(s.unidade_estoque), ''))
      ELSE COALESCE(NULLIF(btrim(s.unidade_estoque), ''), NULLIF(btrim(pi.unidade), ''))
    END AS unidade,
    fi.quantidade_prevista AS qtd_prevista,
    COALESCE(lq.fisica, fi.quantidade_encontrada) AS qtd_fisica,
    CASE
      WHEN fi.tipo = 'produto_diferente' THEN NULL
      WHEN fi.tipo = 'previsto_nao_localizado' THEN NULL
      ELSE COALESCE(lq.recebida, 0)
    END AS qtd_recebida,
    CASE
      WHEN fi.tipo = 'produto_diferente' THEN COALESCE(fi.diferenca, fi.quantidade_encontrada)
      WHEN fi.tipo = 'previsto_nao_localizado' THEN NULL
      ELSE fi.diferenca
    END AS qtd_divergente,
    CASE fi.tipo
      WHEN 'falta' THEN 'Falta'
      WHEN 'sobra' THEN 'Sobra física'
      WHEN 'previsto_nao_localizado' THEN 'Produto previsto não localizado — quantidade prevista não informada'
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
  'Divergências do fechamento de caixa efetivado. security_invoker preserva o RLS. O tipo previsto_nao_localizado permanece com diferença nula.';

REVOKE ALL ON public.com_vw_relatorio_divergencias_caixa FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.com_vw_relatorio_divergencias_caixa TO authenticated;
