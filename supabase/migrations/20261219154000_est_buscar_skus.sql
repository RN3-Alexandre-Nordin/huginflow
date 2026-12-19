-- Pesquisa de SKU da estratégia sku-otimizada em uma única ida ao Postgres.
-- SECURITY INVOKER: RLS de cad_skus permanece ativo. Não altera políticas,
-- índices, grants de tabela nem os consumidores da estratégia padrão.

CREATE OR REPLACE FUNCTION public.est_buscar_skus(
  p_empresa_id uuid,
  p_termo text
)
RETURNS TABLE (
  id uuid,
  codigo text,
  nome text,
  codigo_barras text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_termo text;
  v_like text;
  v_limite text;
  v_chars text[];
  v_i int;
  v_cp int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão expirada. Entre novamente para pesquisar.';
  END IF;

  SELECT u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO v_empresa_sessao, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid();

  IF NOT FOUND OR v_ativo IS NOT TRUE OR v_empresa_sessao IS NULL THEN
    RAISE EXCEPTION 'Sessão expirada. Entre novamente para pesquisar.';
  END IF;

  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa da sessão não identificada.';
  END IF;

  IF v_role IS DISTINCT FROM 'superadmin' AND v_empresa_sessao IS DISTINCT FROM p_empresa_id THEN
    RAISE EXCEPTION 'Empresa da sessão não identificada.';
  END IF;

  v_termo := btrim(regexp_replace(COALESCE(p_termo, ''), '["(),]', '', 'g'));
  IF char_length(v_termo) < 3 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH exatos AS (
    SELECT s.id, s.codigo, s.nome, s.codigo_barras
    FROM (
      (
        SELECT k.id, k.codigo, k.nome, k.codigo_barras
        FROM public.cad_skus k
        WHERE k.empresa_id = p_empresa_id
          AND k.codigo = v_termo
        LIMIT 8
      )
      UNION
      (
        SELECT k.id, k.codigo, k.nome, k.codigo_barras
        FROM public.cad_skus k
        WHERE k.empresa_id = p_empresa_id
          AND k.codigo_barras = v_termo
        LIMIT 8
      )
    ) s
  )
  SELECT e.id, e.codigo, e.nome, e.codigo_barras
  FROM exatos e
  ORDER BY
    CASE
      WHEN lower(e.codigo) = lower(v_termo) THEN 0
      WHEN COALESCE(e.codigo_barras, '') <> '' AND lower(e.codigo_barras) = lower(v_termo) THEN 1
      WHEN starts_with(lower(e.codigo), lower(v_termo)) THEN 2
      WHEN COALESCE(e.codigo_barras, '') <> '' AND starts_with(lower(e.codigo_barras), lower(v_termo)) THEN 3
      ELSE 4
    END,
    e.codigo
  LIMIT 8;

  IF FOUND THEN
    RETURN;
  END IF;

  v_like := replace(replace(replace(v_termo, '\', '\\'), '%', '\%'), '_', '\_');
  v_chars := ARRAY(SELECT substr(v_termo, g.i, 1) FROM generate_series(1, char_length(v_termo)) AS g(i));
  v_limite := NULL;
  IF v_chars IS NOT NULL THEN
    FOR v_i IN REVERSE array_length(v_chars, 1)..1 LOOP
      v_cp := ascii(v_chars[v_i]);
      IF v_cp < 1114111 THEN
        v_limite := array_to_string(v_chars[1:v_i - 1], '') || chr(v_cp + 1);
        EXIT;
      END IF;
    END LOOP;
  END IF;

  RETURN QUERY
  WITH prefixos AS (
    SELECT s.id, s.codigo, s.nome, s.codigo_barras
    FROM (
      (
        SELECT k.id, k.codigo, k.nome, k.codigo_barras
        FROM public.cad_skus k
        WHERE k.empresa_id = p_empresa_id
          AND k.codigo >= v_termo
          AND (v_limite IS NULL OR k.codigo < v_limite)
          AND k.codigo ILIKE v_like || '%'
        ORDER BY k.codigo
        LIMIT 8
      )
      UNION
      (
        SELECT k.id, k.codigo, k.nome, k.codigo_barras
        FROM public.cad_skus k
        WHERE k.empresa_id = p_empresa_id
          AND k.codigo_barras >= v_termo
          AND (v_limite IS NULL OR k.codigo_barras < v_limite)
          AND k.codigo_barras ILIKE v_like || '%'
        ORDER BY k.codigo
        LIMIT 8
      )
    ) s
  )
  SELECT p.id, p.codigo, p.nome, p.codigo_barras
  FROM prefixos p
  ORDER BY
    CASE
      WHEN lower(p.codigo) = lower(v_termo) THEN 0
      WHEN COALESCE(p.codigo_barras, '') <> '' AND lower(p.codigo_barras) = lower(v_termo) THEN 1
      WHEN starts_with(lower(p.codigo), lower(v_termo)) THEN 2
      WHEN COALESCE(p.codigo_barras, '') <> '' AND starts_with(lower(p.codigo_barras), lower(v_termo)) THEN 3
      ELSE 4
    END,
    p.codigo
  LIMIT 8;

  IF FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT k.id, k.codigo, k.nome, k.codigo_barras
  FROM public.cad_skus k
  WHERE k.empresa_id = p_empresa_id
    AND k.nome ILIKE '%' || v_like || '%'
  ORDER BY k.codigo
  LIMIT 8;
END;
$$;

COMMENT ON FUNCTION public.est_buscar_skus(uuid, text) IS
  'Autocomplete de SKU: igualdade, prefixo e descrição numa única RPC. SECURITY INVOKER, RLS ativo, empresa validada pela sessão.';

REVOKE ALL ON FUNCTION public.est_buscar_skus(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.est_buscar_skus(uuid, text) TO authenticated;
