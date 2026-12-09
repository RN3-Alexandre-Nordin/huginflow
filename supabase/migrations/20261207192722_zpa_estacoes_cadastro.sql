-- Cadastro administrativo de estações (B04.1-B).
-- Não altera zpa_criar_estacao nem as funções de ativação e autenticação.

CREATE OR REPLACE FUNCTION public.zpa_cadastrar_estacao(
  p_empresa_id uuid,
  p_nome text,
  p_plataforma text,
  p_local_estoque_id uuid DEFAULT NULL,
  p_ativo boolean DEFAULT true,
  p_criada_por uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq integer;
  v_id uuid;
  v_codigo text;
  v_nome text := btrim(p_nome);
BEGIN
  IF v_nome IS NULL OR v_nome = '' THEN
    RAISE EXCEPTION 'nome_obrigatorio';
  END IF;
  IF p_plataforma NOT IN ('windows', 'android') THEN
    RAISE EXCEPTION 'plataforma_invalida';
  END IF;
  IF p_ativo IS NULL THEN
    RAISE EXCEPTION 'situacao_obrigatoria';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo = true) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF p_criada_por IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_criada_por AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'usuario_invalido';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-estacao:' || p_empresa_id::text, 0));
  SELECT COALESCE(MAX(SUBSTRING(codigo FROM 5)::integer), 0) + 1
    INTO v_seq
  FROM public.zpa_estacoes
  WHERE empresa_id = p_empresa_id AND codigo ~ '^EST-[0-9]+$';
  v_codigo := 'EST-' || lpad(v_seq::text, 4, '0');

  INSERT INTO public.zpa_estacoes (
    empresa_id, codigo, nome, plataforma, local_estoque_id, ativo, criada_por
  ) VALUES (
    p_empresa_id, v_codigo, v_nome, p_plataforma, p_local_estoque_id, p_ativo, p_criada_por
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'codigo', v_codigo,
    'empresa_id', p_empresa_id,
    'nome', v_nome,
    'plataforma', p_plataforma,
    'local_estoque_id', p_local_estoque_id,
    'ativo', p_ativo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_atualizar_cadastro_estacao(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_nome text,
  p_plataforma text,
  p_local_estoque_id uuid,
  p_ativo boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_est public.zpa_estacoes%ROWTYPE;
  v_nome text := btrim(p_nome);
BEGIN
  IF v_nome IS NULL OR v_nome = '' THEN
    RAISE EXCEPTION 'nome_obrigatorio';
  END IF;
  IF p_plataforma NOT IN ('windows', 'android') THEN
    RAISE EXCEPTION 'plataforma_invalida';
  END IF;
  IF p_ativo IS NULL THEN
    RAISE EXCEPTION 'situacao_obrigatoria';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo = true) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;

  SELECT * INTO v_est
  FROM public.zpa_estacoes
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'estacao_inexistente';
  END IF;

  IF p_plataforma IS DISTINCT FROM v_est.plataforma AND EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa = true
  ) THEN
    RAISE EXCEPTION 'plataforma_com_credencial_ativa';
  END IF;

  UPDATE public.zpa_estacoes
  SET nome = v_nome,
      plataforma = p_plataforma,
      local_estoque_id = p_local_estoque_id,
      ativo = p_ativo,
      updated_at = now()
  WHERE id = p_estacao_id AND empresa_id = p_empresa_id
  RETURNING * INTO v_est;

  RETURN jsonb_build_object(
    'id', v_est.id,
    'codigo', v_est.codigo,
    'empresa_id', v_est.empresa_id,
    'nome', v_est.nome,
    'plataforma', v_est.plataforma,
    'local_estoque_id', v_est.local_estoque_id,
    'ativo', v_est.ativo,
    'revogada_em', v_est.revogada_em
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_cadastrar_estacao(uuid, text, text, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_atualizar_cadastro_estacao(uuid, uuid, text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_cadastrar_estacao(uuid, text, text, uuid, boolean, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_atualizar_cadastro_estacao(uuid, uuid, text, text, uuid, boolean) TO service_role;
