-- Pacote 4.2.3.1. Código oficial sem de-para, origem da identificação e pesquisa consolidada.
-- A view ganha código oficial e código de barras normalizados no final. O conflito global
-- não entra na view: a listagem da caixa continuaria a varrer cad_skus e cad_sku_depara por linha.
-- com_identificar_codigo_caixa faz uma ida só: de-para do fornecedor, código oficial da empresa
-- e, só depois de um SKU único, a linha do pedido/caixa.
-- Não altera RLS nem as constraints cad_sku_depara_pessoa_codigo_uq e cad_sku_depara_sku_pessoa_uq.
-- Não altera importação, recebimento convencional, estoque nem fechamento.

-- cad_skus_empresa_codigo_uq cobre (empresa_id, codigo) cru. A busca usa
-- hugin_normalizar_codigo_etiqueta, então o índice único não atende a expressão.
-- Não há índice em codigo_barras. Os dois abaixo são parciais/expressão, com empresa_id
-- na frente e a mesma função IMMUTABLE da comparação.

CREATE INDEX IF NOT EXISTS cad_skus_empresa_codigo_norm_idx
  ON public.cad_skus (empresa_id, public.hugin_normalizar_codigo_etiqueta(codigo));

CREATE INDEX IF NOT EXISTS cad_skus_empresa_barras_norm_idx
  ON public.cad_skus (empresa_id, public.hugin_normalizar_codigo_etiqueta(codigo_barras))
  WHERE NULLIF(pg_catalog.btrim(codigo_barras), '') IS NOT NULL;

CREATE OR REPLACE VIEW public.com_vw_conferencia_caixa
WITH (security_invoker = true) AS
SELECT
  ci.empresa_id,
  c.pedido_id,
  ci.caixa_id,
  ci.pedido_item_id,
  p.fornecedor_id,
  i.sku_id,
  s.codigo AS codigo_sku,
  d.codigo_parceiro,
  CASE
    WHEN d.codigo_parceiro IS NULL THEN NULL
    ELSE public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro)
  END AS codigo_parceiro_normalizado,
  COALESCE(NULLIF(pg_catalog.btrim(s.descricao), ''), NULLIF(pg_catalog.btrim(s.nome), ''), i.descricao) AS descricao,
  i.descricao AS descricao_fornecedor,
  i.unidade,
  ci.quantidade AS quantidade_prevista,
  COALESCE(l.quantidade_conferida, 0) AS quantidade_conferida,
  CASE
    WHEN ci.quantidade IS NULL THEN NULL
    ELSE ci.quantidade - COALESCE(l.quantidade_conferida, 0)
  END AS saldo_pendente,
  loc.codigo AS local_padrao,
  c.status AS status_caixa,
  p.status AS status_pedido,
  CASE
    WHEN NULLIF(pg_catalog.btrim(s.codigo), '') IS NULL THEN NULL
    ELSE public.hugin_normalizar_codigo_etiqueta(s.codigo)
  END AS codigo_sku_normalizado,
  NULLIF(pg_catalog.btrim(s.codigo_barras), '') AS codigo_barras,
  CASE
    WHEN NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NULL THEN NULL
    ELSE public.hugin_normalizar_codigo_etiqueta(s.codigo_barras)
  END AS codigo_barras_normalizado
FROM public.com_caixa_itens ci
JOIN public.com_caixas c
  ON c.id = ci.caixa_id
 AND c.empresa_id = ci.empresa_id
JOIN public.com_pedidos p
  ON p.id = c.pedido_id
 AND p.empresa_id = ci.empresa_id
JOIN public.com_pedido_itens i
  ON i.id = ci.pedido_item_id
 AND i.empresa_id = ci.empresa_id
 AND i.pedido_id = c.pedido_id
JOIN public.cad_skus s
  ON s.id = i.sku_id
 AND s.empresa_id = i.empresa_id
