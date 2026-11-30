-- 4.3.2.2-D3/D4: modelo Atlas nas RPCs exclusivas da conferência por caixa.
-- A checagem ocorre depois de a caixa, a análise ou a divergência existir na empresa da sessão.
-- Caixa de outra empresa continua com o erro de inexistência.
-- Prévia e efetivação já exigem o modelo em com_caixa_plano_fechamento, depois da caixa.
-- O helper não é executável pelos papéis da aplicação.
-- com_registrar_composicao_caixas permanece compartilhada, sem restrição Atlas.
-- Consumidor: server action autenticada em compras/actions.ts. Sem consumidor service_role.
-- Grants da composição: retira anon e service_role. Mantém authenticated e a autorização interna.

CREATE OR REPLACE FUNCTION public.com_caixa_exigir_modelo_atlas(p_empresa uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.com_config cfg
    WHERE cfg.empresa_id = p_empresa
      AND cfg.planilha_pedido_modelo = 'atlas'
  ) THEN
    RAISE EXCEPTION 'Esta conferência de caixa só está disponível quando o modelo de planilha da empresa é Atlas.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.com_caixa_exigir_modelo_atlas(uuid) IS
  'Uso interno das RPCs exclusivas da conferência por caixa. Não concede execução aos papéis da aplicação.';

REVOKE ALL ON FUNCTION public.com_caixa_exigir_modelo_atlas(uuid) FROM PUBLIC, anon, authenticated, service_role;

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
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);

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
  'Identifica um código na conferência da caixa. Exige a caixa na empresa da sessão e planilha_pedido_modelo = atlas. De-para ativo do fornecedor prevalece. Não lista cadastros.';

REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_obter_fechamento_caixa(p_caixa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_id uuid;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  IF EXISTS (
    SELECT 1
    FROM public.com_caixas c
    WHERE c.id = p_caixa_id
      AND c.empresa_id = v_empresa
  ) THEN
    PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
  END IF;
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, p_caixa_id);
  SELECT f.id
    INTO v_id
  FROM public.com_caixa_fechamentos f
  WHERE f.empresa_id = v_empresa
    AND f.caixa_id = p_caixa_id
    AND f.status IN ('em_analise', 'aprovada')
  ORDER BY CASE f.status WHEN 'em_analise' THEN 0 ELSE 1 END
  LIMIT 1;
  IF v_id IS NULL THEN
    SELECT f.id
      INTO v_id
    FROM public.com_caixa_fechamentos f
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = p_caixa_id
    ORDER BY f.solicitada_em DESC
    LIMIT 1;
  END IF;
  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.com_caixa_fechamento_json(v_id, v_empresa);
END;
$$;

COMMENT ON FUNCTION public.com_obter_fechamento_caixa(uuid) IS
  'Devolve a tentativa vigente da caixa da sessão quando o modelo é Atlas. Sem a caixa nesta empresa, não altera o retorno nulo.';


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
    SELECT ci.id, ci.pedido_item_id, ci.quantidade
    FROM public.com_caixa_itens ci
    WHERE ci.empresa_id = v_empresa
      AND ci.caixa_id = v_caixa.id
      AND ci.quantidade IS NOT NULL
  LOOP
    SELECT COALESCE(pg_catalog.sum(l.quantidade), 0)
      INTO v_encontrada
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.caixa_id = v_caixa.id
      AND l.pedido_item_id = v_item.pedido_item_id;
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
  END LOOP;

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


