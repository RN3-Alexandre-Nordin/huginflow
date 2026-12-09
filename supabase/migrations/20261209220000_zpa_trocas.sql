-- B05.4-C: troca operacional em duas fases.
-- A sessão anterior permanece ativa até a confirmação física.
-- Não há expiração automática de troca nem transferência de trabalhos.

CREATE TABLE public.zpa_trocas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  sessao_id uuid NOT NULL,
  estacao_id uuid NOT NULL,
  operador_usuario_id uuid NOT NULL,
  impressora_anterior_id uuid NOT NULL,
  impressora_nova_id uuid NOT NULL,
  estado text NOT NULL CHECK (estado IN ('solicitada', 'em_conexao', 'falha', 'confirmada', 'cancelada', 'recuperada')),
  agente_iniciou boolean NOT NULL DEFAULT false,
  tentativa_id uuid NULL,
  mac_informado text NULL,
  numero_serie_informado text NULL,
  hi_ok boolean NULL,
  hs_ok boolean NULL,
  motivo text NULL,
  solicitada_em timestamptz NOT NULL DEFAULT now(),
  iniciada_em timestamptz NULL,
  confirmada_em timestamptz NULL,
  encerrada_em timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, sessao_id) REFERENCES public.zpa_sessoes (empresa_id, id),
  FOREIGN KEY (empresa_id, estacao_id) REFERENCES public.zpa_estacoes (empresa_id, id),
  FOREIGN KEY (empresa_id, operador_usuario_id) REFERENCES public.usuarios (empresa_id, id),
  FOREIGN KEY (empresa_id, impressora_anterior_id) REFERENCES public.zpa_impressoras (empresa_id, id),
  FOREIGN KEY (empresa_id, impressora_nova_id) REFERENCES public.zpa_impressoras (empresa_id, id),
  CONSTRAINT zpa_trocas_impressoras_distintas CHECK (impressora_anterior_id <> impressora_nova_id),
  CONSTRAINT zpa_trocas_fase CHECK (
    (estado = 'solicitada' AND agente_iniciou IS FALSE AND tentativa_id IS NULL AND iniciada_em IS NULL AND confirmada_em IS NULL AND encerrada_em IS NULL)
    OR (estado = 'em_conexao' AND agente_iniciou IS TRUE AND tentativa_id IS NOT NULL AND iniciada_em IS NOT NULL AND confirmada_em IS NULL AND encerrada_em IS NULL)
    OR (estado = 'falha' AND agente_iniciou IS TRUE AND tentativa_id IS NOT NULL AND iniciada_em IS NOT NULL AND confirmada_em IS NULL AND encerrada_em IS NULL AND motivo IS NOT NULL)
    OR (estado = 'confirmada' AND agente_iniciou IS TRUE AND tentativa_id IS NOT NULL AND confirmada_em IS NOT NULL AND encerrada_em IS NOT NULL)
    OR (estado = 'cancelada' AND agente_iniciou IS FALSE AND confirmada_em IS NULL AND encerrada_em IS NOT NULL)
    OR (estado = 'recuperada' AND agente_iniciou IS TRUE AND tentativa_id IS NOT NULL AND confirmada_em IS NULL AND encerrada_em IS NOT NULL)
  )
);

CREATE UNIQUE INDEX zpa_trocas_aberta_estacao
  ON public.zpa_trocas (empresa_id, estacao_id)
  WHERE estado IN ('solicitada', 'em_conexao', 'falha');

CREATE UNIQUE INDEX zpa_trocas_aberta_impressora
  ON public.zpa_trocas (empresa_id, impressora_nova_id)
  WHERE estado IN ('solicitada', 'em_conexao', 'falha');

CREATE UNIQUE INDEX zpa_trocas_tentativa
  ON public.zpa_trocas (tentativa_id)
  WHERE tentativa_id IS NOT NULL;

CREATE INDEX zpa_trocas_empresa_sessao
  ON public.zpa_trocas (empresa_id, sessao_id, created_at DESC);

