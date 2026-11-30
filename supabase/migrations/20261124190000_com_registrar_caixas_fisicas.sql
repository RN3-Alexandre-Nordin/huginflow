-- Cadastro idempotente das caixas físicas da planilha Atlas.
-- Não altera pedido, item, recebimento nem as RPCs de movimento e fechamento.
-- Não aplicar em DEV/PROD sem autorização explícita.

CREATE OR REPLACE FUNCTION public.com_registrar_caixas_fisicas(
  p_pedido uuid,
  p_codigos text[]
)
RETURNS TABLE (codigo text, resultado text, detalhe text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_empresa uuid;
  v_usuario uuid;
  v_codigo text;
  v_norm text;
  v_outro uuid;
  v_outro_numero text;
  v_n integer;
  v_parar boolean := false;
BEGIN
  v_empresa := public.current_user_empresa_id();
  IF v_empresa IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa';
  END IF;
  IF NOT (
    public.current_user_is_superadmin()
    OR public.check_permission('compras_pedidos', 'create')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para cadastrar caixas';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_pedidos
    WHERE id = p_pedido
      AND empresa_id = v_empresa
  ) THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  SELECT id INTO v_usuario
  FROM public.usuarios
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  FOREACH v_codigo IN ARRAY COALESCE(p_codigos, ARRAY[]::text[])
  LOOP
    v_norm := upper(regexp_replace(COALESCE(v_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
    IF v_norm = '' THEN
      CONTINUE;
    END IF;

    IF v_parar THEN
      codigo := v_norm;
      resultado := 'interrompida';
      detalhe := 'A associação parou num conflito anterior.';
      RETURN NEXT;
      CONTINUE;
    END IF;

    v_outro := NULL;
    v_outro_numero := NULL;
    SELECT c.pedido_id, p.numero
      INTO v_outro, v_outro_numero
    FROM public.com_caixas c
    JOIN public.com_pedidos p
      ON p.id = c.pedido_id
     AND p.empresa_id = c.empresa_id
    WHERE c.empresa_id = v_empresa
      AND c.codigo = v_norm;

    IF v_outro IS NOT NULL AND v_outro = p_pedido THEN
      codigo := v_norm;
      resultado := 'vinculada';
      detalhe := NULL;
      RETURN NEXT;
      CONTINUE;
    END IF;

    IF v_outro IS NOT NULL AND v_outro <> p_pedido THEN
      codigo := v_norm;
      resultado := 'conflito';
      detalhe := COALESCE(v_outro_numero, v_outro::text);
      RETURN NEXT;
      v_parar := true;
      CONTINUE;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('com_caixas:' || v_empresa::text));

    SELECT COALESCE(MAX(numero), 0) + 1
      INTO v_n
    FROM public.com_caixas
    WHERE empresa_id = v_empresa;

    UPDATE public.com_config
    SET caixa_proximo = GREATEST(caixa_proximo, v_n + 1)
    WHERE empresa_id = v_empresa;

    INSERT INTO public.com_caixas (
      empresa_id, pedido_id, numero, codigo, status, criado_usuario_id
    ) VALUES (
      v_empresa, p_pedido, v_n, v_norm, 'aberta', v_usuario
    );

    codigo := v_norm;
    resultado := 'criada';
    detalhe := NULL;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.com_registrar_caixas_fisicas(uuid, text[]) FROM public;
GRANT EXECUTE ON FUNCTION public.com_registrar_caixas_fisicas(uuid, text[]) TO authenticated, service_role;
