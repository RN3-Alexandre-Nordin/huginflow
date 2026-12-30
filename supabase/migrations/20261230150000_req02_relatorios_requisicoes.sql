-- REQ-02: três relatórios de requisições.
-- RPC exclusiva est_rpc_relatorio_requisicoes. Não altera est_rpc_relatorio nem relatórios legados.
-- Pré-requisito de leitura: item sem SKU vinculado (sku_id nulo + sku_codigo_informado).
-- Não altera RLS, movimentos nem dados transacionais.

ALTER TABLE public.est_requisicao_itens
  ALTER COLUMN sku_id DROP NOT NULL;

ALTER TABLE public.est_requisicao_itens
  ADD COLUMN IF NOT EXISTS sku_codigo_informado text;

ALTER TABLE public.est_requisicao_itens
  DROP CONSTRAINT IF EXISTS est_requisicao_itens_status_item_check;

ALTER TABLE public.est_requisicao_itens
  ADD CONSTRAINT est_requisicao_itens_status_item_check
  CHECK (status_item IN (
    'pendente', 'atendido', 'parcial', 'nao_atendido', 'pulado', 'aguardando_sku'
  ));

COMMENT ON COLUMN public.est_requisicao_itens.sku_codigo_informado IS
  'Código vindo da planilha quando o SKU ainda não existe em cad_skus.';

