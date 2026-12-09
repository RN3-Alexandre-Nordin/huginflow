-- Autenticação do Zebra Print Agent (B03-B). Sem impressoras, sessões ou trabalhos.

CREATE TABLE public.zpa_estacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  codigo text NOT NULL,
  nome text NOT NULL,
  plataforma text NOT NULL CHECK (plataforma IN ('windows', 'android')),
  local_estoque_id uuid NULL,
  ativo boolean NOT NULL DEFAULT true,
  revogada_em timestamptz NULL,
  ultimo_heartbeat_em timestamptz NULL,
  agente_versao text NULL,
  sistema_operacional text NULL,
  criada_por uuid NULL REFERENCES public.usuarios (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, codigo),
  UNIQUE (empresa_id, id)
);

CREATE TABLE public.zpa_codigos_ativacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  estacao_id uuid NOT NULL,
  codigo_hash text NOT NULL,
  expira_em timestamptz NOT NULL,
  usado_em timestamptz NULL,
  usado_por_credencial_id uuid NULL,
  revogado_em timestamptz NULL,
  emitido_por uuid NULL REFERENCES public.usuarios (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (codigo_hash),
  FOREIGN KEY (empresa_id, estacao_id) REFERENCES public.zpa_estacoes (empresa_id, id)
);

CREATE UNIQUE INDEX zpa_codigos_um_aberto
  ON public.zpa_codigos_ativacao (estacao_id)
  WHERE usado_em IS NULL AND revogado_em IS NULL;

CREATE TABLE public.zpa_credenciais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  estacao_id uuid NOT NULL,
  secret_hash text NOT NULL,
  ativa boolean NOT NULL DEFAULT true,
  emitida_em timestamptz NOT NULL DEFAULT now(),
  revogada_em timestamptz NULL,
  substitui_credencial_id uuid NULL,
  ultimo_uso_em timestamptz NULL,
  UNIQUE (empresa_id, id),
  FOREIGN KEY (empresa_id, estacao_id) REFERENCES public.zpa_estacoes (empresa_id, id),
  FOREIGN KEY (empresa_id, substitui_credencial_id) REFERENCES public.zpa_credenciais (empresa_id, id)
);

CREATE UNIQUE INDEX zpa_credenciais_uma_ativa
  ON public.zpa_credenciais (estacao_id)
  WHERE ativa = true;

CREATE TABLE public.zpa_ativacao_limites (
  chave text PRIMARY KEY,
  janela_inicio timestamptz NOT NULL,
  tentativas integer NOT NULL
);

ALTER TABLE public.zpa_codigos_ativacao
  ADD CONSTRAINT zpa_codigos_credencial_fk
  FOREIGN KEY (empresa_id, usado_por_credencial_id)
  REFERENCES public.zpa_credenciais (empresa_id, id);

CREATE OR REPLACE FUNCTION public.zpa_estacao_local_mesma_empresa()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.local_estoque_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.cad_locais_estoque
    WHERE id = NEW.local_estoque_id AND empresa_id = NEW.empresa_id
  ) THEN
    RAISE EXCEPTION 'local_estoque_outra_empresa';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER zpa_estacoes_local_empresa
  BEFORE INSERT OR UPDATE OF local_estoque_id, empresa_id ON public.zpa_estacoes
  FOR EACH ROW EXECUTE FUNCTION public.zpa_estacao_local_mesma_empresa();

