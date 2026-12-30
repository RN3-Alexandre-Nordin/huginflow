-- V02: associação pontual de um dashboard a um usuário.
-- Não substitui as demais associações do usuário.
-- Reutiliza RLS, admin da empresa e isolamento por tenant da P07.

CREATE OR REPLACE FUNCTION public.dash_operar_associacao_dashboard(
  p_dashboard_id uuid,
  p_usuario_id uuid,
  p_acao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_empresa uuid;
  v_acao text;
  v_ja_associado boolean;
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

  v_acao := lower(btrim(COALESCE(p_acao, '')));
  IF v_acao NOT IN ('associar', 'desassociar', 'definir_inicial') THEN
    RAISE EXCEPTION 'Ação de associação inválida.';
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

  SELECT EXISTS (
    SELECT 1
    FROM public.dash_usuario_configuracoes a
    WHERE a.empresa_id = v_empresa
      AND a.usuario_id = p_usuario_id
      AND a.dashboard_id = p_dashboard_id
  )
  INTO v_ja_associado;

  IF v_acao = 'associar' THEN
    IF NOT v_ja_associado THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.dash_configuracoes c
        WHERE c.id = p_dashboard_id
          AND c.empresa_id = v_empresa
          AND c.ativo = true
          AND jsonb_typeof(c.componentes) = 'array'
          AND jsonb_array_length(c.componentes) > 0
      ) THEN
        RAISE EXCEPTION 'Não é permitido associar dashboard inativo ou sem componentes.';
      END IF;

      INSERT INTO public.dash_usuario_configuracoes (
        empresa_id,
        usuario_id,
        dashboard_id,
        inicial
      )
      VALUES (v_empresa, p_usuario_id, p_dashboard_id, false)
      ON CONFLICT ON CONSTRAINT dash_usuario_configuracoes_unico DO NOTHING;
    END IF;
  ELSIF v_acao = 'desassociar' THEN
    IF NOT v_ja_associado THEN
      RAISE EXCEPTION 'Usuário não está associado a este dashboard.';
    END IF;

    DELETE FROM public.dash_usuario_configuracoes a
    WHERE a.empresa_id = v_empresa
      AND a.usuario_id = p_usuario_id
      AND a.dashboard_id = p_dashboard_id;
  ELSE
    IF NOT v_ja_associado THEN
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
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'dashboard_id', p_dashboard_id,
    'usuario_id', p_usuario_id,
    'acao', v_acao
  );
END;
$$;

COMMENT ON FUNCTION public.dash_operar_associacao_dashboard(uuid, uuid, text) IS
  'Associa, desassocia ou define como inicial um único dashboard, preservando as demais associações do usuário.';

REVOKE ALL ON FUNCTION public.dash_operar_associacao_dashboard(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_operar_associacao_dashboard(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.dash_operar_associacao_dashboard(uuid, uuid, text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.dash_operar_associacao_dashboard(uuid, uuid, text) TO authenticated;
