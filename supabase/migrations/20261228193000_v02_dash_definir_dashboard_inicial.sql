-- V02: define o dashboard inicial de um usuário já associado.
-- Não insere nem exclui associações. Preserva RLS, admin da empresa e isolamento por tenant.

CREATE OR REPLACE FUNCTION public.dash_definir_dashboard_inicial(
  p_dashboard_id uuid,
  p_usuario_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_empresa uuid;
  v_atualizados integer;
  v_iniciais integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão autenticada obrigatória.';
  END IF;

  IF NOT public.dash_eh_admin_empresa_ativa() THEN
    RAISE EXCEPTION 'Associação disponível apenas ao administrador da empresa.';
  END IF;

  v_empresa := public.current_empresa_id();
  IF v_empresa IS NULL THEN
    RAISE EXCEPTION 'Empresa da sessão não encontrada.';
  END IF;

  IF p_dashboard_id IS NULL THEN
    RAISE EXCEPTION 'Dashboard não encontrado nesta empresa.';
  END IF;

  IF p_usuario_id IS NULL THEN
    RAISE EXCEPTION 'Informe o usuário.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.usuarios u
    WHERE u.id = p_usuario_id
      AND u.empresa_id = v_empresa
      AND COALESCE(u.ativo, true) = true
  ) THEN
    RAISE EXCEPTION 'Usuário ativo não encontrado nesta empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.dash_configuracoes c
    WHERE c.id = p_dashboard_id
      AND c.empresa_id = v_empresa
  ) THEN
    RAISE EXCEPTION 'Dashboard não encontrado nesta empresa.';
  END IF;

  PERFORM 1
  FROM public.dash_usuario_configuracoes a
  WHERE a.empresa_id = v_empresa
    AND a.usuario_id = p_usuario_id
  FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1
    FROM public.dash_usuario_configuracoes a
    WHERE a.empresa_id = v_empresa
      AND a.usuario_id = p_usuario_id
      AND a.dashboard_id = p_dashboard_id
  ) THEN
    RAISE EXCEPTION 'O dashboard inicial deve estar associado ao usuário.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.dash_configuracoes c
    WHERE c.id = p_dashboard_id
      AND c.empresa_id = v_empresa
      AND c.ativo = true
      AND jsonb_typeof(c.componentes) = 'array'
      AND jsonb_array_length(c.componentes) > 0
  ) THEN
    RAISE EXCEPTION 'O dashboard inicial precisa estar ativo e possuir componentes.';
  END IF;

  UPDATE public.dash_usuario_configuracoes
  SET inicial = false
  WHERE empresa_id = v_empresa
    AND usuario_id = p_usuario_id
    AND inicial = true
    AND dashboard_id <> p_dashboard_id;

  UPDATE public.dash_usuario_configuracoes
  SET inicial = true
  WHERE empresa_id = v_empresa
    AND usuario_id = p_usuario_id
    AND dashboard_id = p_dashboard_id;

  GET DIAGNOSTICS v_atualizados = ROW_COUNT;
  IF v_atualizados <> 1 THEN
    RAISE EXCEPTION 'Não foi possível definir o dashboard inicial.';
  END IF;

  SELECT count(*)::integer
  INTO v_iniciais
  FROM public.dash_usuario_configuracoes a
  WHERE a.empresa_id = v_empresa
    AND a.usuario_id = p_usuario_id
    AND a.inicial = true;

  IF v_iniciais <> 1 THEN
    RAISE EXCEPTION 'Não foi possível garantir a unicidade do dashboard inicial.';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'dashboard_id', p_dashboard_id,
    'usuario_id', p_usuario_id
  );
END;
$$;

COMMENT ON FUNCTION public.dash_definir_dashboard_inicial(uuid, uuid) IS
  'Define atomicamente o dashboard inicial de um usuário, preservando as demais associações.';

REVOKE ALL ON FUNCTION public.dash_definir_dashboard_inicial(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_definir_dashboard_inicial(uuid, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.dash_definir_dashboard_inicial(uuid, uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.dash_definir_dashboard_inicial(uuid, uuid) TO authenticated;
