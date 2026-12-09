-- Sessões operacionais do Zebra Print Agent (B04.4-A).
-- Sem interface, heartbeat, fila, trabalhos ou comunicação física.
-- B05 (obrigatório): não liberar impressora com execução física pendente ou
-- indeterminada sem resolução segura; expiração de sessão não pode duplicar
-- impressão; não transferir trabalhos pendentes a outro operador.
-- A consolidação abaixo só altera zpa_sessoes. Não existe zpa_trabalhos nesta etapa.

ALTER TABLE public.usuarios
  ADD CONSTRAINT usuarios_empresa_id_id UNIQUE (empresa_id, id);

CREATE TABLE public.zpa_sessoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  estacao_id uuid NOT NULL,
  impressora_id uuid NOT NULL,
  impressora_classe text NOT NULL CHECK (impressora_classe IN ('portatil', 'mesa')),
  operador_usuario_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'encerrada', 'expirada', 'revogada')),
  reserva_ate timestamptz NOT NULL,
  iniciada_em timestamptz NOT NULL DEFAULT now(),
  renovada_em timestamptz NOT NULL DEFAULT now(),
  encerrada_em timestamptz NULL,
  encerrada_motivo text NULL CHECK (
    encerrada_motivo IS NULL
    OR encerrada_motivo IN ('turno', 'operador', 'expiracao', 'revogacao', 'suporte')
  ),
  identidade_fisica_ok boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, estacao_id) REFERENCES public.zpa_estacoes (empresa_id, id),
  FOREIGN KEY (empresa_id, impressora_id) REFERENCES public.zpa_impressoras (empresa_id, id),
  FOREIGN KEY (empresa_id, operador_usuario_id) REFERENCES public.usuarios (empresa_id, id)
);

CREATE UNIQUE INDEX zpa_sessoes_portatil_ativa
  ON public.zpa_sessoes (impressora_id)
  WHERE status = 'ativa' AND impressora_classe = 'portatil';

CREATE UNIQUE INDEX zpa_sessoes_operador_ativa
  ON public.zpa_sessoes (empresa_id, operador_usuario_id)
  WHERE status = 'ativa';

CREATE INDEX zpa_sessoes_empresa_reserva
  ON public.zpa_sessoes (empresa_id, reserva_ate)
  WHERE status = 'ativa';

-- B05 substitui esta trava quando o agente puder confirmar o equipamento.
CREATE OR REPLACE FUNCTION public.zpa_sessao_identidade_inicial()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.identidade_fisica_ok IS TRUE THEN
    RAISE EXCEPTION 'identidade_fisica_nao_verificada';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER zpa_sessoes_identidade_inicial
  BEFORE INSERT OR UPDATE OF identidade_fisica_ok ON public.zpa_sessoes
  FOR EACH ROW EXECUTE FUNCTION public.zpa_sessao_identidade_inicial();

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
  UPDATE public.zpa_sessoes
  SET status = 'expirada',
      encerrada_em = now(),
      encerrada_motivo = 'expiracao',
      updated_at = now()
  WHERE empresa_id = p_empresa_id
    AND status = 'ativa'
    AND reserva_ate <= now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_sessao_json(p public.zpa_sessoes)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'id', p.id,
    'empresa_id', p.empresa_id,
    'estacao_id', p.estacao_id,
    'impressora_id', p.impressora_id,
    'impressora_classe', p.impressora_classe,
    'operador_usuario_id', p.operador_usuario_id,
    'status', p.status,
    'reserva_ate', p.reserva_ate,
    'iniciada_em', p.iniciada_em,
    'renovada_em', p.renovada_em,
    'encerrada_em', p.encerrada_em,
    'encerrada_motivo', p.encerrada_motivo,
    'identidade_fisica_ok', p.identidade_fisica_ok,
    'apta_impressao_fisica', false
  );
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

  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND operador_usuario_id = p_operador_usuario_id
      AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'sessao_operador_conflito';
  END IF;

  IF v_imp.classe = 'portatil' AND EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = p_empresa_id
      AND impressora_id = p_impressora_id
      AND impressora_classe = 'portatil'
      AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'impressora_ocupada';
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
      IF SQLERRM ILIKE '%zpa_sessoes_portatil_ativa%' THEN
        RAISE EXCEPTION 'impressora_ocupada';
      ELSIF SQLERRM ILIKE '%zpa_sessoes_operador_ativa%' THEN
        RAISE EXCEPTION 'sessao_operador_conflito';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN public.zpa_sessao_json(v_sess);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_sessao_atual(
  p_empresa_id uuid,
  p_operador_usuario_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_operador_usuario_id AND empresa_id = p_empresa_id
  ) THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;
  PERFORM public.zpa_consolidar_sessoes_expiradas(p_empresa_id);
  SELECT * INTO v_sess FROM public.zpa_sessoes
  WHERE empresa_id = p_empresa_id
    AND operador_usuario_id = p_operador_usuario_id
    AND status = 'ativa';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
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

  UPDATE public.zpa_sessoes
  SET reserva_ate = now() + interval '120 seconds',
      renovada_em = now(),
      updated_at = now()
  WHERE id = v_sess.id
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

-- Corrida: o UPDATE da impressora segura a linha antes do gatilho;
-- a abertura segura a mesma linha antes do INSERT.
CREATE OR REPLACE FUNCTION public.zpa_impressora_identidade_com_sessao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.mac_bluetooth IS NOT DISTINCT FROM OLD.mac_bluetooth
     AND NEW.classe IS NOT DISTINCT FROM OLD.classe
     AND NEW.conexao IS NOT DISTINCT FROM OLD.conexao THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.zpa_sessoes
    WHERE empresa_id = OLD.empresa_id
      AND impressora_id = OLD.id
      AND status = 'ativa'
  ) THEN
    RAISE EXCEPTION 'identidade_sessao_aberta';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER zpa_impressoras_identidade_sessao
  BEFORE UPDATE OF mac_bluetooth, classe, conexao ON public.zpa_impressoras
  FOR EACH ROW EXECUTE FUNCTION public.zpa_impressora_identidade_com_sessao();

REVOKE ALL ON FUNCTION public.zpa_sessao_identidade_inicial() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_consolidar_sessoes_expiradas(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_sessao_json(public.zpa_sessoes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_abrir_sessao(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_sessao_atual(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_renovar_sessao(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_encerrar_sessao(uuid, uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_impressora_identidade_com_sessao() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.zpa_consolidar_sessoes_expiradas(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_abrir_sessao(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_sessao_atual(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_renovar_sessao(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_encerrar_sessao(uuid, uuid, uuid, boolean, text) TO service_role;

REVOKE ALL ON public.zpa_sessoes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zpa_sessoes TO service_role;

ALTER TABLE public.zpa_sessoes ENABLE ROW LEVEL SECURITY;