LEFT JOIN public.cad_sku_depara d
  ON d.empresa_id = ci.empresa_id
 AND d.sku_id = i.sku_id
 AND d.pessoa_id = p.fornecedor_id
 AND COALESCE(d.ativo, true)
LEFT JOIN LATERAL (
  SELECT SUM(r.quantidade) AS quantidade_conferida
  FROM public.com_importado_leituras r
  WHERE r.empresa_id = ci.empresa_id
    AND r.caixa_id = ci.caixa_id
    AND r.pedido_item_id = ci.pedido_item_id
) l ON true
LEFT JOIN public.cad_locais_estoque loc
  ON loc.id = s.local_padrao_id
 AND loc.empresa_id = s.empresa_id
WHERE auth.uid() IS NULL
   OR ci.empresa_id = (
     SELECT (public.com_importado_exigir_acesso() ->> 'empresa_id')::uuid
   );

COMMENT ON VIEW public.com_vw_conferencia_caixa IS
  'Consulta da conferência por caixa. security_invoker preserva o RLS das tabelas. Usuário autenticado também passa por com_importado_exigir_acesso. Código oficial e código de barras entram no final, sem varredura global de conflito. Não gravar por esta view.';

REVOKE ALL ON public.com_vw_conferencia_caixa FROM PUBLIC;
GRANT SELECT ON public.com_vw_conferencia_caixa TO authenticated;

CREATE OR REPLACE FUNCTION public.com_skus_oficiais_do_codigo(p_codigo text)
RETURNS TABLE (sku_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão sem autenticação.';
  END IF;
  PERFORM public.com_importado_exigir_acesso();
  RETURN QUERY
  SELECT s.id
  FROM public.cad_skus s
  WHERE COALESCE(s.ativo, true)
    AND s.empresa_id = (SELECT (public.com_importado_exigir_acesso() ->> 'empresa_id')::uuid)
    AND (
      public.hugin_normalizar_codigo_etiqueta(s.codigo)
        = public.hugin_normalizar_codigo_etiqueta(p_codigo)
      OR (
        NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
        AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras)
          = public.hugin_normalizar_codigo_etiqueta(p_codigo)
      )
    );
END;
$$;

COMMENT ON FUNCTION public.com_skus_oficiais_do_codigo(text) IS
  'SKUs da empresa da sessão autenticada cujo código oficial ou código de barras coincide exatamente, após normalização. Recusa chamada sem autenticação. Não lista o cadastro.';