CREATE OR REPLACE FUNCTION public.com_registrar_produto_diferente_caixa(
  p_fechamento_id uuid,
  p_codigo text,
  p_descricao text,
  p_sku_id uuid,
  p_quantidade numeric,
  p_observacao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_codigo text;
  v_norm text;
  v_descricao text;
  v_caixa uuid;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_codigo := pg_catalog.btrim(COALESCE(p_codigo, ''));
  v_descricao := NULLIF(pg_catalog.btrim(COALESCE(p_descricao, '')), '');
  v_norm := public.hugin_normalizar_codigo_etiqueta(v_codigo);

  IF p_quantidade IS NULL OR p_quantidade <= 0 THEN
    RAISE EXCEPTION 'Informe a quantidade encontrada.';
  END IF;
  IF v_codigo = '' AND v_descricao IS NULL THEN
    RAISE EXCEPTION 'Informe o código ou a descrição do produto encontrado.';
  END IF;
  IF p_sku_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.cad_skus s
    WHERE s.id = p_sku_id AND s.empresa_id = v_empresa
  ) THEN
    RAISE EXCEPTION 'O SKU informado não pertence a esta empresa.';
  END IF;

  SELECT f.caixa_id
    INTO v_caixa
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_fechamento_id
    AND f.empresa_id = v_empresa;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Análise não encontrada.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || v_caixa::text)
  );

  SELECT *
    INTO v_fechamento
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_fechamento_id
    AND f.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Análise não encontrada.';
  END IF;
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_fechamento.caixa_id);
  IF v_fechamento.status IS DISTINCT FROM 'em_analise'
     OR v_fechamento.assinatura IS DISTINCT FROM public.com_caixa_assinatura_conferencia(v_empresa, v_fechamento.caixa_id) THEN
    RAISE EXCEPTION 'Esta análise não está mais em aberto. Solicite o fechamento de novo.';
  END IF;

  BEGIN
    INSERT INTO public.com_caixa_fechamento_itens (
      empresa_id, fechamento_id, tipo, quantidade_encontrada,
      codigo_lido, codigo_normalizado, descricao_informada, sku_id, observacao
    ) VALUES (
      v_empresa, v_fechamento.id, 'produto_diferente', p_quantidade,
      NULLIF(v_codigo, ''), NULLIF(v_norm, ''), v_descricao, p_sku_id,
      NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
    );
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Esta ocorrência já está nesta análise.';
  END;

  RETURN public.com_caixa_fechamento_json(v_fechamento.id, v_empresa);
END;
$$;


CREATE OR REPLACE FUNCTION public.com_anotar_divergencia_caixa(
  p_item_id uuid,
  p_observacao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_fechamento_id uuid;
  v_caixa uuid;
  v_status text;
  v_assinatura text;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;

  SELECT i.fechamento_id, f.caixa_id
    INTO v_fechamento_id, v_caixa
  FROM public.com_caixa_fechamento_itens i
  JOIN public.com_caixa_fechamentos f
    ON f.id = i.fechamento_id
   AND f.empresa_id = i.empresa_id
  WHERE i.id = p_item_id
    AND i.empresa_id = v_empresa;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Divergência não encontrada.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || v_caixa::text)
  );

  SELECT i.fechamento_id, f.caixa_id, f.status, f.assinatura
    INTO v_fechamento_id, v_caixa, v_status, v_assinatura
  FROM public.com_caixa_fechamento_itens i
  JOIN public.com_caixa_fechamentos f
    ON f.id = i.fechamento_id
   AND f.empresa_id = i.empresa_id
  WHERE i.id = p_item_id
    AND i.empresa_id = v_empresa
  FOR UPDATE OF f;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Divergência não encontrada.';
  END IF;
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_caixa);
  IF v_status IS DISTINCT FROM 'em_analise'
     OR v_assinatura IS DISTINCT FROM public.com_caixa_assinatura_conferencia(v_empresa, v_caixa) THEN
    RAISE EXCEPTION 'Esta análise não está mais em aberto. Solicite o fechamento de novo.';
  END IF;

  UPDATE public.com_caixa_fechamento_itens
  SET observacao = NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
  WHERE id = p_item_id
    AND empresa_id = v_empresa;

  RETURN public.com_caixa_fechamento_json(v_fechamento_id, v_empresa);
END;
$$;