CREATE OR REPLACE FUNCTION public.est_rpc_relatorio_requisicoes(
  p_empresa_id uuid,
  p_slug text,
  p_filtros jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE((p_filtros->>'limit')::int, 50), 1), 200);
  v_offset int := GREATEST(COALESCE((p_filtros->>'offset')::int, 0), 0);
  v_familia_id uuid := NULLIF(p_filtros->>'familia_id', '')::uuid;
  v_sku text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'sku_codigo', '')), '%', ''), '_', ''), '');
  v_numero text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'numero_req', '')), '%', ''), '_', ''), '');
  v_requisitante text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'requisitante', '')), '%', ''), '_', ''), '');
  v_status_req text := NULLIF(p_filtros->>'status_req', '');
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_inicio timestamptz;
  v_fim timestamptz;
  v_tem_periodo boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: empresa_id é obrigatório.';
  END IF;

  SELECT u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO v_empresa_sessao, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid();

  IF NOT FOUND OR v_ativo IS NOT TRUE OR v_empresa_sessao IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF v_role IS DISTINCT FROM 'superadmin' AND v_empresa_sessao IS DISTINCT FROM p_empresa_id THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: usuário fora do tenant.';
  END IF;

  IF p_slug NOT IN (
    'requisicoes-por-status',
    'pendencias-requisicoes-sku',
    'baixas-por-requisitante'
  ) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: relatório de requisições não encontrado.';
  END IF;

  IF NOT (
    public.check_permission('estoque_relatorios', 'view')
    OR public.check_permission('estoque', 'view')
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de estoque.';
  END IF;

  IF NOT public.check_permission('skus', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar SKUs.';
  END IF;

  IF NOT public.check_permission('leads', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar o requisitante.';
  END IF;

  IF p_slug IN ('requisicoes-por-status', 'pendencias-requisicoes-sku') THEN
    IF NOT (
      public.check_permission('estoque', 'view')
      OR public.check_permission('estoque_requisicoes', 'view')
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar requisições.';
    END IF;
  END IF;

  IF p_slug = 'baixas-por-requisitante' THEN
    IF NOT public.check_permission('estoque', 'view') THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar movimentos de estoque.';
    END IF;
    IF NOT (
      public.check_permission('estoque', 'view')
      OR public.check_permission('estoque_requisicoes', 'view')
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar requisições.';
    END IF;
  END IF;

  IF v_status_req IS NOT NULL AND v_status_req NOT IN (
    'rascunho',
    'pendente_aprovacao',
    'aprovada',
    'em_separacao',
    'atendida_parcial',
    'atendida_total',
    'rejeitada',
    'cancelada'
  ) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: status de requisição inválido.';
  END IF;

  v_fim := COALESCE(
    NULLIF(p_filtros->>'data_fim', '')::timestamptz,
    date_trunc('day', now()) + interval '1 day' - interval '1 millisecond'
  );
  IF p_filtros ? 'data_fim' AND NULLIF(p_filtros->>'data_fim', '') IS NOT NULL
     AND (p_filtros->>'data_fim') !~ 'T' THEN
    v_fim := ((p_filtros->>'data_fim')::date + 1) - interval '1 millisecond';
  END IF;

  IF p_slug = 'baixas-por-requisitante' THEN
    v_inicio := COALESCE(
      NULLIF(p_filtros->>'data_inicio', '')::timestamptz,
      v_fim - interval '30 days'
    );
    v_tem_periodo := true;
  ELSIF NULLIF(p_filtros->>'data_inicio', '') IS NOT NULL
     OR NULLIF(p_filtros->>'data_fim', '') IS NOT NULL THEN
    v_inicio := COALESCE(
      NULLIF(p_filtros->>'data_inicio', '')::timestamptz,
      v_fim - interval '30 days'
    );
    v_tem_periodo := true;
  END IF;

  IF p_filtros ? 'data_inicio' AND NULLIF(p_filtros->>'data_inicio', '') IS NOT NULL
     AND (p_filtros->>'data_inicio') !~ 'T' THEN
    v_inicio := (p_filtros->>'data_inicio')::date::timestamptz;
  END IF;

  CASE p_slug

  --------------------------------------------------------------------------
  WHEN 'requisicoes-por-status' THEN
    RETURN (
      WITH base AS (
        SELECT
          r.id AS requisicao_id,
          r.numero,
          to_char(r.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data_requisicao,
          COALESCE(p.nome, '') AS requisitante,
          r.status AS status_requisicao,
          COALESCE(sk.codigo, NULLIF(btrim(i.sku_codigo_informado), ''), '') AS sku_codigo,
          CASE
            WHEN sk.id IS NULL THEN 'SKU não cadastrado'
            ELSE COALESCE(sk.nome, '')
          END AS sku_nome,
          CASE
            WHEN sk.id IS NULL THEN 'Desconhecida'
            ELSE COALESCE(NULLIF(btrim(sk.unidade_estoque), ''), 'Desconhecida')
          END AS unidade,
          i.quantidade_pedida,
          i.quantidade_atendida AS quantidade_baixada,
          i.quantidade_pendente,
          i.status_item,
          i.id AS item_id
        FROM public.est_requisicao_itens i
        JOIN public.est_requisicoes r
          ON r.id = i.requisicao_id
         AND r.empresa_id = i.empresa_id
        LEFT JOIN public.cad_skus sk
          ON sk.id = i.sku_id
         AND sk.empresa_id = i.empresa_id
        LEFT JOIN public.crm_leads p
          ON p.id = r.requisitante_pessoa_id
         AND p.empresa_id = r.empresa_id
        LEFT JOIN public.cad_sku_familias f
          ON f.id = sk.familia_id
         AND f.empresa_id = sk.empresa_id
        WHERE i.empresa_id = p_empresa_id
          AND r.empresa_id = p_empresa_id
          AND (NOT v_tem_periodo OR (r.created_at >= v_inicio AND r.created_at <= v_fim))
          AND (v_status_req IS NULL OR r.status = v_status_req)
          AND (v_numero IS NULL OR r.numero ILIKE '%' || v_numero || '%')
          AND (v_requisitante IS NULL OR p.nome ILIKE '%' || v_requisitante || '%')
          AND (
            v_sku IS NULL
            OR sk.codigo ILIKE '%' || v_sku || '%'
            OR i.sku_codigo_informado ILIKE '%' || v_sku || '%'
          )
          AND (v_familia_id IS NULL OR sk.familia_id = v_familia_id)
      ),
      agg AS (
        SELECT count(*)::int AS total_count FROM base
      ),
      page AS (
        SELECT *
        FROM base
        ORDER BY numero DESC, sku_codigo, item_id
        LIMIT v_limit OFFSET v_offset
      )
      SELECT jsonb_build_object(
        'rows', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'requisicao_id', p.requisicao_id,
              'numero', p.numero,
              'data_requisicao', p.data_requisicao,
              'requisitante', p.requisitante,
              'status_requisicao', p.status_requisicao,
              'sku_codigo', p.sku_codigo,
              'sku_nome', p.sku_nome,
              'unidade', p.unidade,
              'quantidade_pedida', p.quantidade_pedida,
              'quantidade_baixada', p.quantidade_baixada,
              'quantidade_pendente', p.quantidade_pendente,
              'status_item', p.status_item
            )
            ORDER BY p.numero DESC, p.sku_codigo, p.item_id
          )
          FROM page p
        ), '[]'::jsonb),
        'resumo', jsonb_build_object(
          'total_count', (SELECT total_count FROM agg)
        )
      )
    );

  --------------------------------------------------------------------------
  WHEN 'pendencias-requisicoes-sku' THEN
    RETURN (
      WITH base AS (
        SELECT
          sk.codigo AS sku_codigo,
          sk.nome AS sku_nome,
          CASE WHEN f.id IS NULL THEN '' ELSE f.codigo || ' · ' || f.nome END AS familia,
          COALESCE(NULLIF(btrim(sk.unidade_estoque), ''), 'Desconhecida') AS unidade,
          COUNT(DISTINCT r.id)::int AS requisicoes_abertas,
          SUM(i.quantidade_pendente)::numeric AS quantidade_pendente
        FROM public.est_requisicao_itens i
        JOIN public.est_requisicoes r
          ON r.id = i.requisicao_id
         AND r.empresa_id = i.empresa_id
        JOIN public.cad_skus sk
          ON sk.id = i.sku_id
         AND sk.empresa_id = i.empresa_id
        LEFT JOIN public.cad_sku_familias f
          ON f.id = sk.familia_id
         AND f.empresa_id = sk.empresa_id
        LEFT JOIN public.crm_leads p
          ON p.id = r.requisitante_pessoa_id
         AND p.empresa_id = r.empresa_id
        WHERE i.empresa_id = p_empresa_id
          AND r.empresa_id = p_empresa_id
          AND r.status IN ('aprovada', 'em_separacao', 'atendida_parcial')
          AND COALESCE(i.quantidade_pendente, 0) > 0
          AND i.sku_id IS NOT NULL
          AND (v_sku IS NULL OR sk.codigo ILIKE '%' || v_sku || '%')
          AND (v_familia_id IS NULL OR sk.familia_id = v_familia_id)
          AND (v_requisitante IS NULL OR p.nome ILIKE '%' || v_requisitante || '%')
        GROUP BY sk.id, sk.codigo, sk.nome, f.id, f.codigo, f.nome, sk.unidade_estoque
      ),
      agg AS (
        SELECT count(*)::int AS total_count FROM base
      ),
      page AS (
        SELECT *
        FROM base
        ORDER BY quantidade_pendente DESC, sku_codigo, unidade
        LIMIT v_limit OFFSET v_offset
      )
      SELECT jsonb_build_object(
        'rows', COALESCE((
          SELECT jsonb_agg(to_jsonb(p) ORDER BY p.quantidade_pendente DESC, p.sku_codigo, p.unidade)
          FROM page p
        ), '[]'::jsonb),
        'resumo', jsonb_build_object(
          'total_count', (SELECT total_count FROM agg)
        )
      )
    );

  --------------------------------------------------------------------------
  WHEN 'baixas-por-requisitante' THEN
    RETURN (
      WITH baixas AS (
        SELECT
          m.requisicao_id,
          m.sku_id,
          SUM(m.quantidade)::numeric AS quantidade_baixada
        FROM public.est_movimentos m
        JOIN public.est_requisicoes r
          ON r.id = m.requisicao_id
         AND r.empresa_id = m.empresa_id
        WHERE m.empresa_id = p_empresa_id
          AND r.empresa_id = p_empresa_id
          AND m.tipo = 'saida'
          AND m.origem = 'requisicao'
          AND m.requisicao_id IS NOT NULL
          AND m.movimento_em >= v_inicio
          AND m.movimento_em <= v_fim
        GROUP BY m.requisicao_id, m.sku_id
      ),
      base AS (
        SELECT
          COALESCE(p.nome, '') AS requisitante,
          sk.codigo AS sku_codigo,
          sk.nome AS sku_nome,
          COALESCE(NULLIF(btrim(sk.unidade_estoque), ''), 'Desconhecida') AS unidade,
          COUNT(DISTINCT b.requisicao_id)::int AS requisicoes_atendidas,
          SUM(b.quantidade_baixada)::numeric AS quantidade_baixada
        FROM baixas b
        JOIN public.est_requisicoes r
          ON r.id = b.requisicao_id
         AND r.empresa_id = p_empresa_id
        JOIN public.cad_skus sk
          ON sk.id = b.sku_id
         AND sk.empresa_id = p_empresa_id
        LEFT JOIN public.crm_leads p
          ON p.id = r.requisitante_pessoa_id
         AND p.empresa_id = r.empresa_id
        LEFT JOIN public.cad_sku_familias f
          ON f.id = sk.familia_id
         AND f.empresa_id = sk.empresa_id
        WHERE (v_requisitante IS NULL OR p.nome ILIKE '%' || v_requisitante || '%')
          AND (v_sku IS NULL OR sk.codigo ILIKE '%' || v_sku || '%')
          AND (v_familia_id IS NULL OR sk.familia_id = v_familia_id)
        GROUP BY p.id, p.nome, sk.id, sk.codigo, sk.nome, sk.unidade_estoque
      ),
      agg AS (
        SELECT count(*)::int AS total_count FROM base
      ),
      page AS (
        SELECT *
        FROM base
        ORDER BY requisitante, sku_codigo, unidade
        LIMIT v_limit OFFSET v_offset
      )
      SELECT jsonb_build_object(
        'rows', COALESCE((
          SELECT jsonb_agg(to_jsonb(p) ORDER BY p.requisitante, p.sku_codigo, p.unidade)
          FROM page p
        ), '[]'::jsonb),
        'resumo', jsonb_build_object(
          'total_count', (SELECT total_count FROM agg)
        )
      )
    );

  ELSE
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: relatório de requisições não encontrado.';
  END CASE;
END;
$$;

COMMENT ON FUNCTION public.est_rpc_relatorio_requisicoes(uuid, text, jsonb) IS
  'REQ-02: relatórios de requisições. SECURITY INVOKER. Agrega, filtra e pagina no Postgres. Recusa acesso não autorizado.';

REVOKE ALL ON FUNCTION public.est_rpc_relatorio_requisicoes(uuid, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_relatorio_requisicoes(uuid, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_relatorio_requisicoes(uuid, text, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_relatorio_requisicoes(uuid, text, jsonb) TO authenticated;
