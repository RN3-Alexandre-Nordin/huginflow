-- P07: associação de dashboards a usuários da empresa.
-- A associação não substitui RBAC, addons nem RLS das fontes.
-- Catálogo P05 permanece no código; elegibilidade de componentes é revalidada no servidor.

ALTER TABLE public.dash_configuracoes
  ADD CONSTRAINT dash_configuracoes_empresa_id_id UNIQUE (empresa_id, id);

CREATE TABLE IF NOT EXISTS public.dash_usuario_configuracoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  usuario_id uuid NOT NULL,
  dashboard_id uuid NOT NULL,
  inicial boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dash_usuario_configuracoes_unico UNIQUE (empresa_id, usuario_id, dashboard_id),
  CONSTRAINT dash_usuario_configuracoes_usuario_fk
    FOREIGN KEY (empresa_id, usuario_id) REFERENCES public.usuarios (empresa_id, id) ON DELETE CASCADE,
  CONSTRAINT dash_usuario_configuracoes_dashboard_fk
    FOREIGN KEY (empresa_id, dashboard_id) REFERENCES public.dash_configuracoes (empresa_id, id) ON DELETE CASCADE
);

COMMENT ON TABLE public.dash_usuario_configuracoes IS
  'Associação de dashboards a usuários da mesma empresa. Não concede permissão de componente.';

CREATE INDEX IF NOT EXISTS dash_usuario_configuracoes_empresa_usuario_idx
  ON public.dash_usuario_configuracoes (empresa_id, usuario_id);

CREATE INDEX IF NOT EXISTS dash_usuario_configuracoes_empresa_dashboard_idx
  ON public.dash_usuario_configuracoes (empresa_id, dashboard_id);

CREATE UNIQUE INDEX IF NOT EXISTS dash_usuario_configuracoes_um_inicial
  ON public.dash_usuario_configuracoes (empresa_id, usuario_id)
  WHERE inicial = true;

CREATE OR REPLACE FUNCTION public.dash_usuario_configuracoes_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    NEW.empresa_id := OLD.empresa_id;
    NEW.usuario_id := OLD.usuario_id;
    NEW.dashboard_id := OLD.dashboard_id;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS dash_usuario_configuracoes_touch_updated_at ON public.dash_usuario_configuracoes;
CREATE TRIGGER dash_usuario_configuracoes_touch_updated_at
  BEFORE UPDATE ON public.dash_usuario_configuracoes
  FOR EACH ROW
  EXECUTE FUNCTION public.dash_usuario_configuracoes_touch_updated_at();

CREATE OR REPLACE FUNCTION public.dash_usuario_sessao_ativa()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios u
    WHERE u.auth_user_id = auth.uid()
      AND COALESCE(u.ativo, true) = true
      AND u.empresa_id IS NOT NULL
  );
$$;

COMMENT ON FUNCTION public.dash_usuario_sessao_ativa() IS
  'Verdadeiro somente para usuário autenticado e ativo da empresa.';

REVOKE ALL ON FUNCTION public.dash_usuario_sessao_ativa() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_usuario_sessao_ativa() FROM anon;
GRANT EXECUTE ON FUNCTION public.dash_usuario_sessao_ativa() TO authenticated;

ALTER TABLE public.dash_usuario_configuracoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dash_usuario_configuracoes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dash_usuario_configuracoes_select_admin ON public.dash_usuario_configuracoes;
CREATE POLICY dash_usuario_configuracoes_select_admin
  ON public.dash_usuario_configuracoes
  FOR SELECT
  TO authenticated
  USING (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  );

DROP POLICY IF EXISTS dash_usuario_configuracoes_select_proprio ON public.dash_usuario_configuracoes;
CREATE POLICY dash_usuario_configuracoes_select_proprio
  ON public.dash_usuario_configuracoes
  FOR SELECT
  TO authenticated
  USING (
    public.dash_usuario_sessao_ativa()
    AND empresa_id = public.current_empresa_id()
    AND usuario_id = public.current_usuario_id()
  );

DROP POLICY IF EXISTS dash_usuario_configuracoes_insert_admin ON public.dash_usuario_configuracoes;
CREATE POLICY dash_usuario_configuracoes_insert_admin
  ON public.dash_usuario_configuracoes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  );

DROP POLICY IF EXISTS dash_usuario_configuracoes_update_admin ON public.dash_usuario_configuracoes;
CREATE POLICY dash_usuario_configuracoes_update_admin
  ON public.dash_usuario_configuracoes
  FOR UPDATE
  TO authenticated
  USING (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  )
  WITH CHECK (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  );

DROP POLICY IF EXISTS dash_usuario_configuracoes_delete_admin ON public.dash_usuario_configuracoes;
CREATE POLICY dash_usuario_configuracoes_delete_admin
  ON public.dash_usuario_configuracoes
  FOR DELETE
  TO authenticated
  USING (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  );

