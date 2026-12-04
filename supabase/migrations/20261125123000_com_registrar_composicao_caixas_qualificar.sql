-- Pacote 3.4: qualifica colunas de com_registrar_composicao_caixas.
-- O RETURNS TABLE declara pedido_item_id. A consulta em com_caixa_itens
-- usava esse nome sem alias e o PostgreSQL recusava a função com
-- "column reference pedido_item_id is ambiguous".
-- Assinatura, grants, idempotência e quantidade nula permanecem.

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
