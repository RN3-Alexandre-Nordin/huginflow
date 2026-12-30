-- P09: segmentação dos dashboards configuráveis por famílias de SKU.
-- Preserva as assinaturas legadas de est_rpc_dashboard_suprimentos(text)
-- e com_rpc_necessidade_compras(uuid, jsonb). Sem filtro, o resultado permanece o do P08/P04.
-- Família é configuração de visão, não concessão de permissão.
-- Não altera RLS de cadastros, relatórios, requisições, baixa nem geração de pedido.

ALTER TABLE public.dash_configuracoes
  ADD COLUMN IF NOT EXISTS familias_modo text NOT NULL DEFAULT 'todas';

ALTER TABLE public.dash_configuracoes
  ADD COLUMN IF NOT EXISTS familia_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

ALTER TABLE public.dash_configuracoes
  DROP CONSTRAINT IF EXISTS dash_configuracoes_familias_modo_check;

ALTER TABLE public.dash_configuracoes
  ADD CONSTRAINT dash_configuracoes_familias_modo_check
  CHECK (familias_modo IN ('todas', 'selecionadas'));

ALTER TABLE public.dash_configuracoes
  DROP CONSTRAINT IF EXISTS dash_configuracoes_familia_ids_check;

ALTER TABLE public.dash_configuracoes
  ADD CONSTRAINT dash_configuracoes_familia_ids_check
  CHECK (
    (
      familias_modo = 'todas'
      AND familia_ids = '{}'::uuid[]
    )
    OR (
      familias_modo = 'selecionadas'
      AND COALESCE(array_length(familia_ids, 1), 0) BETWEEN 1 AND 50
    )
  );

COMMENT ON COLUMN public.dash_configuracoes.familias_modo IS
  'Visão do dashboard: todas as famílias ou somente as selecionadas.';

COMMENT ON COLUMN public.dash_configuracoes.familia_ids IS
  'Famílias ativas da empresa quando familias_modo = selecionadas. Vazio quando todas.';

CREATE OR REPLACE FUNCTION public.dash_normalizar_familia_ids(p_ids uuid[])
RETURNS uuid[]
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT x
      FROM unnest(COALESCE(p_ids, ARRAY[]::uuid[])) AS x
      WHERE x IS NOT NULL
      ORDER BY 1
    ),
    ARRAY[]::uuid[]
  );
$$;

COMMENT ON FUNCTION public.dash_normalizar_familia_ids(uuid[]) IS
  'Remove nulos e duplicatas da seleção de famílias.';