DROP POLICY IF EXISTS dash_configuracoes_select_associado ON public.dash_configuracoes;
CREATE POLICY dash_configuracoes_select_associado
  ON public.dash_configuracoes
  FOR SELECT
  TO authenticated
  USING (
    public.dash_usuario_sessao_ativa()
    AND empresa_id = public.current_empresa_id()
    AND ativo = true
    AND EXISTS (
      SELECT 1
      FROM public.dash_usuario_configuracoes a
      WHERE a.empresa_id = dash_configuracoes.empresa_id
        AND a.dashboard_id = dash_configuracoes.id
        AND a.usuario_id = public.current_usuario_id()
    )
  );

REVOKE ALL ON TABLE public.dash_usuario_configuracoes FROM PUBLIC;
REVOKE ALL ON TABLE public.dash_usuario_configuracoes FROM anon;
REVOKE ALL ON TABLE public.dash_usuario_configuracoes FROM authenticated;
REVOKE ALL ON TABLE public.dash_usuario_configuracoes FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.dash_usuario_configuracoes TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_salvar_associacoes_usuario(
  p_usuario_id uuid,
  p_dashboard_ids uuid[],
  p_inicial_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_empresa uuid;
  v_ids uuid[];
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

  v_ids := ARRAY(
    SELECT DISTINCT x
    FROM unnest(COALESCE(p_dashboard_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL
  );

  PERFORM 1
  FROM public.dash_usuario_configuracoes a
  WHERE a.empresa_id = v_empresa
    AND a.usuario_id = p_usuario_id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_ids) AS d(id)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.dash_configuracoes c
      WHERE c.id = d.id
        AND c.empresa_id = v_empresa
    )
  ) THEN
    RAISE EXCEPTION 'Dashboard não encontrado nesta empresa.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_ids) AS d(id)
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.dash_usuario_configuracoes a
      WHERE a.empresa_id = v_empresa
        AND a.usuario_id = p_usuario_id
        AND a.dashboard_id = d.id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.dash_configuracoes c
      WHERE c.id = d.id
        AND c.empresa_id = v_empresa
        AND c.ativo = true
        AND jsonb_typeof(c.componentes) = 'array'
        AND jsonb_array_length(c.componentes) > 0
    )
  ) THEN
    RAISE EXCEPTION 'Não é permitido associar dashboard inativo ou sem componentes.';
  END IF;

  IF p_inicial_id IS NOT NULL THEN
    IF NOT (p_inicial_id = ANY (v_ids)) THEN
      RAISE EXCEPTION 'O dashboard inicial deve estar associado ao usuário.';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.dash_configuracoes c
      WHERE c.id = p_inicial_id
        AND c.empresa_id = v_empresa
        AND c.ativo = true
        AND jsonb_typeof(c.componentes) = 'array'
        AND jsonb_array_length(c.componentes) > 0
    ) THEN
      RAISE EXCEPTION 'O dashboard inicial precisa estar ativo e possuir componentes.';
    END IF;
  END IF;

  DELETE FROM public.dash_usuario_configuracoes a
  WHERE a.empresa_id = v_empresa
    AND a.usuario_id = p_usuario_id
    AND NOT (a.dashboard_id = ANY (v_ids));

  UPDATE public.dash_usuario_configuracoes
  SET inicial = false
  WHERE empresa_id = v_empresa
    AND usuario_id = p_usuario_id
    AND inicial = true;

  INSERT INTO public.dash_usuario_configuracoes (
    empresa_id,
    usuario_id,
    dashboard_id,
    inicial
  )
  SELECT v_empresa, p_usuario_id, d.id, false
  FROM unnest(v_ids) AS d(id)
  ON CONFLICT ON CONSTRAINT dash_usuario_configuracoes_unico DO NOTHING;

  IF p_inicial_id IS NOT NULL THEN
    UPDATE public.dash_usuario_configuracoes
    SET inicial = true
    WHERE empresa_id = v_empresa
      AND usuario_id = p_usuario_id
      AND dashboard_id = p_inicial_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'usuario_id', p_usuario_id,
    'inicial_id', p_inicial_id
  );
END;
$$;

COMMENT ON FUNCTION public.dash_salvar_associacoes_usuario(uuid, uuid[], uuid) IS
  'Substitui atomicamente as associações e o dashboard inicial do usuário, com RLS da sessão.';

REVOKE ALL ON FUNCTION public.dash_salvar_associacoes_usuario(uuid, uuid[], uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_salvar_associacoes_usuario(uuid, uuid[], uuid) FROM anon;
REVOKE ALL ON FUNCTION public.dash_salvar_associacoes_usuario(uuid, uuid[], uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.dash_salvar_associacoes_usuario(uuid, uuid[], uuid) TO authenticated;
