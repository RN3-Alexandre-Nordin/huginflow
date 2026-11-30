-- 4.3.2.2-D2: ordem de locks da composição e da decisão/anotação.
-- Composição: advisory caixa-fechamento, pedido, itens do pedido por id, caixas por id,
-- e só então o status. Caixa encerrada não recebe item novo.
-- Inclusão em caixa aberta continua invalidando análise cuja assinatura divergiu.
-- Decisão, anotação e produto diferente: advisory caixa-fechamento antes da linha
-- de com_caixa_fechamentos, a mesma ordem da solicitação e da efetivação.
-- Regras de negócio, contratos e grants permanecem.

CREATE OR REPLACE FUNCTION public.com_registrar_composicao_caixas(
  p_pedido uuid,
  p_itens jsonb
)
RETURNS TABLE (codigo text, pedido_item_id uuid, resultado text, detalhe text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_empresa uuid;
  v_item jsonb;
  v_codigo text;
  v_pedido_item uuid;
  v_qtd numeric;
  v_caixa_id uuid;
  v_caixa_pedido uuid;
  v_status text;
  v_recebimento uuid;
  v_atual numeric;
  v_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  v_empresa := public.current_user_empresa_id();
  IF v_empresa IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa';
  END IF;
  IF NOT (
    public.current_user_is_superadmin()
    OR public.check_permission('compras_pedidos', 'create')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para compor caixas';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_pedidos p
    WHERE p.id = p_pedido
      AND p.empresa_id = v_empresa
  ) THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(COALESCE(p_itens, '[]'::jsonb)) AS e(value)
  LOOP
    v_codigo := upper(regexp_replace(COALESCE(v_item->>'codigo', ''), '[^A-Za-z0-9]', '', 'g'));
    v_pedido_item := NULLIF(v_item->>'pedido_item_id', '')::uuid;
    IF v_codigo = '' OR v_pedido_item IS NULL THEN
      CONTINUE;
    END IF;
    SELECT c.id
      INTO v_caixa_id
    FROM public.com_caixas c
    WHERE c.empresa_id = v_empresa
      AND c.codigo = v_codigo
      AND c.pedido_id = p_pedido;
    IF v_caixa_id IS NOT NULL AND NOT (v_caixa_id = ANY (v_ids)) THEN
      v_ids := v_ids || v_caixa_id;
    END IF;
  END LOOP;

  IF COALESCE(array_length(v_ids, 1), 0) > 0 THEN
    FOR v_caixa_id IN
      SELECT x.id
      FROM unnest(v_ids) AS x(id)
      ORDER BY x.id
    LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || v_caixa_id::text)
      );
    END LOOP;
  END IF;

  PERFORM 1
  FROM public.com_pedidos p
  WHERE p.id = p_pedido
    AND p.empresa_id = v_empresa
  FOR UPDATE;

  PERFORM 1
  FROM public.com_pedido_itens i
  WHERE i.empresa_id = v_empresa
    AND i.pedido_id = p_pedido
  ORDER BY i.id
  FOR UPDATE;

  IF COALESCE(array_length(v_ids, 1), 0) > 0 THEN
    PERFORM 1
    FROM public.com_caixas c
    WHERE c.empresa_id = v_empresa
      AND c.id = ANY (v_ids)
    ORDER BY c.id
    FOR UPDATE;
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(COALESCE(p_itens, '[]'::jsonb)) AS e(value)
  LOOP
    v_codigo := upper(regexp_replace(COALESCE(v_item->>'codigo', ''), '[^A-Za-z0-9]', '', 'g'));
    v_pedido_item := NULLIF(v_item->>'pedido_item_id', '')::uuid;
    IF v_item ? 'quantidade' AND v_item->>'quantidade' IS NOT NULL AND v_item->>'quantidade' <> '' THEN
      v_qtd := (v_item->>'quantidade')::numeric;
    ELSE
      v_qtd := NULL;
    END IF;

    IF v_codigo = '' OR v_pedido_item IS NULL THEN
      CONTINUE;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.com_pedido_itens i
      WHERE i.id = v_pedido_item
        AND i.pedido_id = p_pedido
        AND i.empresa_id = v_empresa
    ) THEN
      codigo := v_codigo;
      pedido_item_id := v_pedido_item;
      resultado := 'conflito';
      detalhe := 'O item não pertence a este pedido.';
      RETURN NEXT;
      CONTINUE;
    END IF;

    SELECT c.id, c.pedido_id, c.status, c.recebimento_id
      INTO v_caixa_id, v_caixa_pedido, v_status, v_recebimento
    FROM public.com_caixas c
    WHERE c.empresa_id = v_empresa
      AND c.codigo = v_codigo;

    IF v_caixa_id IS NULL THEN
      codigo := v_codigo;
      pedido_item_id := v_pedido_item;
      resultado := 'conflito';
      detalhe := 'A caixa não está cadastrada neste pedido.';
      RETURN NEXT;
      CONTINUE;
    END IF;

    IF v_caixa_pedido <> p_pedido THEN
      codigo := v_codigo;
      pedido_item_id := v_pedido_item;
      resultado := 'conflito';
      detalhe := 'A caixa pertence a outro pedido.';
      RETURN NEXT;
      CONTINUE;
    END IF;

    SELECT ci.quantidade
      INTO v_atual
    FROM public.com_caixa_itens ci
    WHERE ci.empresa_id = v_empresa
      AND ci.caixa_id = v_caixa_id
      AND ci.pedido_item_id = v_pedido_item;

    IF FOUND THEN
      IF v_atual IS NOT DISTINCT FROM v_qtd THEN
        codigo := v_codigo;
        pedido_item_id := v_pedido_item;
        resultado := 'reutilizada';
        detalhe := NULL;
        RETURN NEXT;
      ELSE
        codigo := v_codigo;
        pedido_item_id := v_pedido_item;
        resultado := 'conflito';
        detalhe := 'A composição já gravada é diferente e não foi alterada.';
        RETURN NEXT;
      END IF;
      CONTINUE;
    END IF;

    IF v_status <> 'aberta' OR v_recebimento IS NOT NULL THEN
      codigo := v_codigo;
      pedido_item_id := v_pedido_item;
      resultado := 'conflito';
      detalhe := 'A caixa já entrou em recebimento. A composição não foi alterada.';
      RETURN NEXT;
      CONTINUE;
    END IF;

    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
    VALUES (v_empresa, v_caixa_id, v_pedido_item, v_qtd);

    PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_caixa_id);

    codigo := v_codigo;
    pedido_item_id := v_pedido_item;
    resultado := 'criada';
    detalhe := NULL;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.com_registrar_composicao_caixas(uuid, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.com_registrar_composicao_caixas(uuid, jsonb) TO authenticated, service_role;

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

COMMENT ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) IS
  'Registra produto encontrado fora da composição. Não cria SKU, leitura, recebimento nem movimento.';

COMMENT ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) IS
  'Registra aprovação ou rejeição da tentativa. Aprovação libera a escolha de destino e não fecha a caixa. Rejeição devolve a conferência e preserva o histórico.';

REVOKE ALL ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) TO authenticated;