REVOKE ALL ON FUNCTION public.com_skus_oficiais_do_codigo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.com_skus_oficiais_do_codigo(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_identificar_codigo_caixa(
  p_pedido_id uuid,
  p_caixa_id uuid,
  p_codigo text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_forn uuid;
  v_norm text;
  v_depara uuid[];
  v_oficial uuid[];
  v_sku uuid;
  v_origem text;
  v_n integer;
  v_linha record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão sem autenticação.';
  END IF;
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_norm := public.hugin_normalizar_codigo_etiqueta(p_codigo);
  IF v_norm IS NULL OR v_norm = '' THEN
    RAISE EXCEPTION 'Informe o código do item.';
  END IF;

  SELECT p.fornecedor_id
    INTO v_forn
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa;
  IF NOT FOUND OR v_forn IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.com_caixas c
    WHERE c.id = p_caixa_id
      AND c.empresa_id = v_empresa
      AND c.pedido_id = p_pedido_id
  ) THEN
    RAISE EXCEPTION 'A caixa não pertence a este pedido nesta empresa.';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT d.sku_id), ARRAY[]::uuid[])
    INTO v_depara
  FROM public.cad_sku_depara d
  JOIN public.cad_skus s
    ON s.id = d.sku_id
   AND s.empresa_id = d.empresa_id
   AND COALESCE(s.ativo, true)
  WHERE d.empresa_id = v_empresa
    AND d.pessoa_id = v_forn
    AND COALESCE(d.ativo, true)
    AND public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro) = v_norm;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT s.id), ARRAY[]::uuid[])
    INTO v_oficial
  FROM public.cad_skus s
  WHERE s.empresa_id = v_empresa
    AND COALESCE(s.ativo, true)
    AND (
      public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
      OR (
        NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
        AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
      )
    );

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) > 1 THEN
    RETURN pg_catalog.jsonb_build_object('status', 'ambiguo', 'mensagem', 'O código corresponde a mais de um SKU deste fornecedor.');
  END IF;
  IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) > 1 THEN
    RETURN pg_catalog.jsonb_build_object('status', 'ambiguo', 'mensagem', 'O código corresponde a mais de um SKU oficial.');
  END IF;
  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) = 1
     AND COALESCE(pg_catalog.array_length(v_oficial, 1), 0) = 1
     AND v_depara[1] IS DISTINCT FROM v_oficial[1] THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'divergencia',
      'mensagem', 'O de-para e o código oficial identificam SKUs diferentes. A identificação automática foi bloqueada.'
    );
  END IF;

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) = 1 THEN
    v_sku := v_depara[1];
    v_origem := 'alternativo';
  ELSIF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) = 1 THEN
    v_sku := v_oficial[1];
    v_origem := 'sku';
  ELSE
    RETURN pg_catalog.jsonb_build_object('status', 'desconhecido');
  END IF;

  SELECT COUNT(DISTINCT v.pedido_item_id)
    INTO v_n
  FROM public.com_vw_conferencia_caixa v
  WHERE v.empresa_id = v_empresa
    AND v.pedido_id = p_pedido_id
    AND v.caixa_id = p_caixa_id
    AND v.sku_id = v_sku;
  IF v_n > 1 THEN
    RETURN pg_catalog.jsonb_build_object('status', 'ambiguo', 'mensagem', 'O código corresponde a mais de um item desta caixa.');
  END IF;
  IF v_n = 0 THEN
    IF EXISTS (
      SELECT 1
      FROM public.com_vw_conferencia_caixa v
      WHERE v.empresa_id = v_empresa
        AND v.pedido_id = p_pedido_id
        AND v.sku_id = v_sku
        AND v.caixa_id IS DISTINCT FROM p_caixa_id
    ) THEN
      RETURN pg_catalog.jsonb_build_object('status', 'outra_caixa', 'mensagem', 'Este código pertence a outra caixa deste pedido.');
    END IF;
    RETURN pg_catalog.jsonb_build_object('status', 'fora', 'mensagem', 'O SKU não pertence a esta caixa.');
  END IF;

  SELECT v.pedido_item_id, v.sku_id, v.codigo_sku, v.descricao, v.descricao_fornecedor,
         v.unidade, v.quantidade_prevista, v.quantidade_conferida, v.local_padrao
    INTO v_linha
  FROM public.com_vw_conferencia_caixa v
  WHERE v.empresa_id = v_empresa
    AND v.pedido_id = p_pedido_id
    AND v.caixa_id = p_caixa_id
    AND v.sku_id = v_sku
  LIMIT 1;

  RETURN pg_catalog.jsonb_build_object(
    'status', CASE
      WHEN v_linha.quantidade_prevista IS NOT NULL
       AND v_linha.quantidade_conferida >= v_linha.quantidade_prevista THEN 'integral'
      ELSE 'unico'
    END,
    'origem', v_origem,
    'pedido_item_id', v_linha.pedido_item_id,
    'sku_id', v_linha.sku_id,
    'codigo_sku', v_linha.codigo_sku,
    'descricao', v_linha.descricao,
    'descricao_fornecedor', v_linha.descricao_fornecedor,
    'unidade', v_linha.unidade,
    'quantidade_prevista', v_linha.quantidade_prevista,
    'quantidade_conferida', v_linha.quantidade_conferida,
    'local_padrao', v_linha.local_padrao
  );
