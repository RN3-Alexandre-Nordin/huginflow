-- B05.4-B: autorização administrativa N:N estação–impressora.
-- Revogação conserva a linha. A sessão grava a impressora escolhida.
-- A troca física não entra aqui (B05.4-C): uma transação não confirma conexão física.
-- Não existe zpa_eventos; o histórico do par fica nesta tabela.

CREATE TABLE public.zpa_estacao_impressoras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  estacao_id uuid NOT NULL,
  impressora_id uuid NOT NULL,
  ativa boolean NOT NULL DEFAULT true,
  autorizada_em timestamptz NOT NULL DEFAULT now(),
  autorizada_por uuid NOT NULL,
  revogada_em timestamptz NULL,
  revogada_por uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, id),
  UNIQUE (empresa_id, estacao_id, impressora_id),
  FOREIGN KEY (empresa_id, estacao_id) REFERENCES public.zpa_estacoes (empresa_id, id),
  FOREIGN KEY (empresa_id, impressora_id) REFERENCES public.zpa_impressoras (empresa_id, id),
  FOREIGN KEY (empresa_id, autorizada_por) REFERENCES public.usuarios (empresa_id, id),
  FOREIGN KEY (empresa_id, revogada_por) REFERENCES public.usuarios (empresa_id, id),
  CONSTRAINT zpa_estacao_impressoras_revogacao CHECK (
    (ativa IS TRUE AND revogada_em IS NULL AND revogada_por IS NULL)
    OR (ativa IS FALSE AND revogada_em IS NOT NULL AND revogada_por IS NOT NULL)
  )
);

CREATE INDEX zpa_estacao_impressoras_estacao_ativa
  ON public.zpa_estacao_impressoras (empresa_id, estacao_id)
  WHERE ativa IS TRUE;

CREATE INDEX zpa_estacao_impressoras_impressora_ativa
  ON public.zpa_estacao_impressoras (empresa_id, impressora_id)
  WHERE ativa IS TRUE;

-- Uma sessão ativa por estação, por operador e por impressora (portátil ou mesa).
DROP INDEX IF EXISTS public.zpa_sessoes_portatil_ativa;

CREATE UNIQUE INDEX zpa_sessoes_estacao_ativa
  ON public.zpa_sessoes (empresa_id, estacao_id)
  WHERE status = 'ativa';

CREATE UNIQUE INDEX zpa_sessoes_impressora_ativa
  ON public.zpa_sessoes (empresa_id, impressora_id)
  WHERE status = 'ativa';

CREATE OR REPLACE FUNCTION public.zpa_autorizar_impressora_estacao(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_impressora_id uuid,
  p_autorizada_por uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.zpa_estacao_impressoras%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-autorizacao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF p_autorizada_por IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_autorizada_por AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'ator_invalido';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacoes
    WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  ) THEN
    RAISE EXCEPTION 'estacao_inexistente';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_impressoras
    WHERE id = p_impressora_id AND empresa_id = p_empresa_id
  ) THEN
    RAISE EXCEPTION 'impressora_inexistente';
  END IF;

  SELECT * INTO v_row
  FROM public.zpa_estacao_impressoras
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND impressora_id = p_impressora_id
  FOR UPDATE;

  IF FOUND AND v_row.ativa IS TRUE THEN
    RETURN jsonb_build_object(
      'id', v_row.id,
      'empresa_id', v_row.empresa_id,
      'estacao_id', v_row.estacao_id,
      'impressora_id', v_row.impressora_id,
      'ativa', v_row.ativa,
      'autorizada_em', v_row.autorizada_em,
      'autorizada_por', v_row.autorizada_por,
      'revogada_em', v_row.revogada_em,
      'revogada_por', v_row.revogada_por
    );
  END IF;

  IF FOUND THEN
    UPDATE public.zpa_estacao_impressoras
    SET ativa = true,
        autorizada_em = now(),
        autorizada_por = p_autorizada_por,
        revogada_em = NULL,
        revogada_por = NULL,
        updated_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  ELSE
    INSERT INTO public.zpa_estacao_impressoras (
      empresa_id, estacao_id, impressora_id, ativa, autorizada_por
    ) VALUES (
      p_empresa_id, p_estacao_id, p_impressora_id, true, p_autorizada_por
    )
    RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'empresa_id', v_row.empresa_id,
    'estacao_id', v_row.estacao_id,
    'impressora_id', v_row.impressora_id,
    'ativa', v_row.ativa,
    'autorizada_em', v_row.autorizada_em,
    'autorizada_por', v_row.autorizada_por,
    'revogada_em', v_row.revogada_em,
    'revogada_por', v_row.revogada_por
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_revogar_autorizacao_impressora(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_impressora_id uuid,
  p_revogada_por uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.zpa_estacao_impressoras%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-autorizacao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF p_revogada_por IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_revogada_por AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'ator_invalido';
  END IF;

  SELECT * INTO v_row
  FROM public.zpa_estacao_impressoras
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND impressora_id = p_impressora_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'autorizacao_inexistente';
  END IF;

  IF v_row.ativa IS TRUE THEN
    UPDATE public.zpa_estacao_impressoras
    SET ativa = false,
        revogada_em = now(),
        revogada_por = p_revogada_por,
        updated_at = now()
    WHERE id = v_row.id
    RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'empresa_id', v_row.empresa_id,
    'estacao_id', v_row.estacao_id,
    'impressora_id', v_row.impressora_id,
    'ativa', v_row.ativa,
    'autorizada_em', v_row.autorizada_em,
    'autorizada_por', v_row.autorizada_por,
    'revogada_em', v_row.revogada_em,
    'revogada_por', v_row.revogada_por
  );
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
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND operador_usuario_id = p_operador_usuario_id
      AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'sessao_operador_conflito';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND impressora_id = p_impressora_id
      AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'impressora_ocupada';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND status = 'ativa'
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

  IF v_sess.status = 'ativa' AND v_sess.reserva_ate <= now() THEN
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
  RETURNING * INTO v_sess;

  RETURN public.zpa_sessao_json(v_sess);
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_autorizar_impressora_estacao(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_revogar_autorizacao_impressora(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_abrir_sessao(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_renovar_sessao(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.zpa_autorizar_impressora_estacao(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_revogar_autorizacao_impressora(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_abrir_sessao(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_renovar_sessao(uuid, uuid, uuid) TO service_role;

REVOKE ALL ON public.zpa_estacao_impressoras FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zpa_estacao_impressoras TO service_role;

ALTER TABLE public.zpa_estacao_impressoras ENABLE ROW LEVEL SECURITY;