CREATE OR REPLACE FUNCTION public.zpa_criar_estacao(
  p_empresa_id uuid,
  p_nome text,
  p_plataforma text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq integer;
  v_id uuid;
  v_codigo text;
BEGIN
  IF p_plataforma NOT IN ('windows', 'android') THEN
    RAISE EXCEPTION 'plataforma_invalida';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo = true) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-estacao:' || p_empresa_id::text, 0));
  SELECT COALESCE(MAX(SUBSTRING(codigo FROM 5)::integer), 0) + 1
    INTO v_seq
  FROM public.zpa_estacoes
  WHERE empresa_id = p_empresa_id AND codigo ~ '^EST-[0-9]+$';
  v_codigo := 'EST-' || lpad(v_seq::text, 4, '0');
  INSERT INTO public.zpa_estacoes (empresa_id, codigo, nome, plataforma)
  VALUES (p_empresa_id, v_codigo, p_nome, p_plataforma)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'codigo', v_codigo, 'empresa_id', p_empresa_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_emitir_codigo_ativacao(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_codigo_hash text,
  p_expira_em timestamptz,
  p_revogar_credencial boolean
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM 1 FROM public.zpa_estacoes
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'estacao_inexistente';
  END IF;
  IF p_revogar_credencial THEN
    UPDATE public.zpa_credenciais
    SET ativa = false, revogada_em = now()
    WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa = true;
  END IF;
  UPDATE public.zpa_codigos_ativacao
  SET revogado_em = now()
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND usado_em IS NULL
    AND revogado_em IS NULL;
  INSERT INTO public.zpa_codigos_ativacao (empresa_id, estacao_id, codigo_hash, expira_em)
  VALUES (p_empresa_id, p_estacao_id, p_codigo_hash, p_expira_em)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_ativar(
  p_codigo_hash text,
  p_plataforma text,
  p_agente_versao text,
  p_credencial_id uuid,
  p_secret_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code public.zpa_codigos_ativacao%ROWTYPE;
  v_est public.zpa_estacoes%ROWTYPE;
  v_prev uuid;
BEGIN
  SELECT * INTO v_code
  FROM public.zpa_codigos_ativacao
  WHERE codigo_hash = p_codigo_hash
  FOR UPDATE;
  IF NOT FOUND
     OR v_code.usado_em IS NOT NULL
     OR v_code.revogado_em IS NOT NULL
     OR v_code.expira_em <= now() THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT * INTO v_est
  FROM public.zpa_estacoes
  WHERE id = v_code.estacao_id AND empresa_id = v_code.empresa_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_est.ativo IS DISTINCT FROM true
     OR v_est.revogada_em IS NOT NULL
     OR v_est.plataforma <> p_plataforma
     OR NOT EXISTS (
       SELECT 1 FROM public.empresas e WHERE e.id = v_est.empresa_id AND e.ativo = true
     ) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT id INTO v_prev
  FROM public.zpa_credenciais
  WHERE empresa_id = v_est.empresa_id AND estacao_id = v_est.id AND ativa = true
  FOR UPDATE;

  IF v_prev IS NOT NULL THEN
    UPDATE public.zpa_credenciais
    SET ativa = false, revogada_em = now()
    WHERE id = v_prev AND empresa_id = v_est.empresa_id;
  END IF;

  INSERT INTO public.zpa_credenciais (
    id, empresa_id, estacao_id, secret_hash, ativa, substitui_credencial_id
  ) VALUES (
    p_credencial_id, v_est.empresa_id, v_est.id, p_secret_hash, true, v_prev
  );

  UPDATE public.zpa_codigos_ativacao
  SET usado_em = now(), usado_por_credencial_id = p_credencial_id
  WHERE id = v_code.id
    AND empresa_id = v_code.empresa_id
    AND usado_em IS NULL
    AND revogado_em IS NULL
    AND expira_em > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'zpa_ativar_concorrencia';
  END IF;

  UPDATE public.zpa_estacoes
  SET agente_versao = p_agente_versao, updated_at = now()
  WHERE id = v_est.id AND empresa_id = v_est.empresa_id;

  RETURN jsonb_build_object('ok', true, 'empresa_id', v_est.empresa_id, 'estacao_id', v_est.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_revogar_credencial(
  p_empresa_id uuid,
  p_credencial_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.zpa_credenciais
  SET ativa = false, revogada_em = COALESCE(revogada_em, now())
  WHERE id = p_credencial_id AND empresa_id = p_empresa_id AND ativa = true;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_revogar_estacao(
  p_empresa_id uuid,
  p_estacao_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.zpa_estacoes
  SET ativo = false, revogada_em = COALESCE(revogada_em, now()), updated_at = now()
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.zpa_credenciais
  SET ativa = false, revogada_em = COALESCE(revogada_em, now())
  WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa = true;
  UPDATE public.zpa_codigos_ativacao
  SET revogado_em = COALESCE(revogado_em, now())
  WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND usado_em IS NULL AND revogado_em IS NULL;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_reativar_estacao(
  p_empresa_id uuid,
  p_estacao_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.zpa_credenciais
  SET ativa = false, revogada_em = COALESCE(revogada_em, now())
  WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa = true;
  UPDATE public.zpa_estacoes
  SET ativo = true, revogada_em = NULL, updated_at = now()
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id AND revogada_em IS NOT NULL;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_registrar_tentativa_ativacao(p_chave text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_inicio timestamptz;
  v_tentativas integer;
  v_retry integer;
BEGIN
  IF p_chave IS NULL OR length(p_chave) < 8 OR length(p_chave) > 128 THEN
    RETURN jsonb_build_object('allowed', false, 'retry_after_seconds', 900);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-rl:' || p_chave, 0));
  DELETE FROM public.zpa_ativacao_limites WHERE janela_inicio < v_now - interval '1 day';
  SELECT janela_inicio, tentativas INTO v_inicio, v_tentativas
  FROM public.zpa_ativacao_limites WHERE chave = p_chave FOR UPDATE;
  IF NOT FOUND OR v_inicio <= v_now - interval '15 minutes' THEN
    INSERT INTO public.zpa_ativacao_limites (chave, janela_inicio, tentativas)
    VALUES (p_chave, v_now, 1)
    ON CONFLICT (chave) DO UPDATE SET janela_inicio = EXCLUDED.janela_inicio, tentativas = 1;
    RETURN jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
  END IF;
  IF v_tentativas >= 10 THEN
    v_retry := CEIL(EXTRACT(EPOCH FROM (v_inicio + interval '15 minutes' - v_now)))::integer;
    RETURN jsonb_build_object('allowed', false, 'retry_after_seconds', GREATEST(v_retry, 1));
  END IF;
  UPDATE public.zpa_ativacao_limites SET tentativas = tentativas + 1 WHERE chave = p_chave;
  RETURN jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
END;
$$;

REVOKE ALL ON public.zpa_estacoes, public.zpa_codigos_ativacao, public.zpa_credenciais, public.zpa_ativacao_limites FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zpa_estacoes, public.zpa_codigos_ativacao, public.zpa_credenciais, public.zpa_ativacao_limites TO service_role;

ALTER TABLE public.zpa_estacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zpa_codigos_ativacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zpa_credenciais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zpa_ativacao_limites ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON FUNCTION public.zpa_estacao_local_mesma_empresa() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_criar_estacao(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_emitir_codigo_ativacao(uuid, uuid, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_ativar(text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_revogar_credencial(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_revogar_estacao(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_reativar_estacao(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_registrar_tentativa_ativacao(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.zpa_criar_estacao(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_emitir_codigo_ativacao(uuid, uuid, text, timestamptz, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_ativar(text, text, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_revogar_credencial(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_revogar_estacao(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_reativar_estacao(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_registrar_tentativa_ativacao(text) TO service_role;
