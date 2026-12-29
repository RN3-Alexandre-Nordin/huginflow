-- P06: cadastro e configuração de dashboards por empresa.
-- Catálogo de componentes permanece no código (P05). O banco guarda só
-- código, formato, ordem e largura. Sem SQL, URL, fórmula ou RPC.

CREATE OR REPLACE FUNCTION public.dash_eh_admin_empresa_ativa()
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
      AND u.role_global = 'admin'
      AND u.empresa_id IS NOT NULL
  );
$$;

COMMENT ON FUNCTION public.dash_eh_admin_empresa_ativa() IS
  'Verdadeiro somente para administrador ativo da empresa (role_global = admin).';

REVOKE ALL ON FUNCTION public.dash_eh_admin_empresa_ativa() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_eh_admin_empresa_ativa() FROM anon;
GRANT EXECUTE ON FUNCTION public.dash_eh_admin_empresa_ativa() TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_componentes_estrutura_valida(p_componentes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_item jsonb;
  v_codigo text;
  v_formato text;
  v_ordem numeric;
  v_largura numeric;
  v_codigos text[] := ARRAY[]::text[];
  v_chaves text[];
BEGIN
  IF p_componentes IS NULL OR jsonb_typeof(p_componentes) <> 'array' THEN
    RETURN false;
  END IF;

  IF jsonb_array_length(p_componentes) > 30 THEN
    RETURN false;
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_componentes)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RETURN false;
    END IF;

    SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[])
      INTO v_chaves
    FROM jsonb_object_keys(v_item) AS k;

    IF v_chaves IS DISTINCT FROM ARRAY['codigo', 'formato', 'largura', 'ordem'] THEN
      RETURN false;
    END IF;

    IF jsonb_typeof(v_item -> 'codigo') <> 'string'
       OR jsonb_typeof(v_item -> 'formato') <> 'string'
       OR jsonb_typeof(v_item -> 'ordem') <> 'number'
       OR jsonb_typeof(v_item -> 'largura') <> 'number' THEN
      RETURN false;
    END IF;

    v_codigo := btrim(v_item ->> 'codigo');
    v_formato := v_item ->> 'formato';
    v_ordem := (v_item ->> 'ordem')::numeric;
    v_largura := (v_item ->> 'largura')::numeric;

    IF v_codigo = '' OR v_codigo !~ '^[A-Z]{2,8}-[0-9]{2}$' THEN
      RETURN false;
    END IF;

    IF v_formato NOT IN ('card', 'tabela', 'barras', 'linhas', 'rosca') THEN
      RETURN false;
    END IF;

    IF v_ordem <> trunc(v_ordem) OR v_ordem < 1 OR v_ordem > 30 THEN
      RETURN false;
    END IF;

    IF v_largura <> trunc(v_largura) OR v_largura < 1 OR v_largura > 12 THEN
      RETURN false;
    END IF;

    IF v_codigo = ANY (v_codigos) THEN
      RETURN false;
    END IF;

    v_codigos := array_append(v_codigos, v_codigo);
  END LOOP;

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.dash_componentes_estrutura_valida(jsonb) IS
  'Valida só a estrutura JSON dos componentes. Não replica o catálogo P05.';

REVOKE ALL ON FUNCTION public.dash_componentes_estrutura_valida(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dash_componentes_estrutura_valida(jsonb) TO authenticated;

CREATE TABLE IF NOT EXISTS public.dash_configuracoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  nome text NOT NULL,
  descricao text,
  ativo boolean NOT NULL DEFAULT true,
  componentes jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dash_configuracoes_nome_check
    CHECK (char_length(btrim(nome)) BETWEEN 1 AND 120),
  CONSTRAINT dash_configuracoes_descricao_check
    CHECK (descricao IS NULL OR char_length(descricao) <= 500),
  CONSTRAINT dash_configuracoes_componentes_check
    CHECK (public.dash_componentes_estrutura_valida(componentes))
);

COMMENT ON TABLE public.dash_configuracoes IS
  'Configuração visual de dashboards por empresa. Componentes referenciam o catálogo P05.';

CREATE INDEX IF NOT EXISTS dash_configuracoes_empresa_id_idx
  ON public.dash_configuracoes (empresa_id);

CREATE INDEX IF NOT EXISTS dash_configuracoes_empresa_ativo_idx
  ON public.dash_configuracoes (empresa_id, ativo, updated_at DESC);

CREATE OR REPLACE FUNCTION public.dash_configuracoes_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' THEN
    NEW.empresa_id := OLD.empresa_id;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS dash_configuracoes_touch_updated_at ON public.dash_configuracoes;
CREATE TRIGGER dash_configuracoes_touch_updated_at
  BEFORE UPDATE ON public.dash_configuracoes
  FOR EACH ROW
  EXECUTE FUNCTION public.dash_configuracoes_touch_updated_at();

ALTER TABLE public.dash_configuracoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dash_configuracoes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dash_configuracoes_select_admin ON public.dash_configuracoes;
CREATE POLICY dash_configuracoes_select_admin
  ON public.dash_configuracoes
  FOR SELECT
  TO authenticated
  USING (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  );

DROP POLICY IF EXISTS dash_configuracoes_insert_admin ON public.dash_configuracoes;
CREATE POLICY dash_configuracoes_insert_admin
  ON public.dash_configuracoes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
  );

DROP POLICY IF EXISTS dash_configuracoes_update_admin ON public.dash_configuracoes;
CREATE POLICY dash_configuracoes_update_admin
  ON public.dash_configuracoes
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

REVOKE ALL ON TABLE public.dash_configuracoes FROM PUBLIC;
REVOKE ALL ON TABLE public.dash_configuracoes FROM anon;
REVOKE ALL ON TABLE public.dash_configuracoes FROM authenticated;
REVOKE ALL ON TABLE public.dash_configuracoes FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dash_configuracoes TO authenticated;
