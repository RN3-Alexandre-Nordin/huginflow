CREATE OR REPLACE FUNCTION public.zpa_solicitar_troca(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_sessao_id uuid,
  p_impressora_nova_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
  v_est public.zpa_estacoes%ROWTYPE;
  v_nova public.zpa_impressoras%ROWTYPE;
  v_troca public.zpa_trocas%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;

  PERFORM public.zpa_consolidar_sessoes_expiradas(p_empresa_id);

  SELECT * INTO v_sess FROM public.zpa_sessoes
  WHERE id = p_sessao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sessao_inexistente';
  END IF;
  IF v_sess.operador_usuario_id <> p_operador_usuario_id THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;
  IF v_sess.status = 'ativa' AND EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND (sessao_id = v_sess.id OR estacao_id = v_sess.estacao_id OR impressora_nova_id = p_impressora_nova_id)
      AND public.zpa_troca_aberta(estado)
  ) THEN
    RAISE EXCEPTION 'troca_aberta';
  END IF;
  IF v_sess.status <> 'ativa' OR v_sess.reserva_ate <= now() THEN
    RAISE EXCEPTION 'sessao_expirada';
  END IF;

  SELECT * INTO v_est FROM public.zpa_estacoes
  WHERE id = v_sess.estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_est.ativo IS NOT TRUE OR v_est.revogada_em IS NOT NULL THEN
    RAISE EXCEPTION 'estacao_nao_autorizada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE empresa_id = p_empresa_id AND estacao_id = v_sess.estacao_id AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'credencial_inativa';
  END IF;

  SELECT * INTO v_nova FROM public.zpa_impressoras
  WHERE id = p_impressora_nova_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'impressora_inexistente';
  END IF;
  IF v_nova.id = v_sess.impressora_id THEN
    RAISE EXCEPTION 'impressora_igual';
  END IF;
  IF v_nova.ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'impressora_inativa';
  END IF;
  IF v_nova.bloqueio_envio_em IS NOT NULL
     AND (v_nova.bloqueio_liberado_em IS NULL OR v_nova.bloqueio_liberado_em < v_nova.bloqueio_envio_em) THEN
    RAISE EXCEPTION 'impressora_bloqueada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras
    WHERE empresa_id = p_empresa_id
      AND estacao_id = v_sess.estacao_id
      AND impressora_id = p_impressora_nova_id
      AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'impressora_nao_autorizada';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND (estacao_id = v_sess.estacao_id OR impressora_nova_id = p_impressora_nova_id)
      AND public.zpa_troca_aberta(estado)
  ) THEN
    RAISE EXCEPTION 'troca_aberta';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND impressora_id = p_impressora_nova_id
      AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'impressora_ocupada';
  END IF;

  INSERT INTO public.zpa_trocas (
    empresa_id, sessao_id, estacao_id, operador_usuario_id,
    impressora_anterior_id, impressora_nova_id, estado, agente_iniciou
  ) VALUES (
    p_empresa_id, v_sess.id, v_sess.estacao_id, v_sess.operador_usuario_id,
    v_sess.impressora_id, p_impressora_nova_id, 'solicitada', false
  )
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

