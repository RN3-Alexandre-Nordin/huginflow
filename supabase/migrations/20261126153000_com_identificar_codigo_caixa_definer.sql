-- Correção da identificação na conferência por caixa.
-- com_identificar_codigo_caixa era SECURITY INVOKER e lia cad_sku_depara e cad_skus
-- sob RLS de skus.view. Operador só com compras_conferencia recebia zero linhas
-- e a aplicação tratava o código como desconhecido.
-- A função passa a SECURITY DEFINER, no mesmo modelo de com_importado_skus_do_codigo:
-- auth.uid(), com_importado_exigir_acesso() e empresa_id só da sessão.
-- De-para ativo do fornecedor tem prioridade. Código oficial ou de barras só entra
-- se não houver de-para. A composição é lida em com_caixa_itens, não na view
-- security_invoker, para a validação não depender de skus.view.
-- Não altera RLS nem cad_sku_depara_pessoa_codigo_uq / cad_sku_depara_sku_pessoa_uq.

CREATE OR REPLACE FUNCTION public.com_identificar_codigo_caixa(
  p_pedido_id uuid,
  p_caixa_id uuid,
  p_codigo text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
  v_empresa := (v_ctx ->> 'empresa_id')::uuid;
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

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) > 1 THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'ambiguo',
      'mensagem', 'O código corresponde a mais de um SKU deste fornecedor.'
    );
  END IF;

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) = 1 THEN
    v_sku := v_depara[1];
    v_origem := 'alternativo';
  ELSE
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
    IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) > 1 THEN
      RETURN pg_catalog.jsonb_build_object(
        'status', 'ambiguo',
        'mensagem', 'O código corresponde a mais de um SKU oficial.'
      );
    END IF;
    IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) = 1 THEN
      v_sku := v_oficial[1];
      v_origem := 'sku';
    ELSE
      RETURN pg_catalog.jsonb_build_object('status', 'desconhecido');
    END IF;
  END IF;

  SELECT COUNT(DISTINCT ci.pedido_item_id)
    INTO v_n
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
  WHERE ci.empresa_id = v_empresa
    AND c.pedido_id = p_pedido_id
    AND ci.caixa_id = p_caixa_id
    AND i.sku_id = v_sku
    AND p.fornecedor_id = v_forn;

  IF v_n > 1 THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'ambiguo',
      'mensagem', 'O código corresponde a mais de um item desta caixa.'
    );
  END IF;

  IF v_n = 0 THEN
    IF EXISTS (
      SELECT 1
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
      WHERE ci.empresa_id = v_empresa
        AND c.pedido_id = p_pedido_id
        AND ci.caixa_id IS DISTINCT FROM p_caixa_id
        AND i.sku_id = v_sku
        AND p.fornecedor_id = v_forn
    ) THEN
      RETURN pg_catalog.jsonb_build_object(
        'status', 'outra_caixa',
        'mensagem', 'Este código pertence a outra caixa deste pedido.'
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'status', 'fora',
      'mensagem', 'O SKU não pertence a esta caixa.'
    );
  END IF;

  SELECT i.id AS pedido_item_id,
         s.id AS sku_id,
         s.codigo AS codigo_sku,
         COALESCE(NULLIF(pg_catalog.btrim(s.descricao), ''), NULLIF(pg_catalog.btrim(s.nome), ''), i.descricao) AS descricao,
         i.descricao AS descricao_fornecedor,
         i.unidade,
         ci.quantidade AS quantidade_prevista,
         COALESCE(l.quantidade_conferida, 0) AS quantidade_conferida,
         loc.codigo AS local_padrao
    INTO v_linha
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
  LEFT JOIN public.cad_locais_estoque loc
    ON loc.id = s.local_padrao_id
   AND loc.empresa_id = s.empresa_id
  LEFT JOIN LATERAL (
    SELECT SUM(r.quantidade) AS quantidade_conferida
    FROM public.com_importado_leituras r
    WHERE r.empresa_id = ci.empresa_id
      AND r.caixa_id = ci.caixa_id
      AND r.pedido_item_id = ci.pedido_item_id
  ) l ON true
  WHERE ci.empresa_id = v_empresa
    AND c.pedido_id = p_pedido_id
    AND ci.caixa_id = p_caixa_id
    AND i.sku_id = v_sku
    AND p.fornecedor_id = v_forn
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
  'Identifica um código na conferência da caixa com SECURITY DEFINER. Exige sessão, addon Compras e permissão de conferência. Empresa só da sessão. De-para ativo do fornecedor prevalece; código oficial ou de barras só na ausência de de-para. Valida a composição em com_caixa_itens. Não lista cadastros e não concede skus.view.';

REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) TO authenticated;
