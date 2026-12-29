-- P09: metas opcionais no JSONB de componentes.
-- Configurações antigas (código, formato, ordem, largura) continuam válidas.
-- O banco valida números e coerência dos limites; o catálogo permanece no código.

CREATE OR REPLACE FUNCTION public.dash_componentes_estrutura_valida(p_componentes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_item jsonb;
  v_metas jsonb;
  v_codigo text;
  v_formato text;
  v_ordem numeric;
  v_largura numeric;
  v_valor numeric;
  v_atencao numeric;
  v_critico numeric;
  v_direcao text;
  v_codigos text[] := ARRAY[]::text[];
  v_chaves text[];
  v_chaves_metas text[];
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

    IF v_chaves IS DISTINCT FROM ARRAY['codigo', 'formato', 'largura', 'ordem']
       AND v_chaves IS DISTINCT FROM ARRAY['codigo', 'formato', 'largura', 'metas', 'ordem'] THEN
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

    IF v_item ? 'metas' THEN
      v_metas := v_item -> 'metas';
      IF jsonb_typeof(v_metas) <> 'object' THEN
        RETURN false;
      END IF;

      SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[])
        INTO v_chaves_metas
      FROM jsonb_object_keys(v_metas) AS k;

      IF v_chaves_metas IS DISTINCT FROM ARRAY['direcao', 'limite_atencao', 'limite_critico', 'valor'] THEN
        RETURN false;
      END IF;

      IF jsonb_typeof(v_metas -> 'valor') <> 'number'
         OR jsonb_typeof(v_metas -> 'limite_atencao') <> 'number'
         OR jsonb_typeof(v_metas -> 'limite_critico') <> 'number'
         OR jsonb_typeof(v_metas -> 'direcao') <> 'string' THEN
        RETURN false;
      END IF;

      v_valor := (v_metas ->> 'valor')::numeric;
      v_atencao := (v_metas ->> 'limite_atencao')::numeric;
      v_critico := (v_metas ->> 'limite_critico')::numeric;
      v_direcao := v_metas ->> 'direcao';

      IF v_direcao NOT IN ('maior_pior', 'menor_pior') THEN
        RETURN false;
      END IF;

      IF v_direcao = 'maior_pior' THEN
        IF NOT (v_valor <= v_atencao AND v_atencao <= v_critico) THEN
          RETURN false;
        END IF;
      ELSE
        IF NOT (v_critico <= v_atencao AND v_atencao <= v_valor) THEN
          RETURN false;
        END IF;
      END IF;
    END IF;

    v_codigos := array_append(v_codigos, v_codigo);
  END LOOP;

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.dash_componentes_estrutura_valida(jsonb) IS
  'Valida a estrutura JSON dos componentes, inclusive metas opcionais. Não replica o catálogo P05.';

REVOKE ALL ON FUNCTION public.dash_componentes_estrutura_valida(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dash_componentes_estrutura_valida(jsonb) TO authenticated;
