-- P02-R2: separa posição no horizonte e posição total.
-- A quantidade sugerida usa todas as compras aprovadas pendentes.
-- O lead time sinaliza risco temporal, sem excluir compras já comprometidas.
-- SECURITY INVOKER. Não altera P01/P03/P04, cadastro de SKU, geração de pedido,
-- XML, recebimentos nem movimentos de estoque.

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
    agg AS (
      SELECT
        count(*)::int AS total_count,
        count(*) FILTER (WHERE situacao LIKE 'Comprar%')::int AS comprar,
        count(*) FILTER (WHERE situacao LIKE 'Acompanhar%')::int AS acompanhar,
        count(*) FILTER (WHERE situacao LIKE 'Avaliar%')::int AS avaliar,
        count(*) FILTER (WHERE cadastro_incompleto)::int AS incompletos,
        count(*) FILTER (WHERE estoque_critico)::int AS criticos
      FROM final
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
      FROM final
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
  'Relatório Necessidade de Compras. SECURITY INVOKER. Posição no horizonte mede risco temporal. Posição total e quantidade sugerida consideram todas as compras aprovadas pendentes. Pedido aguardando aprovação não entra na posição total.';

REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_rpc_necessidade_compras_pendencias(
  p_empresa_id uuid,
  p_sku_id uuid,
  p_tipo text,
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
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_lead int;
  v_unidade text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;
  IF p_empresa_id IS NULL OR p_sku_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: empresa e SKU são obrigatórios.';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('compras', 'requisicoes') THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: tipo de pendência inválido.';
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

  IF p_tipo = 'compras' THEN
    IF NOT public.check_permission('compras_pedidos', 'view') THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar pedidos de compra.';
    END IF;
    IF NOT public.check_permission('leads', 'view') THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar o fornecedor.';
    END IF;
  ELSE
    IF NOT (
      public.check_permission('estoque_requisicoes', 'view')
      OR public.check_permission('estoque', 'view')
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar requisições.';
    END IF;
  END IF;

  SELECT sk.lead_time_dias, sk.unidade_estoque
    INTO v_lead, v_unidade
  FROM public.cad_skus sk
  WHERE sk.id = p_sku_id
    AND sk.empresa_id = p_empresa_id
    AND sk.ativo
    AND sk.controla_estoque;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: SKU não encontrado nesta empresa.';
  END IF;

  IF p_tipo = 'compras' THEN
    RETURN (
      WITH linhas AS (
        SELECT
          p.numero AS pedido,
          COALESCE(f.nome, '') AS fornecedor,
          v.quantidade_pendente,
          COALESCE(NULLIF(btrim(v.unidade), ''), v_unidade, '') AS unidade,
          p.previsao_chegada,
          CASE
            WHEN p.previsao_chegada IS NULL THEN 'Sem previsão · recebimento não garantido'
            WHEN p.previsao_chegada < v_hoje THEN 'Atrasado · recebimento não garantido'
            WHEN v_lead IS NOT NULL
             AND p.previsao_chegada > (v_hoje + v_lead) THEN 'Fora do horizonte'
            WHEN p.previsao_chegada = v_hoje THEN 'Chegada prevista para hoje'
            ELSE 'No horizonte'
          END AS situacao,
          p.id AS pedido_id
        FROM public.com_vw_pedido_itens_recebimento v
        JOIN public.com_pedidos p
          ON p.id = v.pedido_id
         AND p.empresa_id = v.empresa_id
        LEFT JOIN public.crm_leads f
          ON f.id = p.fornecedor_id
         AND f.empresa_id = p.empresa_id
        WHERE v.empresa_id = p_empresa_id
          AND p.empresa_id = p_empresa_id
          AND v.sku_id = p_sku_id
          AND p.status IN ('aprovado', 'recebido_parcial')
          AND v.quantidade_pendente > 0
      ),
      agg AS (
        SELECT count(*)::int AS total_count FROM linhas
      ),
      page AS (
        SELECT
          pedido,
          fornecedor,
          quantidade_pendente,
          unidade,
          previsao_chegada,
          situacao,
          pedido_id,
          row_number() OVER (ORDER BY previsao_chegada NULLS LAST, pedido) AS seq
        FROM linhas
        ORDER BY previsao_chegada NULLS LAST, pedido
        LIMIT v_limit OFFSET v_offset
      )
      SELECT jsonb_build_object(
        'rows', COALESCE(
          (SELECT jsonb_agg((to_jsonb(page) - 'seq') ORDER BY page.seq) FROM page),
          '[]'::jsonb
        ),
        'resumo', jsonb_build_object(
          'total_count', (SELECT total_count FROM agg),
          'sku_id', p_sku_id,
          'tipo', p_tipo
        )
      )
    );
  END IF;

  RETURN (
    WITH linhas AS (
      SELECT
        r.numero AS requisicao,
        COALESCE(NULLIF(btrim(l.nome), ''), NULLIF(btrim(r.requisitante_nome_origem), ''), NULLIF(btrim(u.nome_completo), ''), '') AS requisitante,
        i.quantidade_pendente,
        COALESCE(v_unidade, '') AS unidade,
        (r.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS data_requisicao,
        r.status,
        r.id AS requisicao_id
      FROM public.est_requisicao_itens i
      JOIN public.est_requisicoes r
        ON r.id = i.requisicao_id
       AND r.empresa_id = i.empresa_id
      LEFT JOIN public.crm_leads l
        ON l.id = r.requisitante_pessoa_id
       AND l.empresa_id = r.empresa_id
      LEFT JOIN public.usuarios u
        ON u.id = r.solicitante_usuario_id
      WHERE i.empresa_id = p_empresa_id
        AND r.empresa_id = p_empresa_id
        AND i.sku_id = p_sku_id
        AND r.status IN ('aprovada', 'em_separacao', 'atendida_parcial')
        AND COALESCE(i.quantidade_pendente, 0) > 0
    ),
    agg AS (
      SELECT count(*)::int AS total_count FROM linhas
    ),
    page AS (
      SELECT
        requisicao,
        requisitante,
        quantidade_pendente,
        unidade,
        data_requisicao,
        status,
        requisicao_id,
        row_number() OVER (ORDER BY data_requisicao, requisicao) AS seq
      FROM linhas
      ORDER BY data_requisicao, requisicao
      LIMIT v_limit OFFSET v_offset
    )
    SELECT jsonb_build_object(
      'rows', COALESCE(
        (SELECT jsonb_agg((to_jsonb(page) - 'seq') ORDER BY page.seq) FROM page),
        '[]'::jsonb
      ),
      'resumo', jsonb_build_object(
        'total_count', (SELECT total_count FROM agg),
        'sku_id', p_sku_id,
        'tipo', p_tipo
      )
    )
  );
END;
$$;

COMMENT ON FUNCTION public.com_rpc_necessidade_compras_pendencias(uuid, uuid, text, jsonb) IS
  'Detalhe paginado de compras aprovadas ou requisições pendentes de um SKU. SECURITY INVOKER. Sem data de necessidade de entrega.';

REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras_pendencias(uuid, uuid, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras_pendencias(uuid, uuid, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras_pendencias(uuid, uuid, text, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_necessidade_compras_pendencias(uuid, uuid, text, jsonb) TO authenticated;