REVOKE ALL ON FUNCTION public.dash_normalizar_familia_ids(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dash_normalizar_familia_ids(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_familias_ativas_da_empresa(
  p_empresa_id uuid,
  p_ids uuid[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT
    p_empresa_id IS NOT NULL
    AND COALESCE(array_length(p_ids, 1), 0) BETWEEN 1 AND 50
    AND COALESCE(array_length(p_ids, 1), 0) = (
      SELECT COUNT(DISTINCT x)::int FROM unnest(p_ids) AS x WHERE x IS NOT NULL
    )
    AND COALESCE(array_length(p_ids, 1), 0) = (
      SELECT COUNT(*)::int
      FROM public.cad_sku_familias f
      WHERE f.empresa_id = p_empresa_id
        AND f.ativo = true
        AND f.id = ANY (p_ids)
    );
$$;

COMMENT ON FUNCTION public.dash_familias_ativas_da_empresa(uuid, uuid[]) IS
  'Verdadeiro somente se todos os IDs forem famílias ativas da empresa informada.';

REVOKE ALL ON FUNCTION public.dash_familias_ativas_da_empresa(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dash_familias_ativas_da_empresa(uuid, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_parse_familia_ids_json(p_valor jsonb)
RETURNS uuid[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_item jsonb;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_texto text;
BEGIN
  IF p_valor IS NULL OR jsonb_typeof(p_valor) <> 'array' THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: familia_ids deve ser uma lista.';
  END IF;

  IF jsonb_array_length(p_valor) < 1 OR jsonb_array_length(p_valor) > 50 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: selecione entre 1 e 50 famílias.';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_valor)
  LOOP
    IF jsonb_typeof(v_item) <> 'string' THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inválida.';
    END IF;
    v_texto := btrim(v_item #>> '{}');
    IF v_texto !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inválida.';
    END IF;
    v_ids := array_append(v_ids, v_texto::uuid);
  END LOOP;

  RETURN public.dash_normalizar_familia_ids(v_ids);
END;
$$;

COMMENT ON FUNCTION public.dash_parse_familia_ids_json(jsonb) IS
  'Converte familia_ids JSON em uuid[] válido. Lista vazia ou item inválido é rejeitado.';

REVOKE ALL ON FUNCTION public.dash_parse_familia_ids_json(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dash_parse_familia_ids_json(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_configuracoes_validar_familias()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.familia_ids := public.dash_normalizar_familia_ids(NEW.familia_ids);

  IF NEW.familias_modo = 'todas' THEN
    NEW.familia_ids := '{}'::uuid[];
    RETURN NEW;
  END IF;

  IF NEW.familias_modo IS DISTINCT FROM 'selecionadas' THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: modo de famílias deve ser todas ou selecionadas.';
  END IF;

  IF NOT public.dash_familias_ativas_da_empresa(NEW.empresa_id, NEW.familia_ids) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS dash_configuracoes_validar_familias ON public.dash_configuracoes;
CREATE TRIGGER dash_configuracoes_validar_familias
  BEFORE INSERT OR UPDATE OF empresa_id, familias_modo, familia_ids
  ON public.dash_configuracoes
  FOR EACH ROW
  EXECUTE FUNCTION public.dash_configuracoes_validar_familias();

CREATE OR REPLACE FUNCTION public.com_rpc_necessidade_compras(
  p_empresa_id uuid,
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
  v_sku text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'sku_codigo', '')), '%', ''), '_', ''), '');
  v_forn text := NULLIF(replace(replace(btrim(COALESCE(p_filtros->>'fornecedor', '')), '%', ''), '_', ''), '');
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_classes text[] := '{}'::text[];
  v_familia_ids uuid[] := NULL;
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

  IF v_role IS DISTINCT FROM 'superadmin' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.empresa_addons ea
      JOIN public.addon_registry ar
        ON ar.codigo = ea.addon_codigo
       AND ar.ativo
      WHERE ea.empresa_id = p_empresa_id
        AND ea.addon_codigo = 'compras'
        AND ea.enabled
        AND ea.commercial_status IN ('active', 'trial', 'courtesy')
        AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
        AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: addon Compras não está ativo nesta empresa.';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.empresa_addons ea
      JOIN public.addon_registry ar
        ON ar.codigo = ea.addon_codigo
       AND ar.ativo
      WHERE ea.empresa_id = p_empresa_id
        AND ea.addon_codigo = 'estoque'
        AND ea.enabled
        AND ea.commercial_status IN ('active', 'trial', 'courtesy')
        AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
        AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: addon Estoque não está ativo nesta empresa.';
    END IF;
  END IF;

  IF NOT public.check_permission('compras_relatorios', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de compras.';
  END IF;
  IF NOT public.check_permission('skus', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar SKUs.';
  END IF;
  IF NOT public.check_permission('estoque', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar saldos de estoque.';
  END IF;
  IF NOT (
    public.check_permission('estoque', 'view')
    OR public.check_permission('estoque_locais', 'view')
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar locais de estoque.';
  END IF;
  IF NOT public.check_permission('compras_pedidos', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar pedidos de compra.';
  END IF;
  IF NOT (
    public.check_permission('compras', 'view')
    OR public.check_permission('compras_config', 'view')
    OR public.check_permission('compras_notas', 'view')
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar a configuração de compras.';
  END IF;
  IF NOT public.check_permission('leads', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar o fornecedor padrão.';
  END IF;

  IF p_filtros ? 'familia_ids' THEN
    v_familia_ids := public.dash_parse_familia_ids_json(p_filtros -> 'familia_ids');
    IF NOT public.dash_familias_ativas_da_empresa(p_empresa_id, v_familia_ids) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa.';
    END IF;
  END IF;

  SELECT COALESCE(cfg.classes_abc_reposicao, '{}'::text[])
    INTO v_classes
  FROM public.com_config cfg
  WHERE cfg.empresa_id = p_empresa_id;

  IF NOT FOUND THEN
    v_classes := '{}'::text[];
  END IF;

  v_classes := COALESCE(v_classes, '{}'::text[]);

  IF COALESCE(array_length(v_classes, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'rows', '[]'::jsonb,
      'resumo', jsonb_build_object(
        'total_count', 0,
        'classes_abc_vazias', true,
        'comprar', 0,
        'acompanhar', 0,
        'avaliar', 0,
        'incompletos', 0,
        'criticos', 0
      )
    );
  END IF;

  RETURN (
    WITH skus AS (
      SELECT
        sk.id,
        sk.codigo,
        sk.nome,
        sk.classe_abc,
        sk.unidade_estoque,
        sk.unidade_compra,
        sk.estoque_minimo,
        sk.estoque_maximo,
        sk.ponto_reposicao,
        sk.lead_time_dias,
        sk.fornecedor_padrao_id,
        f.nome AS fornecedor_nome
      FROM public.cad_skus sk
      LEFT JOIN public.crm_leads f
        ON f.id = sk.fornecedor_padrao_id
       AND f.empresa_id = sk.empresa_id
      WHERE sk.empresa_id = p_empresa_id
        AND sk.ativo
        AND sk.controla_estoque
        AND sk.classe_abc = ANY (v_classes)
        AND (v_sku IS NULL OR sk.codigo ILIKE '%' || v_sku || '%')
        AND (
          v_forn IS NULL
          OR f.nome ILIKE '%' || v_forn || '%'
        )
        AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
    ),
    saldos AS (
      SELECT
        s.sku_id,
        SUM(s.quantidade)::numeric AS saldo_atual
      FROM public.est_saldos s
      JOIN public.cad_locais_estoque loc
        ON loc.id = s.local_id
       AND loc.empresa_id = s.empresa_id
      WHERE s.empresa_id = p_empresa_id
        AND loc.ativo
        AND COALESCE(loc.temporario, false) = false
        AND COALESCE(loc.eh_terceiros, false) = false
      GROUP BY s.sku_id
    ),
    requisicoes AS (
      SELECT
        i.sku_id,
        SUM(i.quantidade_pendente)::numeric AS qtd_requisicoes_pendentes
      FROM public.est_requisicao_itens i
      JOIN public.est_requisicoes r
        ON r.id = i.requisicao_id
       AND r.empresa_id = i.empresa_id
      WHERE i.empresa_id = p_empresa_id
        AND r.empresa_id = p_empresa_id
        AND r.status IN ('aprovada', 'em_separacao', 'atendida_parcial')
        AND COALESCE(i.quantidade_pendente, 0) > 0
        AND i.sku_id IS NOT NULL
      GROUP BY i.sku_id
    ),
    conv AS (
      SELECT
        c.sku_id,
        upper(btrim(c.unidade_origem)) AS origem,
        upper(btrim(c.unidade_destino)) AS destino,
        c.fator_conversao
      FROM public.cad_sku_unidade_conversao c
      WHERE c.empresa_id = p_empresa_id
    ),
    pendencias AS (
      SELECT
        v.sku_id,
        v.pedido_item_id,
        v.quantidade_pendente,
        upper(btrim(COALESCE(NULLIF(v.unidade, ''), sk.unidade_compra, sk.unidade_estoque, ''))) AS um_origem,
        upper(btrim(COALESCE(sk.unidade_estoque, ''))) AS um_estoque,
        p.previsao_chegada,
        p.status
      FROM public.com_vw_pedido_itens_recebimento v
      JOIN public.com_pedidos p
        ON p.id = v.pedido_id
       AND p.empresa_id = v.empresa_id
      JOIN public.cad_skus sk
        ON sk.id = v.sku_id
       AND sk.empresa_id = v.empresa_id
      WHERE v.empresa_id = p_empresa_id
        AND p.empresa_id = p_empresa_id
        AND p.status IN ('aprovado', 'recebido_parcial', 'aguardando_aprovacao')
        AND v.quantidade_pendente > 0
        AND v.sku_id IS NOT NULL
    ),
    pendencias_fator AS (
      SELECT
        i.sku_id,
        i.quantidade_pendente,
        i.previsao_chegada,
        i.status,
        CASE
          WHEN i.um_origem = '' OR i.um_estoque = '' THEN NULL
          WHEN i.um_origem = i.um_estoque THEN 1::numeric
          ELSE COALESCE(esp.fator_conversao, gen.fator_conversao)
        END AS fator,
        CASE
          WHEN i.um_origem = '' OR i.um_estoque = '' THEN true
          WHEN i.um_origem = i.um_estoque THEN false
          WHEN COALESCE(esp.fator_conversao, gen.fator_conversao) IS NULL THEN true
          WHEN COALESCE(esp.fator_conversao, gen.fator_conversao) <= 0 THEN true
          WHEN inv.fator_conversao IS NOT NULL
           AND abs(
             COALESCE(esp.fator_conversao, gen.fator_conversao) * inv.fator_conversao - 1
           ) > 0.0001 THEN true
          ELSE false
        END AS conversao_inconsistente
      FROM pendencias i
      LEFT JOIN conv esp
        ON esp.sku_id = i.sku_id
       AND esp.origem = i.um_origem
       AND esp.destino = i.um_estoque
      LEFT JOIN conv gen
        ON gen.sku_id IS NULL
       AND gen.origem = i.um_origem
       AND gen.destino = i.um_estoque
      LEFT JOIN LATERAL (
        SELECT COALESCE(esp_inv.fator_conversao, gen_inv.fator_conversao) AS fator_conversao
        FROM (SELECT 1) _
        LEFT JOIN conv esp_inv
          ON esp_inv.sku_id = i.sku_id
         AND esp_inv.origem = i.um_estoque
         AND esp_inv.destino = i.um_origem
        LEFT JOIN conv gen_inv
          ON gen_inv.sku_id IS NULL
         AND gen_inv.origem = i.um_estoque
         AND gen_inv.destino = i.um_origem
      ) inv ON true
    ),
    recebimentos AS (
      SELECT
        pf.sku_id,
        SUM(pf.quantidade_pendente * COALESCE(pf.fator, 0))
          FILTER (
            WHERE pf.status IN ('aprovado', 'recebido_parcial')
              AND NOT pf.conversao_inconsistente
          )::numeric AS qtd_pendente,
        SUM(pf.quantidade_pendente * COALESCE(pf.fator, 0))
          FILTER (
            WHERE pf.status IN ('aprovado', 'recebido_parcial')
              AND NOT pf.conversao_inconsistente
              AND pf.previsao_chegada IS NOT NULL
              AND pf.previsao_chegada >= v_hoje
              AND pf.previsao_chegada <= (v_hoje + COALESCE(sk.lead_time_dias, 0))
          )::numeric AS qtd_no_horizonte,
        SUM(pf.quantidade_pendente * COALESCE(pf.fator, 0))
          FILTER (
            WHERE pf.status = 'aguardando_aprovacao'
              AND NOT pf.conversao_inconsistente
          )::numeric AS qtd_aguardando_aprovacao,
        MIN(pf.previsao_chegada)
          FILTER (
            WHERE pf.status IN ('aprovado', 'recebido_parcial')
              AND NOT pf.conversao_inconsistente
              AND pf.previsao_chegada IS NOT NULL
              AND pf.previsao_chegada >= v_hoje
          ) AS proxima_chegada,
        BOOL_OR(
          pf.status IN ('aprovado', 'recebido_parcial')
          AND pf.conversao_inconsistente
        ) AS conversao_inconsistente,
        BOOL_OR(
          pf.status IN ('aprovado', 'recebido_parcial')
          AND NOT pf.conversao_inconsistente
          AND pf.previsao_chegada IS NOT NULL
          AND pf.previsao_chegada < v_hoje
        ) AS pedido_atrasado,
        BOOL_OR(
          pf.status IN ('aprovado', 'recebido_parcial')
          AND NOT pf.conversao_inconsistente
          AND pf.previsao_chegada IS NULL
        ) AS pedido_sem_previsao,
        BOOL_OR(
          pf.status IN ('aprovado', 'recebido_parcial')
          AND NOT pf.conversao_inconsistente
          AND (
            pf.previsao_chegada IS NULL
            OR pf.previsao_chegada < v_hoje
            OR pf.previsao_chegada > (v_hoje + COALESCE(sk.lead_time_dias, 0))
          )
        ) AS pedido_nao_garantido
      FROM pendencias_fator pf
      JOIN skus sk ON sk.id = pf.sku_id
      GROUP BY pf.sku_id, sk.lead_time_dias
    ),
    base AS (
      SELECT
        sk.id AS sku_id,
        sk.codigo AS sku,
        sk.nome AS descricao,
        sk.classe_abc,
        sk.fornecedor_padrao_id,
        COALESCE(sk.fornecedor_nome, '') AS fornecedor,
        sk.unidade_estoque,
        COALESCE(sa.saldo_atual, 0)::numeric AS saldo_atual,
        COALESCE(rq.qtd_requisicoes_pendentes, 0)::numeric AS qtd_requisicoes_pendentes,
        (COALESCE(sa.saldo_atual, 0) - COALESCE(rq.qtd_requisicoes_pendentes, 0))::numeric AS saldo_disponivel,
        sk.estoque_minimo,
        sk.ponto_reposicao,
        sk.estoque_maximo,
        sk.lead_time_dias,
        CASE
          WHEN COALESCE(r.conversao_inconsistente, false) THEN NULL
          ELSE COALESCE(r.qtd_pendente, 0)
        END AS qtd_pendente,
        CASE
          WHEN COALESCE(r.conversao_inconsistente, false) THEN NULL
          ELSE COALESCE(r.qtd_no_horizonte, 0)
        END AS qtd_prevista_horizonte,
        COALESCE(r.qtd_aguardando_aprovacao, 0)::numeric AS qtd_aguardando_aprovacao,
        r.proxima_chegada,
        COALESCE(r.conversao_inconsistente, false) AS conversao_inconsistente,
        COALESCE(r.pedido_atrasado, false) AS pedido_atrasado,
        COALESCE(r.pedido_sem_previsao, false) AS pedido_sem_previsao,
        COALESCE(r.pedido_nao_garantido, false) AS pedido_nao_garantido,
        (
          sk.ponto_reposicao IS NULL
          OR sk.estoque_maximo IS NULL
          OR sk.estoque_minimo IS NULL
          OR sk.lead_time_dias IS NULL
          OR NULLIF(btrim(sk.unidade_estoque), '') IS NULL
          OR sk.estoque_maximo < sk.ponto_reposicao
          OR sk.estoque_maximo < sk.estoque_minimo
          OR sk.ponto_reposicao < 0
          OR sk.estoque_minimo < 0
          OR sk.estoque_maximo < 0
          OR sk.lead_time_dias < 0
          OR COALESCE(r.conversao_inconsistente, false)
        ) AS cadastro_incompleto
      FROM skus sk
      LEFT JOIN saldos sa ON sa.sku_id = sk.id
      LEFT JOIN requisicoes rq ON rq.sku_id = sk.id
      LEFT JOIN recebimentos r ON r.sku_id = sk.id
    ),
    calc AS (
      SELECT
        b.*,
        CASE
          WHEN b.cadastro_incompleto THEN NULL
          ELSE b.saldo_disponivel + COALESCE(b.qtd_prevista_horizonte, 0)
        END AS posicao_projetada,
        CASE
          WHEN b.cadastro_incompleto THEN NULL
          ELSE b.saldo_disponivel + COALESCE(b.qtd_pendente, 0)
        END AS posicao_total,
        (b.estoque_minimo IS NOT NULL AND b.saldo_atual < b.estoque_minimo) AS estoque_critico
      FROM base b
    ),
    final AS (
      SELECT
        c.sku_id,
        c.sku,
        c.descricao,
        c.classe_abc,
        c.fornecedor_padrao_id,
        c.fornecedor,
        c.unidade_estoque,
        c.saldo_atual,
        c.estoque_minimo,
        c.ponto_reposicao,
        c.estoque_maximo,
        c.lead_time_dias,
        c.qtd_pendente,
        c.qtd_aguardando_aprovacao,
        c.qtd_prevista_horizonte,
        c.qtd_requisicoes_pendentes,
        c.saldo_disponivel,
        c.posicao_projetada,
        c.posicao_total,
        c.proxima_chegada,
        c.pedido_atrasado,
        c.pedido_sem_previsao,
        CASE
          WHEN c.cadastro_incompleto THEN NULL
          WHEN c.posicao_total <= c.ponto_reposicao THEN
            GREATEST(0, c.estoque_maximo - c.posicao_total)
          ELSE 0
        END AS quantidade_sugerida,
        CASE
          WHEN c.cadastro_incompleto THEN 'Cadastro ou conversão incompleta'
          WHEN c.posicao_total <= c.ponto_reposicao
           AND (c.pedido_atrasado OR c.pedido_sem_previsao) THEN
            'Comprar · recebimento não garantido'
          WHEN c.posicao_total <= c.ponto_reposicao
           AND c.pedido_nao_garantido THEN
            'Comprar · avaliar chegada fora do horizonte'
          WHEN c.posicao_total <= c.ponto_reposicao THEN 'Comprar'
          WHEN c.posicao_projetada <= c.ponto_reposicao
           AND COALESCE(c.qtd_pendente, 0) > COALESCE(c.qtd_prevista_horizonte, 0) THEN
            'Avaliar ou antecipar recebimentos'
          WHEN (c.pedido_atrasado OR c.pedido_sem_previsao)
           AND COALESCE(c.qtd_pendente, 0) > 0 THEN
            'Avaliar pedido atrasado ou sem previsão · recebimento não garantido'
          WHEN COALESCE(c.qtd_prevista_horizonte, 0) > 0 THEN 'Acompanhar recebimento já previsto'
          ELSE 'Estoque suficiente'
        END
        || CASE WHEN c.estoque_critico THEN ' · estoque crítico' ELSE '' END AS situacao,
        c.estoque_critico,
        c.cadastro_incompleto,
        c.pedido_nao_garantido
      FROM calc c
    ),
    filtrado AS (
      SELECT *
      FROM final
      WHERE quantidade_sugerida IS NOT NULL
        AND quantidade_sugerida > 0
    ),
    agg AS (
      SELECT
        count(*)::int AS total_count,
        count(*) FILTER (WHERE situacao LIKE 'Comprar%')::int AS comprar,
        count(*) FILTER (WHERE situacao LIKE 'Acompanhar%')::int AS acompanhar,
        count(*) FILTER (WHERE situacao LIKE 'Avaliar%')::int AS avaliar,
        count(*) FILTER (WHERE cadastro_incompleto)::int AS incompletos,
        count(*) FILTER (WHERE estoque_critico)::int AS criticos
      FROM filtrado
    ),
    page AS (
      SELECT
        sku_id,
        sku,
        descricao,
        classe_abc,
        fornecedor_padrao_id,
        fornecedor,
        unidade_estoque,
        saldo_atual,
        estoque_minimo,
        ponto_reposicao,
        estoque_maximo,
        lead_time_dias,
        qtd_pendente,
        qtd_aguardando_aprovacao,
        qtd_prevista_horizonte,
        qtd_requisicoes_pendentes,
        saldo_disponivel,
        posicao_projetada,
        posicao_total,
        proxima_chegada,
        pedido_atrasado,
        pedido_sem_previsao,
        quantidade_sugerida,
        situacao,
        estoque_critico,
        cadastro_incompleto,
        row_number() OVER (ORDER BY sku) AS seq
      FROM filtrado
      ORDER BY sku
      LIMIT v_limit OFFSET v_offset
    )
    SELECT jsonb_build_object(
      'rows', COALESCE(
        (SELECT jsonb_agg((to_jsonb(page) - 'seq') ORDER BY page.seq) FROM page),
        '[]'::jsonb
      ),
      'resumo', jsonb_build_object(
        'total_count', (SELECT total_count FROM agg),
        'classes_abc_vazias', false,
        'comprar', (SELECT comprar FROM agg),
        'acompanhar', (SELECT acompanhar FROM agg),
        'avaliar', (SELECT avaliar FROM agg),
        'incompletos', (SELECT incompletos FROM agg),
        'criticos', (SELECT criticos FROM agg)
      )
    )
  );
END;
$$;

COMMENT ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) IS
  'Relatório Necessidade de Compras. SECURITY INVOKER. Lista somente SKUs das classes ABC habilitadas com quantidade sugerida maior que zero. Filtro opcional familia_ids restringe SKUs antes da agregação. Sem o filtro, o resultado permanece o do P02-R3.';

REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.est_rpc_dashboard_suprimentos(
  p_periodo text,
  p_familia_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
  v_periodo text := lower(btrim(COALESCE(p_periodo, 'hoje')));
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_inicio date;
  v_fim date;
  v_aguardando int := 0;
  v_em_separacao int := 0;
  v_parciais int := 0;
  v_finalizadas int := 0;
  v_pedidos_abertos int := 0;
  v_pedidos_atrasados int := 0;
  v_skus_abaixo_minimo int := 0;
  v_comprar_hoje int := 0;
  v_classes_abc_vazias boolean := false;
  v_p02 jsonb;
  v_previsoes jsonb := '[]'::jsonb;
  v_familia_ids uuid[] := NULL;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF v_periodo NOT IN ('hoje', 'semana', 'mes') THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: período deve ser hoje, semana ou mes.';
  END IF;

  SELECT u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO v_empresa_id, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid();

  IF NOT FOUND OR v_ativo IS NOT TRUE OR v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard de suprimentos disponível apenas ao administrador da empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.empresa_addons ea
    JOIN public.addon_registry ar
      ON ar.codigo = ea.addon_codigo
     AND ar.ativo
    WHERE ea.empresa_id = v_empresa_id
      AND ea.addon_codigo = 'estoque'
      AND ea.enabled
      AND ea.commercial_status IN ('active', 'trial', 'courtesy')
      AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
      AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: addon Estoque não está ativo nesta empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.empresa_addons ea
    JOIN public.addon_registry ar
      ON ar.codigo = ea.addon_codigo
     AND ar.ativo
    WHERE ea.empresa_id = v_empresa_id
      AND ea.addon_codigo = 'compras'
      AND ea.enabled
      AND ea.commercial_status IN ('active', 'trial', 'courtesy')
      AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
      AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: addon Compras não está ativo nesta empresa.';
  END IF;

  IF NOT (
    public.check_permission('estoque_requisicoes', 'view')
    OR public.check_permission('estoque', 'view')
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar requisições.';
  END IF;
  IF NOT public.check_permission('estoque', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar saldos de estoque.';
  END IF;
  IF NOT public.check_permission('skus', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar SKUs.';
  END IF;
  IF NOT public.check_permission('compras_pedidos', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar pedidos de compra.';
  END IF;
  IF NOT public.check_permission('compras_relatorios', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de compras.';
  END IF;
  IF NOT public.check_permission('leads', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar fornecedores.';
  END IF;

  IF p_familia_ids IS NOT NULL THEN
    v_familia_ids := public.dash_normalizar_familia_ids(p_familia_ids);
    IF NOT public.dash_familias_ativas_da_empresa(v_empresa_id, v_familia_ids) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa.';
    END IF;
  END IF;

  IF v_periodo = 'hoje' THEN
    v_inicio := v_hoje;
    v_fim := v_hoje;
  ELSIF v_periodo = 'semana' THEN
    v_inicio := (v_hoje - ((EXTRACT(ISODOW FROM v_hoje)::int) - 1));
    v_fim := v_inicio + 6;
  ELSE
    v_inicio := date_trunc('month', v_hoje::timestamp)::date;
    v_fim := (date_trunc('month', v_hoje::timestamp) + interval '1 month - 1 day')::date;
  END IF;

  IF v_familia_ids IS NULL THEN
    WITH pendencias_req AS (
      SELECT i.requisicao_id
      FROM public.est_requisicao_itens i
      WHERE i.empresa_id = v_empresa_id
        AND i.quantidade_pendente > 0
      GROUP BY i.requisicao_id
    )
    SELECT
      COUNT(*) FILTER (
        WHERE r.status IN ('aprovada', 'atendida_parcial')
          AND pend.requisicao_id IS NOT NULL
      )::int,
      COUNT(*) FILTER (WHERE r.status = 'em_separacao')::int,
      COUNT(*) FILTER (
        WHERE r.status = 'atendida_parcial'
          AND pend.requisicao_id IS NOT NULL
      )::int
      INTO v_aguardando, v_em_separacao, v_parciais
    FROM public.est_requisicoes r
    LEFT JOIN pendencias_req pend ON pend.requisicao_id = r.id
    WHERE r.empresa_id = v_empresa_id
      AND r.status IN ('aprovada', 'em_separacao', 'atendida_parcial');

    SELECT COUNT(*)::int
      INTO v_finalizadas
    FROM public.est_requisicoes r
    JOIN (
      SELECT
        m.requisicao_id,
        MAX(m.movimento_em) AS ultima_baixa
      FROM public.est_movimentos m
      WHERE m.empresa_id = v_empresa_id
        AND m.requisicao_id IS NOT NULL
        AND m.tipo = 'saida'
        AND m.origem = 'requisicao'
      GROUP BY m.requisicao_id
    ) baixa ON baixa.requisicao_id = r.id
    WHERE r.empresa_id = v_empresa_id
      AND r.status = 'atendida_total'
      AND (baixa.ultima_baixa AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim;
  ELSE
    WITH itens_familia AS (
      SELECT DISTINCT i.requisicao_id
      FROM public.est_requisicao_itens i
      JOIN public.cad_skus sk
        ON sk.id = i.sku_id
       AND sk.empresa_id = i.empresa_id
      WHERE i.empresa_id = v_empresa_id
        AND sk.empresa_id = v_empresa_id
        AND sk.familia_id = ANY (v_familia_ids)
    ),
    pendencias_req AS (
      SELECT i.requisicao_id
      FROM public.est_requisicao_itens i
      JOIN public.cad_skus sk
        ON sk.id = i.sku_id
       AND sk.empresa_id = i.empresa_id
      WHERE i.empresa_id = v_empresa_id
        AND sk.empresa_id = v_empresa_id
        AND i.quantidade_pendente > 0
        AND sk.familia_id = ANY (v_familia_ids)
      GROUP BY i.requisicao_id
    )
    SELECT
      COUNT(*) FILTER (
        WHERE r.status IN ('aprovada', 'atendida_parcial')
          AND pend.requisicao_id IS NOT NULL
      )::int,
      COUNT(*) FILTER (
        WHERE r.status = 'em_separacao'
          AND fam.requisicao_id IS NOT NULL
      )::int,
      COUNT(*) FILTER (
        WHERE r.status = 'atendida_parcial'
          AND pend.requisicao_id IS NOT NULL
      )::int
      INTO v_aguardando, v_em_separacao, v_parciais
    FROM public.est_requisicoes r
    LEFT JOIN pendencias_req pend ON pend.requisicao_id = r.id
    LEFT JOIN itens_familia fam ON fam.requisicao_id = r.id
    WHERE r.empresa_id = v_empresa_id
      AND r.status IN ('aprovada', 'em_separacao', 'atendida_parcial');

    SELECT COUNT(*)::int
      INTO v_finalizadas
    FROM public.est_requisicoes r
    JOIN (
      SELECT
        m.requisicao_id,
        MAX(m.movimento_em) AS ultima_baixa
      FROM public.est_movimentos m
      WHERE m.empresa_id = v_empresa_id
        AND m.requisicao_id IS NOT NULL
        AND m.tipo = 'saida'
        AND m.origem = 'requisicao'
      GROUP BY m.requisicao_id
    ) baixa ON baixa.requisicao_id = r.id
    WHERE r.empresa_id = v_empresa_id
      AND r.status = 'atendida_total'
      AND (baixa.ultima_baixa AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
      AND EXISTS (
        SELECT 1
        FROM public.est_requisicao_itens i
        JOIN public.cad_skus sk
          ON sk.id = i.sku_id
         AND sk.empresa_id = i.empresa_id
        WHERE i.requisicao_id = r.id
          AND i.empresa_id = v_empresa_id
          AND sk.familia_id = ANY (v_familia_ids)
      );
  END IF;

  IF v_familia_ids IS NULL THEN
    WITH pendencias AS (
      SELECT v.pedido_id
      FROM public.com_vw_pedido_itens_recebimento v
      JOIN public.com_pedidos p
        ON p.id = v.pedido_id
       AND p.empresa_id = v.empresa_id
      WHERE v.empresa_id = v_empresa_id
        AND p.empresa_id = v_empresa_id
        AND p.status IN ('aprovado', 'recebido_parcial')
        AND v.quantidade_pendente > 0
      GROUP BY v.pedido_id
    ),
    abertos AS (
      SELECT
        p.id,
        p.numero,
        COALESCE(f.nome, '') AS fornecedor,
        p.previsao_chegada,
        CASE
          WHEN p.previsao_chegada IS NULL THEN 'Sem previsão'
          WHEN p.previsao_chegada < v_hoje THEN 'Atrasado'
          WHEN p.previsao_chegada = v_hoje THEN 'Hoje'
          ELSE 'Previsto'
        END AS situacao,
        CASE
          WHEN p.previsao_chegada IS NOT NULL AND p.previsao_chegada < v_hoje THEN 0
          WHEN p.previsao_chegada IS NOT NULL THEN 1
          ELSE 2
        END AS ordem_grupo
      FROM pendencias d
      JOIN public.com_pedidos p
        ON p.id = d.pedido_id
       AND p.empresa_id = v_empresa_id
      LEFT JOIN public.crm_leads f
        ON f.id = p.fornecedor_id
       AND f.empresa_id = p.empresa_id
    ),
    kpis_pedidos AS (
      SELECT
        COUNT(*)::int AS abertos,
        COUNT(*) FILTER (
          WHERE previsao_chegada IS NOT NULL
            AND previsao_chegada < v_hoje
        )::int AS atrasados
      FROM abertos
    ),
    previsoes AS (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'pedido_id', ranked.id,
            'numero', ranked.numero,
            'fornecedor', ranked.fornecedor,
            'previsao_chegada', ranked.previsao_chegada,
            'situacao', ranked.situacao
          )
          ORDER BY ranked.ordem_grupo, ranked.previsao_chegada NULLS LAST, ranked.numero
        ),
        '[]'::jsonb
      ) AS rows
      FROM (
        SELECT *
        FROM abertos
        ORDER BY ordem_grupo, previsao_chegada NULLS LAST, numero
        LIMIT 10
      ) ranked
    )
    SELECT k.abertos, k.atrasados, p.rows
      INTO v_pedidos_abertos, v_pedidos_atrasados, v_previsoes
    FROM kpis_pedidos k
    CROSS JOIN previsoes p;
  ELSE
    WITH pendencias AS (
      SELECT v.pedido_id
      FROM public.com_vw_pedido_itens_recebimento v
      JOIN public.com_pedidos p
        ON p.id = v.pedido_id
       AND p.empresa_id = v.empresa_id
      JOIN public.cad_skus sk
        ON sk.id = v.sku_id
       AND sk.empresa_id = v.empresa_id
      WHERE v.empresa_id = v_empresa_id
        AND p.empresa_id = v_empresa_id
        AND p.status IN ('aprovado', 'recebido_parcial')
        AND v.quantidade_pendente > 0
        AND sk.familia_id = ANY (v_familia_ids)
      GROUP BY v.pedido_id
    ),
    abertos AS (
      SELECT
        p.id,
        p.numero,
        COALESCE(f.nome, '') AS fornecedor,
        p.previsao_chegada,
        CASE
          WHEN p.previsao_chegada IS NULL THEN 'Sem previsão'
          WHEN p.previsao_chegada < v_hoje THEN 'Atrasado'
          WHEN p.previsao_chegada = v_hoje THEN 'Hoje'
          ELSE 'Previsto'
        END AS situacao,
        CASE
          WHEN p.previsao_chegada IS NOT NULL AND p.previsao_chegada < v_hoje THEN 0
          WHEN p.previsao_chegada IS NOT NULL THEN 1
          ELSE 2
        END AS ordem_grupo
      FROM pendencias d
      JOIN public.com_pedidos p
        ON p.id = d.pedido_id
       AND p.empresa_id = v_empresa_id
      LEFT JOIN public.crm_leads f
        ON f.id = p.fornecedor_id
       AND f.empresa_id = p.empresa_id
    ),
    kpis_pedidos AS (
      SELECT
        COUNT(*)::int AS abertos,
        COUNT(*) FILTER (
          WHERE previsao_chegada IS NOT NULL
            AND previsao_chegada < v_hoje
        )::int AS atrasados
      FROM abertos
    ),
    previsoes AS (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'pedido_id', ranked.id,
            'numero', ranked.numero,
            'fornecedor', ranked.fornecedor,
            'previsao_chegada', ranked.previsao_chegada,
            'situacao', ranked.situacao
          )
          ORDER BY ranked.ordem_grupo, ranked.previsao_chegada NULLS LAST, ranked.numero
        ),
        '[]'::jsonb
      ) AS rows
      FROM (
        SELECT *
        FROM abertos
        ORDER BY ordem_grupo, previsao_chegada NULLS LAST, numero
        LIMIT 10
      ) ranked
    )
    SELECT k.abertos, k.atrasados, p.rows
      INTO v_pedidos_abertos, v_pedidos_atrasados, v_previsoes
    FROM kpis_pedidos k
    CROSS JOIN previsoes p;
  END IF;

  IF v_familia_ids IS NULL THEN
    WITH saldos AS (
      SELECT
        s.sku_id,
        SUM(s.quantidade)::numeric AS saldo_atual
      FROM public.est_saldos s
      JOIN public.cad_locais_estoque loc
        ON loc.id = s.local_id
       AND loc.empresa_id = s.empresa_id
      WHERE s.empresa_id = v_empresa_id
        AND loc.ativo
        AND COALESCE(loc.temporario, false) = false
        AND COALESCE(loc.eh_terceiros, false) = false
      GROUP BY s.sku_id
    )
    SELECT COUNT(*)::int
      INTO v_skus_abaixo_minimo
    FROM public.cad_skus sk
    LEFT JOIN saldos sa ON sa.sku_id = sk.id
    WHERE sk.empresa_id = v_empresa_id
      AND sk.ativo
      AND sk.controla_estoque
      AND sk.estoque_minimo IS NOT NULL
      AND COALESCE(sa.saldo_atual, 0) < sk.estoque_minimo;
  ELSE
    WITH saldos AS (
      SELECT
        s.sku_id,
        SUM(s.quantidade)::numeric AS saldo_atual
      FROM public.est_saldos s
      JOIN public.cad_locais_estoque loc
        ON loc.id = s.local_id
       AND loc.empresa_id = s.empresa_id
      WHERE s.empresa_id = v_empresa_id
        AND loc.ativo
        AND COALESCE(loc.temporario, false) = false
        AND COALESCE(loc.eh_terceiros, false) = false
      GROUP BY s.sku_id
    )
    SELECT COUNT(*)::int
      INTO v_skus_abaixo_minimo
    FROM public.cad_skus sk
    LEFT JOIN saldos sa ON sa.sku_id = sk.id
    WHERE sk.empresa_id = v_empresa_id
      AND sk.ativo
      AND sk.controla_estoque
      AND sk.estoque_minimo IS NOT NULL
      AND sk.familia_id = ANY (v_familia_ids)
      AND COALESCE(sa.saldo_atual, 0) < sk.estoque_minimo;
  END IF;

  IF v_familia_ids IS NULL THEN
    v_p02 := public.com_rpc_necessidade_compras(
      v_empresa_id,
      jsonb_build_object('limit', 1, 'offset', 0)
    );
  ELSE
    v_p02 := public.com_rpc_necessidade_compras(
      v_empresa_id,
      jsonb_build_object(
        'limit', 1,
        'offset', 0,
        'familia_ids', to_jsonb(v_familia_ids)
      )
    );
  END IF;
  v_comprar_hoje := COALESCE((v_p02 -> 'resumo' ->> 'comprar')::int, 0);
  v_classes_abc_vazias := COALESCE((v_p02 -> 'resumo' ->> 'classes_abc_vazias')::boolean, false);

  RETURN jsonb_build_object(
    'periodo', v_periodo,
    'hoje', v_hoje,
    'inicio', v_inicio,
    'fim', v_fim,
    'kpis', jsonb_build_object(
      'requisicoes_aguardando_separacao', v_aguardando,
      'requisicoes_em_separacao', v_em_separacao,
      'requisicoes_atendidas_parcialmente', v_parciais,
      'requisicoes_finalizadas', v_finalizadas,
      'pedidos_em_aberto', v_pedidos_abertos,
      'pedidos_atrasados', v_pedidos_atrasados,
      'skus_abaixo_safety_stock', v_skus_abaixo_minimo,
      'skus_comprar_hoje', v_comprar_hoje
    ),
    'classes_abc_vazias', v_classes_abc_vazias,
    'previsoes', v_previsoes,
    'limitacoes', jsonb_build_array(
      'Aguardando separação reúne aprovada e atendida parcial com pendência; a lista de requisições filtra um status por vez.',
      'Finalizadas no período usam a última baixa efetiva; a lista de requisições não filtra por essa data.',
      'Pedidos em aberto incluem aprovado e recebido parcial com pendência; a lista e o relatório A chegar não reproduzem esse recorte.',
      'Pedidos atrasados não possuem filtro equivalente nas consultas atuais.',
      'SKUs abaixo do Safety Stock não possuem filtro equivalente na consulta de saldos.',
      'SKUs a comprar hoje vêm do resumo da Necessidade de Compras; o relatório não filtra pela situação Comprar.'
    )
  );
END;
$$;

COMMENT ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[]) IS
  'Dashboard de Suprimentos com filtro opcional de famílias. NULL preserva o recorte sem segmentação. Lista vazia ou família inválida é rejeitada.';

REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[]) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.est_rpc_dashboard_suprimentos(
  p_periodo text DEFAULT 'hoje'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  RETURN public.est_rpc_dashboard_suprimentos(p_periodo, NULL);
END;
$$;

COMMENT ON FUNCTION public.est_rpc_dashboard_suprimentos(text) IS
  'Dashboard gerencial de Suprimentos. SECURITY INVOKER, RLS ativo. Agrega KPIs e previsão de recebimentos em uma chamada. Reutiliza o resumo Comprar do P02.';

REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_dashboard_suprimentos(text) TO authenticated;
