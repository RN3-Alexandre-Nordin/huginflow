-- B05.4-D1.3-A: lease do Print Agent separado da atividade humana.
-- ultima_atividade_operador_em: só o cockpit (zpa_renovar_sessao) atualiza.
-- lease_renovado_em: só o agente autenticado. Reserva continua em 120 s.

ALTER TABLE public.zpa_sessoes
  ADD COLUMN IF NOT EXISTS ultima_atividade_operador_em timestamptz,
  ADD COLUMN IF NOT EXISTS lease_renovado_em timestamptz;

UPDATE public.zpa_sessoes
SET ultima_atividade_operador_em = COALESCE(renovada_em, iniciada_em, now())
WHERE ultima_atividade_operador_em IS NULL;

ALTER TABLE public.zpa_sessoes
  ALTER COLUMN ultima_atividade_operador_em SET DEFAULT now();

ALTER TABLE public.zpa_sessoes
  ALTER COLUMN ultima_atividade_operador_em SET NOT NULL;

CREATE OR REPLACE FUNCTION public.zpa_renovar_sessao(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_sessao_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
  v_est public.zpa_estacoes%ROWTYPE;
  v_imp public.zpa_impressoras%ROWTYPE;
  v_troca_aberta boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;

  SELECT * INTO v_sess FROM public.zpa_sessoes
  WHERE id = p_sessao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sessao_inexistente';
  END IF;
  IF v_sess.operador_usuario_id <> p_operador_usuario_id THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND sessao_id = v_sess.id
      AND public.zpa_troca_aberta(estado)
  ) INTO v_troca_aberta;

  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND estacao_id = v_sess.estacao_id
      AND sessao_id <> v_sess.id
      AND public.zpa_troca_aberta(estado)
  ) THEN
    RAISE EXCEPTION 'troca_aberta';
  END IF;

  IF v_sess.status = 'ativa' AND v_sess.reserva_ate <= now() AND NOT v_troca_aberta THEN
    UPDATE public.zpa_sessoes
    SET status = 'expirada', encerrada_em = now(), encerrada_motivo = 'expiracao', updated_at = now()
    WHERE id = v_sess.id;
    RAISE EXCEPTION 'sessao_expirada';
  END IF;
  IF v_sess.status <> 'ativa' THEN
    RAISE EXCEPTION 'sessao_nao_renovavel';
  END IF;

  PERFORM 1 FROM public.usuarios
  WHERE id = p_operador_usuario_id AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'operador_invalido';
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

  SELECT * INTO v_imp FROM public.zpa_impressoras
  WHERE id = v_sess.impressora_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_imp.ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'impressora_inativa';
  END IF;
  IF v_imp.bloqueio_envio_em IS NOT NULL
     AND (v_imp.bloqueio_liberado_em IS NULL OR v_imp.bloqueio_liberado_em < v_imp.bloqueio_envio_em) THEN
    RAISE EXCEPTION 'impressora_bloqueada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras
    WHERE empresa_id = p_empresa_id
      AND estacao_id = v_sess.estacao_id
      AND impressora_id = v_sess.impressora_id
      AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'impressora_nao_autorizada';
  END IF;

  UPDATE public.zpa_sessoes
  SET reserva_ate = now() + interval '120 seconds',
      renovada_em = now(),
      ultima_atividade_operador_em = now(),
      updated_at = now()
  WHERE id = v_sess.id
    AND impressora_id = v_sess.impressora_id
    AND operador_usuario_id = v_sess.operador_usuario_id
    AND estacao_id = v_sess.estacao_id
    AND identidade_fisica_ok IS NOT DISTINCT FROM v_sess.identidade_fisica_ok
  RETURNING * INTO v_sess;

  RETURN public.zpa_sessao_json(v_sess);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_renovar_lease_agente(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
  v_est public.zpa_estacoes%ROWTYPE;
  v_imp public.zpa_impressoras%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_retry integer;
  v_atividade timestamptz;
  v_identidade boolean;
  v_operador uuid;
  v_impressora uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));

  IF p_empresa_id IS NULL OR p_estacao_id IS NULL OR p_credencial_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empresa_inativa');
  END IF;

  SELECT * INTO v_est FROM public.zpa_estacoes
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_est.ativo IS NOT TRUE OR v_est.revogada_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'estacao_revogada');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE id = p_credencial_id
      AND empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND ativa IS TRUE
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'credencial_revogada');
  END IF;

  SELECT * INTO v_sess FROM public.zpa_sessoes
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND status = 'ativa'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'sessao_inexistente');
  END IF;

  v_operador := v_sess.operador_usuario_id;
  v_impressora := v_sess.impressora_id;
  v_identidade := v_sess.identidade_fisica_ok;
  v_atividade := v_sess.ultima_atividade_operador_em;

  IF v_sess.reserva_ate <= v_now THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.zpa_trocas
      WHERE empresa_id = p_empresa_id
        AND sessao_id = v_sess.id
        AND public.zpa_troca_aberta(estado)
    ) THEN
      UPDATE public.zpa_sessoes
      SET status = 'expirada', encerrada_em = v_now, encerrada_motivo = 'expiracao', updated_at = v_now
      WHERE id = v_sess.id
        AND empresa_id = p_empresa_id
        AND status = 'ativa';
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'sessao_expirada');
  END IF;

  IF v_sess.lease_renovado_em IS NOT NULL AND v_sess.lease_renovado_em > v_now - interval '10 seconds' THEN
    v_retry := CEIL(EXTRACT(EPOCH FROM (v_sess.lease_renovado_em + interval '10 seconds' - v_now)))::integer;
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'rate_limited',
      'retry_after_seconds', GREATEST(v_retry, 1)
    );
  END IF;

  IF v_atividade IS NULL OR v_atividade <= v_now - interval '15 minutes' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'operador_inativo');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = v_operador AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'operador_inativo');
  END IF;

  SELECT * INTO v_imp FROM public.zpa_impressoras
  WHERE id = v_impressora AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_imp.ativo IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'impressora_inativa');
  END IF;
  IF v_imp.bloqueio_envio_em IS NOT NULL
     AND (v_imp.bloqueio_liberado_em IS NULL OR v_imp.bloqueio_liberado_em < v_imp.bloqueio_envio_em) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'impressora_bloqueada');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND impressora_id = v_impressora
      AND ativa IS TRUE
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'impressora_nao_autorizada');
  END IF;

  UPDATE public.zpa_sessoes
  SET reserva_ate = v_now + interval '120 seconds',
      renovada_em = v_now,
      lease_renovado_em = v_now,
      updated_at = v_now
  WHERE id = v_sess.id
    AND empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND operador_usuario_id = v_operador
    AND impressora_id = v_impressora
    AND identidade_fisica_ok IS NOT DISTINCT FROM v_identidade
    AND status = 'ativa'
  RETURNING * INTO v_sess;

  IF v_sess.operador_usuario_id IS DISTINCT FROM v_operador
     OR v_sess.estacao_id IS DISTINCT FROM p_estacao_id
     OR v_sess.impressora_id IS DISTINCT FROM v_impressora
     OR v_sess.identidade_fisica_ok IS DISTINCT FROM v_identidade
     OR v_sess.ultima_atividade_operador_em IS DISTINCT FROM v_atividade THEN
    RAISE EXCEPTION 'lease_inconsistente';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'session_id', v_sess.id,
    'reservation_expires_at', v_sess.reserva_ate,
    'renewed_at', v_sess.lease_renovado_em
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_renovar_lease_agente(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_renovar_lease_agente(uuid, uuid, uuid) TO service_role;