CREATE OR REPLACE FUNCTION public.com_decidir_fechamento_caixa(
  p_fechamento_id uuid,
  p_decisao text,
  p_observacao text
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
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_assinatura text;
  v_caixa uuid;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_decisao IS DISTINCT FROM 'aprovar' AND p_decisao IS DISTINCT FROM 'rejeitar' THEN
    RAISE EXCEPTION 'Informe a decisão.';
  END IF;

  SELECT f.caixa_id
    INTO v_caixa
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_fechamento_id
    AND f.empresa_id = v_empresa;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Análise não encontrada.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || v_caixa::text)
  );

  SELECT *
    INTO v_fechamento
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_fechamento_id
    AND f.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Análise não encontrada.';
  END IF;

  v_assinatura := public.com_caixa_assinatura_conferencia(v_empresa, v_fechamento.caixa_id);
  IF v_fechamento.assinatura IS DISTINCT FROM v_assinatura THEN
    PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_fechamento.caixa_id);
    RAISE EXCEPTION 'A conferência mudou. Solicite o fechamento de novo.';
  END IF;
  IF v_fechamento.status IS DISTINCT FROM 'em_analise' THEN
    RAISE EXCEPTION 'Esta análise já foi decidida.';
  END IF;

  UPDATE public.com_caixa_fechamentos
  SET status = CASE WHEN p_decisao = 'aprovar' THEN 'aprovada' ELSE 'rejeitada' END,
      decisao = CASE WHEN p_decisao = 'aprovar' THEN 'aprovada' ELSE 'rejeitada' END,
      decisor_id = v_usuario,
      decidida_em = pg_catalog.now(),
      observacao = NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
  WHERE id = v_fechamento.id
    AND empresa_id = v_empresa;

  RETURN public.com_caixa_fechamento_json(v_fechamento.id, v_empresa);
END;
$$;


CREATE OR REPLACE FUNCTION public.com_confirmar_leitura_caixa_importada(p_pedido_id uuid, p_caixa_id uuid, p_pedido_item_id uuid, p_codigo_lido text, p_quantidade numeric, p_requisicao_id uuid, p_aprender boolean, p_codigos_ocr text[], p_origem text,
  p_excedente_fisico boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $body$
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
    PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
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
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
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
  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1
     AND v_skus[1] IS DISTINCT FROM v_sku THEN
    RAISE EXCEPTION 'Este código já está associado a outro SKU deste fornecedor.';
  END IF;

  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1 AND v_skus[1] = v_sku THEN
    v_aprender := false;
    v_origem := 'alternativo';
  ELSE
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
  IF v_oficial_outro AND NOT v_oficial THEN
    RAISE EXCEPTION 'Este código é o código oficial de outro SKU.';
  END IF;

  IF v_oficial AND NOT v_oficial_outro THEN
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

  SELECT COALESCE(SUM(COALESCE(l.quantidade_recebida, l.quantidade)), 0)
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

  IF NOT COALESCE(p_excedente_fisico, false) THEN
    IF v_prevista IS NOT NULL AND v_conferida_caixa + p_quantidade > v_prevista THEN
      RAISE EXCEPTION 'A quantidade supera o saldo pendente desta caixa.';
    END IF;
    IF v_prevista_pedido IS NOT NULL AND v_conferida_pedido + v_recebida_fora + p_quantidade > v_prevista_pedido THEN
      RAISE EXCEPTION 'A quantidade supera o saldo do item no pedido.';
    END IF;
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
    PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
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
$body$;

COMMENT ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) IS
  'Confirma a leitura fisica da caixa quando planilha_pedido_modelo = atlas, com ou sem excedente. De-para ativo tem prioridade. Nao recebe, loteia nem movimenta.';

REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) TO authenticated;


COMMENT ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) IS
  'Solicita o fechamento da caixa da sessão quando o modelo é Atlas. Caixa de outra empresa não é encontrada.';

COMMENT ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) IS
  'Registra produto encontrado fora da composição quando o modelo é Atlas. Não cria SKU, leitura, recebimento nem movimento.';

COMMENT ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) IS
  'Anota divergência da análise da sessão quando o modelo é Atlas.';

COMMENT ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) IS
  'Registra aprovação ou rejeição da tentativa quando o modelo é Atlas. Aprovação não fecha a caixa.';

REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_obter_fechamento_caixa(uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_obter_fechamento_caixa(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.com_registrar_composicao_caixas(uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_registrar_composicao_caixas(uuid, jsonb) TO authenticated;