CREATE INDEX zpa_trocas_empresa_operador
  ON public.zpa_trocas (empresa_id, operador_usuario_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.zpa_troca_aberta(p_estado text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_estado IN ('solicitada', 'em_conexao', 'falha');
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_json(p public.zpa_trocas)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'empresa_id', p.empresa_id,
    'sessao_id', p.sessao_id,
    'estacao_id', p.estacao_id,
    'operador_usuario_id', p.operador_usuario_id,
    'impressora_anterior_id', p.impressora_anterior_id,
    'impressora_nova_id', p.impressora_nova_id,
    'estado', p.estado,
    'agente_iniciou', p.agente_iniciou,
    'tentativa_id', p.tentativa_id,
    'mac_informado', p.mac_informado,
    'numero_serie_informado', p.numero_serie_informado,
    'hi_ok', p.hi_ok,
    'hs_ok', p.hs_ok,
    'motivo', p.motivo,
    'solicitada_em', p.solicitada_em,
    'iniciada_em', p.iniciada_em,
    'confirmada_em', p.confirmada_em,
    'encerrada_em', p.encerrada_em,
    'idempotente', false
  );
$$;

CREATE OR REPLACE FUNCTION public.zpa_consolidar_sessoes_expiradas(p_empresa_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  UPDATE public.zpa_sessoes AS s
  SET status = 'expirada',
      encerrada_em = now(),
      encerrada_motivo = 'expiracao',
      updated_at = now()
  WHERE s.empresa_id = p_empresa_id
    AND s.status = 'ativa'
    AND s.reserva_ate <= now()
    AND NOT EXISTS (
      SELECT 1 FROM public.zpa_trocas t
      WHERE t.empresa_id = s.empresa_id
        AND t.sessao_id = s.id
        AND public.zpa_troca_aberta(t.estado)
    );
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_abrir_sessao(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_estacao_id uuid,
  p_impressora_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_est public.zpa_estacoes%ROWTYPE;
  v_imp public.zpa_impressoras%ROWTYPE;
  v_sess public.zpa_sessoes%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;

  PERFORM 1 FROM public.usuarios
  WHERE id = p_operador_usuario_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_operador_usuario_id AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;

  SELECT * INTO v_est FROM public.zpa_estacoes
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'estacao_inexistente';
  END IF;

  SELECT * INTO v_imp FROM public.zpa_impressoras
  WHERE id = p_impressora_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'impressora_inexistente';
  END IF;

  PERFORM public.zpa_consolidar_sessoes_expiradas(p_empresa_id);

  IF v_est.ativo IS NOT TRUE OR v_est.revogada_em IS NOT NULL THEN
    RAISE EXCEPTION 'estacao_nao_autorizada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'credencial_inativa';
  END IF;
  IF v_imp.ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'impressora_inativa';
  END IF;
  IF v_imp.bloqueio_envio_em IS NOT NULL
     AND (v_imp.bloqueio_liberado_em IS NULL OR v_imp.bloqueio_liberado_em < v_imp.bloqueio_envio_em) THEN
    RAISE EXCEPTION 'impressora_bloqueada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND impressora_id = p_impressora_id
      AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'impressora_nao_autorizada';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND public.zpa_troca_aberta(estado)
  ) THEN
    RAISE EXCEPTION 'troca_aberta';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND impressora_nova_id = p_impressora_id
      AND public.zpa_troca_aberta(estado)
  ) THEN
    RAISE EXCEPTION 'impressora_ocupada';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id AND operador_usuario_id = p_operador_usuario_id AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'sessao_operador_conflito';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id AND impressora_id = p_impressora_id AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'impressora_ocupada';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'sessao_estacao_conflito';
  END IF;

  BEGIN
    INSERT INTO public.zpa_sessoes (
      empresa_id, estacao_id, impressora_id, impressora_classe, operador_usuario_id,
      status, reserva_ate, identidade_fisica_ok
    ) VALUES (
      p_empresa_id, p_estacao_id, p_impressora_id, v_imp.classe, p_operador_usuario_id,
      'ativa', now() + interval '120 seconds', false
    )
    RETURNING * INTO v_sess;
  EXCEPTION
    WHEN unique_violation THEN
      IF SQLERRM ILIKE '%zpa_sessoes_impressora_ativa%' OR SQLERRM ILIKE '%zpa_sessoes_portatil_ativa%' THEN
        RAISE EXCEPTION 'impressora_ocupada';
      ELSIF SQLERRM ILIKE '%zpa_sessoes_estacao_ativa%' THEN
        RAISE EXCEPTION 'sessao_estacao_conflito';
      ELSIF SQLERRM ILIKE '%zpa_sessoes_operador_ativa%' THEN
        RAISE EXCEPTION 'sessao_operador_conflito';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN public.zpa_sessao_json(v_sess);
END;
$$;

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
      updated_at = now()
  WHERE id = v_sess.id
    AND impressora_id = v_sess.impressora_id
  RETURNING * INTO v_sess;

  RETURN public.zpa_sessao_json(v_sess);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_encerrar_sessao(
  p_empresa_id uuid,
  p_sessao_id uuid,
  p_ator_usuario_id uuid,
  p_autorizacao_administrativa boolean DEFAULT false,
  p_motivo text DEFAULT 'operador'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
  v_motivo text := COALESCE(p_motivo, 'operador');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  IF v_motivo NOT IN ('turno', 'operador', 'revogacao', 'suporte') THEN
    RAISE EXCEPTION 'motivo_invalido';
  END IF;

  SELECT * INTO v_sess FROM public.zpa_sessoes
  WHERE id = p_sessao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sessao_inexistente';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_ator_usuario_id AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;

  IF p_autorizacao_administrativa IS NOT TRUE AND p_ator_usuario_id IS DISTINCT FROM v_sess.operador_usuario_id THEN
    RAISE EXCEPTION 'encerramento_nao_autorizado';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND sessao_id = v_sess.id
      AND public.zpa_troca_aberta(estado)
  ) THEN
    RAISE EXCEPTION 'troca_aberta';
  END IF;

  IF v_sess.status = 'ativa' AND v_sess.reserva_ate <= now() THEN
    UPDATE public.zpa_sessoes
    SET status = 'expirada', encerrada_em = now(), encerrada_motivo = 'expiracao', updated_at = now()
    WHERE id = v_sess.id
    RETURNING * INTO v_sess;
    RETURN public.zpa_sessao_json(v_sess);
  END IF;

  IF v_sess.status <> 'ativa' THEN
    RAISE EXCEPTION 'sessao_nao_encerravel';
  END IF;

  UPDATE public.zpa_sessoes
  SET status = CASE WHEN v_motivo = 'revogacao' THEN 'revogada' ELSE 'encerrada' END,
      encerrada_em = now(),
      encerrada_motivo = v_motivo,
      updated_at = now()
  WHERE id = v_sess.id
  RETURNING * INTO v_sess;

  RETURN public.zpa_sessao_json(v_sess);
END;
$$;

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

CREATE OR REPLACE FUNCTION public.zpa_troca_exigir_agente(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_troca_id uuid
) RETURNS public.zpa_trocas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
  v_est public.zpa_estacoes%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE id = p_credencial_id
      AND empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'credencial_inativa';
  END IF;
  SELECT * INTO v_troca FROM public.zpa_trocas
  WHERE id = p_troca_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_troca.estacao_id <> p_estacao_id THEN
    RAISE EXCEPTION 'troca_inexistente';
  END IF;
  SELECT * INTO v_est FROM public.zpa_estacoes
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_est.ativo IS NOT TRUE OR v_est.revogada_em IS NOT NULL THEN
    RAISE EXCEPTION 'estacao_nao_autorizada';
  END IF;
  RETURN v_troca;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_iniciar_conexao(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_troca_id uuid,
  p_tentativa_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
  v_tentativa uuid := p_tentativa_id;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  v_troca := public.zpa_troca_exigir_agente(p_empresa_id, p_estacao_id, p_credencial_id, p_troca_id);
  IF v_tentativa IS NULL THEN
    v_tentativa := gen_random_uuid();
  END IF;
  IF v_troca.estado = 'em_conexao' AND v_troca.tentativa_id = v_tentativa THEN
    RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
  END IF;
  IF v_troca.tentativa_id IS NOT NULL AND v_troca.tentativa_id IS DISTINCT FROM v_tentativa THEN
    RAISE EXCEPTION 'tentativa_atrasada';
  END IF;
  IF v_troca.estado <> 'solicitada' OR v_troca.agente_iniciou IS TRUE THEN
    RAISE EXCEPTION 'troca_estado_invalido';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE tentativa_id = v_tentativa AND id <> v_troca.id
  ) THEN
    RAISE EXCEPTION 'tentativa_atrasada';
  END IF;

  UPDATE public.zpa_trocas
  SET estado = 'em_conexao',
      agente_iniciou = true,
      tentativa_id = v_tentativa,
      iniciada_em = now(),
      updated_at = now()
  WHERE id = v_troca.id
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_registrar_identidade(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_troca_id uuid,
  p_tentativa_id uuid,
  p_mac text,
  p_numero_serie text,
  p_hi_ok boolean,
  p_hs_ok boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
  v_imp public.zpa_impressoras%ROWTYPE;
  v_mac text;
  v_serie text := NULLIF(btrim(COALESCE(p_numero_serie, '')), '');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  v_troca := public.zpa_troca_exigir_agente(p_empresa_id, p_estacao_id, p_credencial_id, p_troca_id);
  IF p_tentativa_id IS NULL OR v_troca.tentativa_id IS DISTINCT FROM p_tentativa_id THEN
    RAISE EXCEPTION 'tentativa_atrasada';
  END IF;
  IF v_troca.estado <> 'em_conexao' THEN
    IF v_troca.mac_informado IS NOT NULL
       AND v_troca.estado IN ('falha', 'confirmada', 'recuperada') THEN
      RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
    END IF;
    RAISE EXCEPTION 'troca_estado_invalido';
  END IF;

  v_mac := public.zpa_mac_bluetooth(p_mac);
  IF v_mac IS NULL THEN
    RAISE EXCEPTION 'mac_divergente';
  END IF;
  SELECT * INTO v_imp FROM public.zpa_impressoras
  WHERE id = v_troca.impressora_nova_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_imp.mac_bluetooth IS DISTINCT FROM v_mac THEN
    RAISE EXCEPTION 'mac_divergente';
  END IF;
  IF v_imp.numero_serie IS NOT NULL AND v_serie IS DISTINCT FROM v_imp.numero_serie THEN
    RAISE EXCEPTION 'serie_divergente';
  END IF;

  IF v_troca.mac_informado IS NOT DISTINCT FROM v_mac
     AND v_troca.numero_serie_informado IS NOT DISTINCT FROM v_serie
     AND v_troca.hi_ok IS NOT DISTINCT FROM p_hi_ok
     AND v_troca.hs_ok IS NOT DISTINCT FROM p_hs_ok THEN
    RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
  END IF;

  UPDATE public.zpa_trocas
  SET mac_informado = v_mac,
      numero_serie_informado = v_serie,
      hi_ok = COALESCE(p_hi_ok, false),
      hs_ok = COALESCE(p_hs_ok, false),
      updated_at = now()
  WHERE id = v_troca.id
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_confirmar(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_troca_id uuid,
  p_tentativa_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
  v_sess public.zpa_sessoes%ROWTYPE;
  v_imp public.zpa_impressoras%ROWTYPE;
  v_est public.zpa_estacoes%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  v_troca := public.zpa_troca_exigir_agente(p_empresa_id, p_estacao_id, p_credencial_id, p_troca_id);
  IF p_tentativa_id IS NULL OR v_troca.tentativa_id IS DISTINCT FROM p_tentativa_id THEN
    RAISE EXCEPTION 'tentativa_atrasada';
  END IF;
  IF v_troca.estado = 'confirmada' THEN
    RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
  END IF;
  IF v_troca.estado <> 'em_conexao' THEN
    RAISE EXCEPTION 'troca_estado_invalido';
  END IF;

  SELECT * INTO v_est FROM public.zpa_estacoes
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_est.ativo IS NOT TRUE OR v_est.revogada_em IS NOT NULL THEN
    RAISE EXCEPTION 'estacao_nao_autorizada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND impressora_id = v_troca.impressora_nova_id
      AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'impressora_nao_autorizada';
  END IF;

  SELECT * INTO v_imp FROM public.zpa_impressoras
  WHERE id = v_troca.impressora_nova_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_imp.ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'impressora_inativa';
  END IF;
  IF v_imp.bloqueio_envio_em IS NOT NULL
     AND (v_imp.bloqueio_liberado_em IS NULL OR v_imp.bloqueio_liberado_em < v_imp.bloqueio_envio_em) THEN
    RAISE EXCEPTION 'impressora_bloqueada';
  END IF;
  IF v_troca.mac_informado IS NULL OR v_imp.mac_bluetooth IS DISTINCT FROM v_troca.mac_informado THEN
    RAISE EXCEPTION 'mac_divergente';
  END IF;
  IF v_troca.hi_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'hi_invalido';
  END IF;
  IF v_troca.hs_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'hs_invalido';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND impressora_id = v_troca.impressora_nova_id
      AND status = 'ativa'
      AND id <> v_troca.sessao_id
  ) THEN
    RAISE EXCEPTION 'impressora_ocupada';
  END IF;

  SELECT * INTO v_sess FROM public.zpa_sessoes
  WHERE id = v_troca.sessao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND OR v_sess.status <> 'ativa'
     OR v_sess.estacao_id <> v_troca.estacao_id
     OR v_sess.operador_usuario_id <> v_troca.operador_usuario_id
     OR v_sess.impressora_id <> v_troca.impressora_anterior_id THEN
    RAISE EXCEPTION 'sessao_nao_renovavel';
  END IF;

  UPDATE public.zpa_sessoes
  SET impressora_id = v_troca.impressora_nova_id,
      impressora_classe = v_imp.classe,
      updated_at = now()
  WHERE id = v_sess.id
    AND empresa_id = p_empresa_id
    AND status = 'ativa'
    AND identidade_fisica_ok IS FALSE;

  UPDATE public.zpa_trocas
  SET estado = 'confirmada',
      confirmada_em = now(),
      encerrada_em = now(),
      updated_at = now()
  WHERE id = v_troca.id
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_falhar(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_troca_id uuid,
  p_tentativa_id uuid,
  p_motivo text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  v_troca := public.zpa_troca_exigir_agente(p_empresa_id, p_estacao_id, p_credencial_id, p_troca_id);
  IF p_tentativa_id IS NULL OR v_troca.tentativa_id IS DISTINCT FROM p_tentativa_id THEN
    RAISE EXCEPTION 'tentativa_atrasada';
  END IF;
  IF v_troca.estado = 'falha' THEN
    RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
  END IF;
  IF v_troca.estado <> 'em_conexao' THEN
    RAISE EXCEPTION 'troca_estado_invalido';
  END IF;
  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'motivo_invalido';
  END IF;

  UPDATE public.zpa_trocas
  SET estado = 'falha',
      motivo = v_motivo,
      updated_at = now()
  WHERE id = v_troca.id
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_recuperar_anterior(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_troca_id uuid,
  p_tentativa_id uuid,
  p_mac text,
  p_hi_ok boolean,
  p_hs_ok boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
  v_imp public.zpa_impressoras%ROWTYPE;
  v_mac text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  v_troca := public.zpa_troca_exigir_agente(p_empresa_id, p_estacao_id, p_credencial_id, p_troca_id);
  IF p_tentativa_id IS NULL OR v_troca.tentativa_id IS DISTINCT FROM p_tentativa_id THEN
    RAISE EXCEPTION 'tentativa_atrasada';
  END IF;
  IF v_troca.estado = 'recuperada' THEN
    RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
  END IF;
  IF v_troca.estado <> 'falha' THEN
    RAISE EXCEPTION 'troca_estado_invalido';
  END IF;
  IF p_hi_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'hi_invalido';
  END IF;
  IF p_hs_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'hs_invalido';
  END IF;

  v_mac := public.zpa_mac_bluetooth(p_mac);
  SELECT * INTO v_imp FROM public.zpa_impressoras
  WHERE id = v_troca.impressora_anterior_id AND empresa_id = p_empresa_id;
  IF NOT FOUND OR v_mac IS NULL OR v_imp.mac_bluetooth IS DISTINCT FROM v_mac THEN
    RAISE EXCEPTION 'mac_divergente';
  END IF;

  UPDATE public.zpa_trocas
  SET estado = 'recuperada',
      encerrada_em = now(),
      updated_at = now()
  WHERE id = v_troca.id
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_troca_cancelar(
  p_empresa_id uuid,
  p_troca_id uuid,
  p_operador_usuario_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_troca public.zpa_trocas%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;

  SELECT * INTO v_troca FROM public.zpa_trocas
  WHERE id = p_troca_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'troca_inexistente';
  END IF;

  IF p_credencial_id IS NOT NULL THEN
    IF p_estacao_id IS NULL OR v_troca.estacao_id <> p_estacao_id THEN
      RAISE EXCEPTION 'troca_inexistente';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.zpa_credenciais
      WHERE id = p_credencial_id AND empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa IS TRUE
    ) THEN
      RAISE EXCEPTION 'credencial_inativa';
    END IF;
  ELSE
    IF p_operador_usuario_id IS NULL OR v_troca.operador_usuario_id <> p_operador_usuario_id THEN
      RAISE EXCEPTION 'operador_invalido';
    END IF;
  END IF;

  IF v_troca.estado = 'cancelada' THEN
    RETURN public.zpa_troca_json(v_troca) || jsonb_build_object('idempotente', true);
  END IF;
  IF v_troca.estado <> 'solicitada' OR v_troca.agente_iniciou IS TRUE THEN
    RAISE EXCEPTION 'cancelamento_inseguro';
  END IF;

  UPDATE public.zpa_trocas
  SET estado = 'cancelada',
      encerrada_em = now(),
      updated_at = now()
  WHERE id = v_troca.id
  RETURNING * INTO v_troca;

  RETURN public.zpa_troca_json(v_troca);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_listar_trocas_abertas(p_empresa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', t.id,
      'estado', t.estado,
      'motivo', t.motivo,
      'solicitada_em', t.solicitada_em,
      'iniciada_em', t.iniciada_em,
      'segundos_em_aberto', floor(extract(epoch FROM (now() - COALESCE(t.iniciada_em, t.solicitada_em))))::integer,
      'estacao_id', t.estacao_id,
      'estacao_codigo', e.codigo,
      'estacao_nome', e.nome,
      'operador_usuario_id', t.operador_usuario_id,
      'operador_nome', u.nome_completo,
      'impressora_anterior_id', t.impressora_anterior_id,
      'impressora_anterior_codigo', ia.codigo,
      'impressora_nova_id', t.impressora_nova_id,
      'impressora_nova_codigo', inova.codigo,
      'trabalhos_bloqueados', true
    ) ORDER BY COALESCE(t.iniciada_em, t.solicitada_em))
    FROM public.zpa_trocas t
    JOIN public.zpa_estacoes e ON e.empresa_id = t.empresa_id AND e.id = t.estacao_id
    JOIN public.usuarios u ON u.empresa_id = t.empresa_id AND u.id = t.operador_usuario_id
    JOIN public.zpa_impressoras ia ON ia.empresa_id = t.empresa_id AND ia.id = t.impressora_anterior_id
    JOIN public.zpa_impressoras inova ON inova.empresa_id = t.empresa_id AND inova.id = t.impressora_nova_id
    WHERE t.empresa_id = p_empresa_id
      AND public.zpa_troca_aberta(t.estado)
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_troca_aberta(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_json(public.zpa_trocas) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_consolidar_sessoes_expiradas(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_abrir_sessao(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_renovar_sessao(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_encerrar_sessao(uuid, uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_solicitar_troca(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_exigir_agente(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_iniciar_conexao(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_registrar_identidade(uuid, uuid, uuid, uuid, uuid, text, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_confirmar(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_falhar(uuid, uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_recuperar_anterior(uuid, uuid, uuid, uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_troca_cancelar(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_listar_trocas_abertas(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.zpa_consolidar_sessoes_expiradas(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_abrir_sessao(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_renovar_sessao(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_encerrar_sessao(uuid, uuid, uuid, boolean, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_solicitar_troca(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_troca_iniciar_conexao(uuid, uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_troca_registrar_identidade(uuid, uuid, uuid, uuid, uuid, text, text, boolean, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_troca_confirmar(uuid, uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_troca_falhar(uuid, uuid, uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_troca_recuperar_anterior(uuid, uuid, uuid, uuid, uuid, text, boolean, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_troca_cancelar(uuid, uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_listar_trocas_abertas(uuid) TO service_role;

REVOKE ALL ON public.zpa_trocas FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zpa_trocas TO service_role;

ALTER TABLE public.zpa_trocas ENABLE ROW LEVEL SECURITY;