END;
$$;

COMMENT ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) IS
  'Uma consulta: de-para do fornecedor e código oficial da empresa, depois a linha da caixa. Código conhecido fora da caixa não volta como desconhecido. Não carrega o cadastro.';

REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) TO authenticated;

DROP FUNCTION IF EXISTS public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[]);

CREATE OR REPLACE FUNCTION public.com_confirmar_leitura_caixa_importada(
  p_pedido_id uuid,
  p_caixa_id uuid,
  p_pedido_item_id uuid,
  p_codigo_lido text,
  p_quantidade numeric,
  p_requisicao_id uuid,
  p_aprender boolean,
  p_codigos_ocr text[],
  p_origem text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_usuario uuid;
  v_status text;
  v_forn uuid;
  v_caixa_status text;
  v_caixa_pedido uuid;
  v_caixa_empresa uuid;
  v_sku uuid;
  v_item_pedido uuid;
  v_item_empresa uuid;
  v_norm text;
  v_lido text;
  v_skus uuid[];
  v_leitura public.com_importado_leituras%ROWTYPE;
  v_sku_codigo text;
  v_descricao text;
  v_aprendeu jsonb;
  v_codigo text;
  v_hits integer;
  v_outros integer;
  v_prevista numeric;
  v_prevista_pedido numeric;
  v_conferida_caixa numeric;
  v_conferida_pedido numeric;
  v_recebida_fora numeric;
  v_saldos jsonb;
  v_origem text;
  v_aprender boolean;
  v_oficial boolean;
  v_oficial_outro boolean;
  v_constraint text;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_requisicao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da requisição.';
  END IF;
  IF p_quantidade IS NULL OR p_quantidade <= 0 THEN
    RAISE EXCEPTION 'Informe a quantidade.';
  END IF;
  IF p_quantidade IS DISTINCT FROM pg_catalog.round(p_quantidade, 4) THEN
    RAISE EXCEPTION 'A quantidade excede a precisão permitida.';
  END IF;

  v_lido := pg_catalog.btrim(COALESCE(p_codigo_lido, ''));
  v_norm := public.hugin_normalizar_codigo_etiqueta(v_lido);
  IF v_norm IS NULL OR v_norm = '' THEN
    RAISE EXCEPTION 'Não foi possível ler o número da etiqueta.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-leitura:' || p_requisicao_id::text)
  );

  SELECT *
    INTO v_leitura
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.requisicao_id = p_requisicao_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_leitura.pedido_id IS DISTINCT FROM p_pedido_id
       OR v_leitura.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_leitura.pedido_item_id IS DISTINCT FROM p_pedido_item_id
       OR v_leitura.codigo_lido IS DISTINCT FROM v_lido
       OR v_leitura.quantidade IS DISTINCT FROM p_quantidade THEN
      RAISE EXCEPTION 'Esta requisição já foi usada com dados diferentes.';
    END IF;
    SELECT s.codigo, COALESCE(NULLIF(pg_catalog.btrim(i.descricao), ''), s.nome)
      INTO v_sku_codigo, v_descricao
    FROM public.com_pedido_itens i
    JOIN public.cad_skus s
      ON s.id = i.sku_id
     AND s.empresa_id = i.empresa_id
    WHERE i.id = v_leitura.pedido_item_id
      AND i.empresa_id = v_empresa;
    v_saldos := public.com_conferencia_caixa_indicadores(v_empresa, p_caixa_id, v_leitura.pedido_item_id);
  RETURN (pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'leitura_id', v_leitura.id,
      'codigo_lido', v_leitura.codigo_lido,
      'codigo_sku', v_sku_codigo,
      'descricao', v_descricao,
      'quantidade', v_leitura.quantidade,
      'created_at', v_leitura.created_at
    ) || v_saldos);
  END IF;

  SELECT p.status, p.fornecedor_id
    INTO v_status, v_forn
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Este pedido não está para conferência.';
  END IF;
  IF v_forn IS NULL THEN
    RAISE EXCEPTION 'O pedido não tem fornecedor.';
  END IF;

  SELECT c.status, c.pedido_id, c.empresa_id
    INTO v_caixa_status, v_caixa_pedido, v_caixa_empresa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id
    AND c.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND
     OR v_caixa_empresa IS DISTINCT FROM v_empresa
     OR v_caixa_pedido IS DISTINCT FROM p_pedido_id THEN
    RAISE EXCEPTION 'A caixa não pertence a este pedido nesta empresa.';
  END IF;
  IF v_caixa_status IS DISTINCT FROM 'aberta' THEN
    RAISE EXCEPTION 'Esta caixa não está aberta para conferência.';
  END IF;

  SELECT i.sku_id, i.pedido_id, i.empresa_id, i.descricao, s.codigo
    INTO v_sku, v_item_pedido, v_item_empresa, v_descricao, v_sku_codigo
  FROM public.com_pedido_itens i
  JOIN public.cad_skus s
    ON s.id = i.sku_id
   AND s.empresa_id = i.empresa_id
   AND COALESCE(s.ativo, true)
  WHERE i.id = p_pedido_item_id
    AND i.empresa_id = v_empresa;

  IF NOT FOUND
     OR v_item_empresa IS DISTINCT FROM v_empresa
     OR v_item_pedido IS DISTINCT FROM p_pedido_id
     OR v_sku IS NULL THEN
    RAISE EXCEPTION 'O item não pertence a este pedido nesta empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_caixa_itens ci
    WHERE ci.caixa_id = p_caixa_id
      AND ci.empresa_id = v_empresa
      AND ci.pedido_item_id = p_pedido_item_id
  ) THEN
    RAISE EXCEPTION 'O SKU não pertence a esta caixa.';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT d.sku_id), ARRAY[]::uuid[])
    INTO v_skus
  FROM public.cad_sku_depara d
  JOIN public.cad_skus s
    ON s.id = d.sku_id
   AND s.empresa_id = d.empresa_id
   AND COALESCE(s.ativo, true)
  WHERE d.empresa_id = v_empresa
    AND d.pessoa_id = v_forn
    AND COALESCE(d.ativo, true)
    AND public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro) = v_norm;

  v_aprender := COALESCE(p_aprender, false);

  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) > 1 THEN
    RAISE EXCEPTION 'O código corresponde a mais de um SKU deste fornecedor.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.cad_skus s
    WHERE s.id = v_sku
      AND s.empresa_id = v_empresa
      AND COALESCE(s.ativo, true)
      AND (
        public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
        OR (
          NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
          AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
        )
      )
  ) INTO v_oficial;

  SELECT EXISTS (
    SELECT 1
    FROM public.cad_skus s
    WHERE s.empresa_id = v_empresa
      AND COALESCE(s.ativo, true)
      AND s.id IS DISTINCT FROM v_sku
      AND (
        public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
        OR (
          NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
          AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
        )
      )
  ) INTO v_oficial_outro;

  IF v_oficial AND v_oficial_outro THEN
    RAISE EXCEPTION 'O código corresponde a mais de um SKU oficial.';
  END IF;
  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1
     AND v_skus[1] IS DISTINCT FROM v_sku
     AND v_oficial THEN
    RAISE EXCEPTION 'O de-para e o código oficial identificam SKUs diferentes.';
  END IF;
  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1 AND v_skus[1] IS DISTINCT FROM v_sku THEN
    RAISE EXCEPTION 'Este código já está associado a outro SKU deste fornecedor.';
  END IF;
  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1
     AND v_skus[1] = v_sku
     AND v_oficial_outro THEN
    RAISE EXCEPTION 'O de-para e o código oficial identificam SKUs diferentes.';
  END IF;
  IF v_oficial_outro AND NOT v_oficial THEN
    RAISE EXCEPTION 'Este código é o código oficial de outro SKU.';
  END IF;

  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1 AND v_skus[1] = v_sku THEN
    v_aprender := false;
    v_origem := 'alternativo';
  ELSIF v_oficial AND NOT v_oficial_outro THEN
    v_aprender := false;
    v_origem := 'sku';
  ELSIF v_aprender AND COALESCE(p_origem, '') = 'manual' THEN
    v_origem := 'manual';
  ELSIF v_aprender THEN
    v_hits := 0;
    v_outros := 0;
    FOR v_codigo IN
      SELECT public.hugin_normalizar_codigo_etiqueta(c.codigo) AS norm
      FROM pg_catalog.unnest(COALESCE(p_codigos_ocr, ARRAY[]::text[])) AS c(codigo)
    LOOP
      IF v_codigo IS NULL OR v_codigo = '' THEN
        CONTINUE;
      END IF;
      IF (
        SELECT pg_catalog.count(DISTINCT f.sku_id)
        FROM public.com_importado_skus_do_codigo(v_empresa, v_forn, v_codigo) f
      ) > 1 THEN
        RAISE EXCEPTION 'A identificação do código é ambígua.';
      END IF;
      IF EXISTS (
        SELECT 1
        FROM public.com_importado_skus_do_codigo(v_empresa, v_forn, v_codigo) f
        WHERE f.sku_id = v_sku
      ) THEN
        v_hits := v_hits + 1;
      ELSIF EXISTS (
        SELECT 1
        FROM public.com_importado_skus_do_codigo(v_empresa, v_forn, v_codigo) f
        WHERE f.sku_id IS DISTINCT FROM v_sku
      ) THEN
        v_outros := v_outros + 1;
      END IF;
    END LOOP;
    IF v_outros > 0 THEN
      RAISE EXCEPTION 'A identificação do código é ambígua.';
    END IF;
    IF v_hits = 0 THEN
      RAISE EXCEPTION 'SKU não localizado.';
    END IF;
    v_origem := 'ocr';
  ELSE
    RAISE EXCEPTION 'O código não identifica o SKU desta caixa.';
  END IF;


  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':pedido-item:' || p_pedido_item_id::text)
  );

  SELECT ci.quantidade
    INTO v_prevista
  FROM public.com_caixa_itens ci
  WHERE ci.caixa_id = p_caixa_id
    AND ci.empresa_id = v_empresa
    AND ci.pedido_item_id = p_pedido_item_id
  FOR UPDATE;

  SELECT i.quantidade
    INTO v_prevista_pedido
  FROM public.com_pedido_itens i
  WHERE i.id = p_pedido_item_id
    AND i.empresa_id = v_empresa
  FOR UPDATE;

  SELECT COALESCE(SUM(l.quantidade), 0)
    INTO v_conferida_caixa
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.caixa_id = p_caixa_id
    AND l.pedido_item_id = p_pedido_item_id;

  SELECT COALESCE(SUM(l.quantidade), 0)
    INTO v_conferida_pedido
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.pedido_item_id = p_pedido_item_id;

  SELECT COALESCE(SUM(ri.quantidade), 0)
    INTO v_recebida_fora
  FROM public.com_recebimento_itens ri
  WHERE ri.empresa_id = v_empresa
    AND ri.pedido_item_id = p_pedido_item_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = ri.empresa_id
        AND l.recebimento_id = ri.recebimento_id
        AND l.pedido_item_id = ri.pedido_item_id
    );

  IF v_prevista IS NOT NULL AND v_conferida_caixa + p_quantidade > v_prevista THEN
    RAISE EXCEPTION 'A quantidade supera o saldo pendente desta caixa.';
  END IF;
  IF v_prevista_pedido IS NOT NULL AND v_conferida_pedido + v_recebida_fora + p_quantidade > v_prevista_pedido THEN
    RAISE EXCEPTION 'A quantidade supera o saldo do item no pedido.';
  END IF;

  INSERT INTO public.com_importado_leituras (
    empresa_id, pedido_id, pedido_item_id, caixa_id, requisicao_id,
    codigo_lido, codigo_normalizado, quantidade,
    local_id, local_temporario, recebimento_id, movimento_id, lote_entrada_id,
    alocado_em, usuario_id, origem
  ) VALUES (
    v_empresa, p_pedido_id, p_pedido_item_id, p_caixa_id, p_requisicao_id,
    v_lido, v_norm, p_quantidade,
    NULL, NULL, NULL, NULL, NULL,
    NULL, v_usuario, v_origem
  ) RETURNING * INTO v_leitura;

  IF v_aprender THEN
    v_aprendeu := public.com_aprender_codigo_importado(p_pedido_id, p_pedido_item_id, v_lido);
    IF COALESCE(v_aprendeu->>'ok', '') IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Não foi possível aprender o código lido.';
    END IF;
  END IF;

  v_saldos := public.com_conferencia_caixa_indicadores(v_empresa, p_caixa_id, v_leitura.pedido_item_id);
  RETURN (pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'leitura_id', v_leitura.id,
    'codigo_lido', v_leitura.codigo_lido,
    'codigo_sku', v_sku_codigo,
    'descricao', v_descricao,
    'quantidade', v_leitura.quantidade,
    'created_at', v_leitura.created_at,
    'depara', COALESCE(v_aprendeu->>'status', '')
    ) || v_saldos);
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IN ('cad_sku_depara_pessoa_codigo_uq', 'cad_sku_depara_sku_pessoa_uq') THEN
      RAISE EXCEPTION 'Não foi possível criar a associação: o código ou o SKU já possui vínculo deste fornecedor.';
    END IF;
    IF v_constraint IS DISTINCT FROM 'com_importado_leituras_requisicao_uq' THEN
      RAISE;
    END IF;
    SELECT *
      INTO v_leitura
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.requisicao_id = p_requisicao_id;
    IF NOT FOUND THEN
      RAISE;
    END IF;
    IF v_leitura.pedido_id IS DISTINCT FROM p_pedido_id
       OR v_leitura.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_leitura.pedido_item_id IS DISTINCT FROM p_pedido_item_id
       OR v_leitura.codigo_lido IS DISTINCT FROM v_lido
       OR v_leitura.quantidade IS DISTINCT FROM p_quantidade THEN
      RAISE EXCEPTION 'Esta requisição já foi usada com dados diferentes.';
    END IF;
    SELECT s.codigo, COALESCE(NULLIF(pg_catalog.btrim(i.descricao), ''), s.nome)
      INTO v_sku_codigo, v_descricao
    FROM public.com_pedido_itens i
    JOIN public.cad_skus s
      ON s.id = i.sku_id
     AND s.empresa_id = i.empresa_id
    WHERE i.id = v_leitura.pedido_item_id
      AND i.empresa_id = v_empresa;
    v_saldos := public.com_conferencia_caixa_indicadores(v_empresa, p_caixa_id, v_leitura.pedido_item_id);
  RETURN (pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'leitura_id', v_leitura.id,
      'codigo_lido', v_leitura.codigo_lido,
      'codigo_sku', v_sku_codigo,
      'descricao', v_descricao,
      'quantidade', v_leitura.quantidade,
      'created_at', v_leitura.created_at
    ) || v_saldos);
END;
$$;


COMMENT ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text) IS
  'Grava a conferência da caixa. Código oficial não cria de-para. Aprendizado só com origem ocr ou manual. Não cria recebimento, lote, movimento nem card.';

REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text) FROM PUBLIC;
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text) FROM anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text) TO authenticated';
  EXECUTE 'REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text) FROM service_role';
END;
$$;
