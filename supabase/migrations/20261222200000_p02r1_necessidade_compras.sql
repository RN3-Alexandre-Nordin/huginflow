-- P02-R1: necessidade de compras com requisições pendentes, compras em aprovação
-- separadas e geração atômica de pedido de reposição.
-- SECURITY INVOKER, RLS preservado. Não altera P01/P03/P04, cadastro de SKU,
-- preços, XML, recebimentos nem movimentos de estoque.

CREATE TABLE IF NOT EXISTS public.com_pedido_reposicao_idempotencia (
  empresa_id uuid NOT NULL REFERENCES public.empresas(id),
  chave uuid NOT NULL,
  pedido_id uuid NOT NULL REFERENCES public.com_pedidos(id),
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (empresa_id, chave)
);

COMMENT ON TABLE public.com_pedido_reposicao_idempotencia IS
  'Chave de confirmação da geração de pedido a partir da necessidade de compras. Impede reenvio duplicado.';

ALTER TABLE public.com_pedido_reposicao_idempotencia ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS com_pedido_reposicao_idempotencia_select ON public.com_pedido_reposicao_idempotencia;
CREATE POLICY com_pedido_reposicao_idempotencia_select
  ON public.com_pedido_reposicao_idempotencia
  FOR SELECT
  TO authenticated
  USING (
    public.check_permission('compras_pedidos', 'create')
    AND EXISTS (
      SELECT 1
      FROM public.usuarios u
      WHERE u.auth_user_id = auth.uid()
        AND (u.role_global = 'superadmin' OR u.empresa_id = com_pedido_reposicao_idempotencia.empresa_id)
    )
  );

DROP POLICY IF EXISTS com_pedido_reposicao_idempotencia_insert ON public.com_pedido_reposicao_idempotencia;
CREATE POLICY com_pedido_reposicao_idempotencia_insert
  ON public.com_pedido_reposicao_idempotencia
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.check_permission('compras_pedidos', 'create')
    AND EXISTS (
      SELECT 1
      FROM public.usuarios u
      WHERE u.auth_user_id = auth.uid()
        AND (u.role_global = 'superadmin' OR u.empresa_id = com_pedido_reposicao_idempotencia.empresa_id)
    )
  );

REVOKE ALL ON TABLE public.com_pedido_reposicao_idempotencia FROM PUBLIC;
REVOKE ALL ON TABLE public.com_pedido_reposicao_idempotencia FROM anon;
REVOKE ALL ON TABLE public.com_pedido_reposicao_idempotencia FROM service_role;
GRANT SELECT, INSERT ON TABLE public.com_pedido_reposicao_idempotencia TO authenticated;

CREATE OR REPLACE FUNCTION public.com_niveis_aprovacao_pedido(
  p_aprovacao_ativa boolean,
  p_nivel1_teto numeric,
  p_nivel2_grupo_id uuid,
  p_nivel2_a_partir numeric,
  p_valor numeric
)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_ate numeric;
BEGIN
  IF p_aprovacao_ativa IS NOT TRUE THEN
    RETURN 0;
  END IF;
  v_ate := CASE WHEN p_nivel1_teto IS NULL THEN 0 ELSE p_nivel1_teto END;
  IF COALESCE(p_valor, 0) <= v_ate THEN
    RETURN 0;
  END IF;
  IF p_nivel2_grupo_id IS NULL OR p_nivel2_a_partir IS NULL THEN
    RETURN 1;
  END IF;
  IF p_valor > p_nivel2_a_partir THEN
    RETURN 2;
  END IF;
  RETURN 1;
END;
$$;

REVOKE ALL ON FUNCTION public.com_niveis_aprovacao_pedido(boolean, numeric, uuid, numeric, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_niveis_aprovacao_pedido(boolean, numeric, uuid, numeric, numeric) FROM anon;
REVOKE ALL ON FUNCTION public.com_niveis_aprovacao_pedido(boolean, numeric, uuid, numeric, numeric) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_niveis_aprovacao_pedido(boolean, numeric, uuid, numeric, numeric) TO authenticated;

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
        BOOL_OR(
          pf.status IN ('aprovado', 'recebido_parcial')
          AND pf.conversao_inconsistente
        ) AS conversao_inconsistente,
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
        COALESCE(r.conversao_inconsistente, false) AS conversao_inconsistente,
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
        CASE
          WHEN c.cadastro_incompleto THEN NULL
          WHEN c.posicao_projetada <= c.ponto_reposicao THEN
            GREATEST(0, c.estoque_maximo - c.posicao_projetada)
          ELSE 0
        END AS quantidade_sugerida,
        CASE
          WHEN c.cadastro_incompleto THEN 'Cadastro ou conversão incompleta'
          WHEN c.pedido_nao_garantido
           AND (
             c.posicao_projetada <= c.ponto_reposicao
             OR COALESCE(c.qtd_pendente, 0) > 0
           ) THEN 'Avaliar pedido atrasado, fora do horizonte ou sem previsão'
          WHEN c.posicao_projetada <= c.ponto_reposicao THEN 'Comprar'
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
  'Relatório Necessidade de Compras. SECURITY INVOKER. Agrega saldos, pedidos e requisições no Postgres. Pedido aguardando aprovação não entra como recebimento confirmado.';

REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_necessidade_compras(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_rpc_necessidade_compras_dados_geracao(
  p_empresa_id uuid,
  p_sku_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_ids uuid[];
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
  IF NOT public.check_permission('compras_pedidos', 'create') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para criar pedido de compra.';
  END IF;
  IF NOT public.check_permission('compras_relatorios', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de compras.';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(COALESCE(p_sku_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL
  ) INTO v_ids;

  IF COALESCE(array_length(v_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: selecione ao menos um SKU.';
  END IF;
  IF array_length(v_ids, 1) > 50 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: selecione no máximo 50 SKUs por pedido.';
  END IF;

  RETURN (
    WITH conv AS (
      SELECT
        c.sku_id,
        upper(btrim(c.unidade_origem)) AS origem,
        upper(btrim(c.unidade_destino)) AS destino,
        c.fator_conversao
      FROM public.cad_sku_unidade_conversao c
      WHERE c.empresa_id = p_empresa_id
        AND (c.sku_id IS NULL OR c.sku_id = ANY (v_ids))
    ),
    itens AS (
      SELECT
        sk.id AS sku_id,
        sk.codigo,
        sk.nome,
        sk.unidade_estoque,
        COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque) AS unidade_compra,
        sk.preco_custo,
        sk.lead_time_dias,
        sk.fornecedor_padrao_id,
        f.nome AS fornecedor_nome,
        CASE
          WHEN NULLIF(btrim(COALESCE(sk.unidade_compra, sk.unidade_estoque, '')), '') IS NULL
            OR NULLIF(btrim(COALESCE(sk.unidade_estoque, '')), '') IS NULL THEN NULL
          WHEN upper(btrim(COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque)))
             = upper(btrim(sk.unidade_estoque)) THEN 1::numeric
          ELSE COALESCE(esp.fator_conversao, gen.fator_conversao)
        END AS fator_compra_estoque,
        CASE
          WHEN NULLIF(btrim(COALESCE(sk.unidade_compra, sk.unidade_estoque, '')), '') IS NULL
            OR NULLIF(btrim(COALESCE(sk.unidade_estoque, '')), '') IS NULL THEN true
          WHEN upper(btrim(COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque)))
             = upper(btrim(sk.unidade_estoque)) THEN false
          WHEN COALESCE(esp.fator_conversao, gen.fator_conversao) IS NULL THEN true
          WHEN COALESCE(esp.fator_conversao, gen.fator_conversao) <= 0 THEN true
          WHEN inv.fator_conversao IS NOT NULL
           AND abs(COALESCE(esp.fator_conversao, gen.fator_conversao) * inv.fator_conversao - 1) > 0.0001 THEN true
          ELSE false
        END AS conversao_inconsistente
      FROM public.cad_skus sk
      LEFT JOIN public.crm_leads f
        ON f.id = sk.fornecedor_padrao_id
       AND f.empresa_id = sk.empresa_id
      LEFT JOIN conv esp
        ON esp.sku_id = sk.id
       AND esp.origem = upper(btrim(COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque, '')))
       AND esp.destino = upper(btrim(COALESCE(sk.unidade_estoque, '')))
      LEFT JOIN conv gen
        ON gen.sku_id IS NULL
       AND gen.origem = upper(btrim(COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque, '')))
       AND gen.destino = upper(btrim(COALESCE(sk.unidade_estoque, '')))
      LEFT JOIN LATERAL (
        SELECT COALESCE(esp_inv.fator_conversao, gen_inv.fator_conversao) AS fator_conversao
        FROM (SELECT 1) _
        LEFT JOIN conv esp_inv
          ON esp_inv.sku_id = sk.id
         AND esp_inv.origem = upper(btrim(COALESCE(sk.unidade_estoque, '')))
         AND esp_inv.destino = upper(btrim(COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque, '')))
        LEFT JOIN conv gen_inv
          ON gen_inv.sku_id IS NULL
         AND gen_inv.origem = upper(btrim(COALESCE(sk.unidade_estoque, '')))
         AND gen_inv.destino = upper(btrim(COALESCE(NULLIF(btrim(sk.unidade_compra), ''), sk.unidade_estoque, '')))
      ) inv ON true
      WHERE sk.empresa_id = p_empresa_id
        AND sk.id = ANY (v_ids)
        AND sk.ativo
        AND sk.controla_estoque
    )
    SELECT jsonb_build_object(
      'hoje', v_hoje,
      'itens', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'sku_id', i.sku_id,
          'sku', i.codigo,
          'descricao', i.nome,
          'unidade_estoque', i.unidade_estoque,
          'unidade_compra', i.unidade_compra,
          'preco_custo', i.preco_custo,
          'lead_time_dias', i.lead_time_dias,
          'fornecedor_padrao_id', i.fornecedor_padrao_id,
          'fornecedor_nome', i.fornecedor_nome,
          'fator_compra_estoque', i.fator_compra_estoque,
          'conversao_inconsistente', i.conversao_inconsistente
        ) ORDER BY i.codigo)
        FROM itens i
      ), '[]'::jsonb),
      'fornecedores', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome) ORDER BY f.nome)
        FROM (
          SELECT l.id, l.nome
          FROM public.crm_leads l
          WHERE l.empresa_id = p_empresa_id
            AND COALESCE(l.ativo, true)
            AND l.papeis @> ARRAY['fornecedor']::text[]
          ORDER BY l.nome
          LIMIT 500
        ) f
      ), '[]'::jsonb),
      'compradores', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'email', p.email) ORDER BY p.nome)
        FROM (
          SELECT l.id, l.nome, l.email
          FROM public.crm_leads l
          WHERE l.empresa_id = p_empresa_id
            AND COALESCE(l.ativo, true)
            AND l.papeis @> ARRAY['funcionario']::text[]
          ORDER BY l.nome
          LIMIT 500
        ) p
      ), '[]'::jsonb)
    )
  );
END;
$$;

COMMENT ON FUNCTION public.com_rpc_necessidade_compras_dados_geracao(uuid, uuid[]) IS
  'Dados para o modal Gerar pedido. Somente SKUs selecionados. SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras_dados_geracao(uuid, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras_dados_geracao(uuid, uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_necessidade_compras_dados_geracao(uuid, uuid[]) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_necessidade_compras_dados_geracao(uuid, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_rpc_gerar_pedido_reposicao(
  p_empresa_id uuid,
  p_chave uuid,
  p_fornecedor_id uuid,
  p_comprador_pessoa_id uuid,
  p_tipo text,
  p_previsao_chegada date,
  p_itens jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_usuario_id uuid;
  v_existente uuid;
  v_pedido_id uuid;
  v_numero text;
  v_status text;
  v_valor numeric(14,4);
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_prefixo text;
  v_seq int;
  v_tentativa int := 0;
  v_item jsonb;
  v_sku_id uuid;
  v_qtd numeric;
  v_preco numeric;
  v_unidade text;
  v_sku record;
  v_fator numeric;
  v_um_compra text;
  v_um_estoque text;
  v_cfg record;
  v_niveis int;
  v_funil_ok boolean := true;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;
  IF p_empresa_id IS NULL OR p_chave IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: empresa e chave de confirmação são obrigatórias.';
  END IF;

  SELECT u.id, u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO v_usuario_id, v_empresa_sessao, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid();

  IF NOT FOUND OR v_ativo IS NOT TRUE OR v_empresa_sessao IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;
  IF v_role IS DISTINCT FROM 'superadmin' AND v_empresa_sessao IS DISTINCT FROM p_empresa_id THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: usuário fora do tenant.';
  END IF;
  IF NOT public.check_permission('compras_pedidos', 'create') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para criar pedido de compra.';
  END IF;

  IF v_role IS DISTINCT FROM 'superadmin' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.empresa_addons ea
      JOIN public.addon_registry ar ON ar.codigo = ea.addon_codigo AND ar.ativo
      WHERE ea.empresa_id = p_empresa_id
        AND ea.addon_codigo = 'compras'
        AND ea.enabled
        AND ea.commercial_status IN ('active', 'trial', 'courtesy')
        AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
        AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: addon Compras não está ativo nesta empresa.';
    END IF;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_empresa_id::text || ':reposicao:' || p_chave::text, 0)
  );

  SELECT i.pedido_id
    INTO v_existente
  FROM public.com_pedido_reposicao_idempotencia i
  WHERE i.empresa_id = p_empresa_id
    AND i.chave = p_chave;

  IF v_existente IS NOT NULL THEN
    SELECT p.id, p.numero, p.status
      INTO v_pedido_id, v_numero, v_status
    FROM public.com_pedidos p
    WHERE p.id = v_existente
      AND p.empresa_id = p_empresa_id;
    RETURN jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'id', v_pedido_id,
      'numero', v_numero,
      'status', v_status
    );
  END IF;

  IF p_fornecedor_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: confirme o fornecedor.';
  END IF;
  IF p_comprador_pessoa_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: selecione o comprador responsável.';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('produtivo', 'consumo') THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: tipo de compra de material inválido.';
  END IF;
  IF p_previsao_chegada IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: informe a previsão de chegada.';
  END IF;
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: inclua ao menos um item.';
  END IF;
  IF jsonb_array_length(p_itens) > 50 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: o pedido aceita no máximo 50 itens.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_leads f
    WHERE f.id = p_fornecedor_id
      AND f.empresa_id = p_empresa_id
      AND COALESCE(f.ativo, true)
      AND f.papeis @> ARRAY['fornecedor']::text[]
  ) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: fornecedor não encontrado nesta empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_leads c
    WHERE c.id = p_comprador_pessoa_id
      AND c.empresa_id = p_empresa_id
      AND COALESCE(c.ativo, true)
      AND c.papeis @> ARRAY['funcionario']::text[]
  ) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: comprador não encontrado em Pessoas (papel Funcionário).';
  END IF;

  DROP TABLE IF EXISTS tmp_p02r1_itens;
  CREATE TEMP TABLE tmp_p02r1_itens (
    sku_id uuid PRIMARY KEY,
    descricao text NOT NULL,
    quantidade numeric(14,4) NOT NULL,
    unidade text NOT NULL,
    preco_unitario numeric(14,4) NOT NULL
  ) ON COMMIT DROP;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_itens)
  LOOP
    v_sku_id := NULLIF(v_item->>'sku_id', '')::uuid;
    v_qtd := NULLIF(v_item->>'quantidade', '')::numeric;
    v_preco := NULLIF(v_item->>'preco_unitario', '')::numeric;
    IF v_sku_id IS NULL THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: item sem SKU.';
    END IF;
    IF v_qtd IS NULL OR v_qtd <= 0 THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: quantidade deve ser maior que zero.';
    END IF;
    IF v_preco IS NULL OR v_preco < 0 THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe o preço unitário de cada item.';
    END IF;
    IF round(v_qtd, 4) <> v_qtd OR round(v_preco, 4) <> v_preco THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: quantidade e preço aceitam no máximo 4 casas decimais.';
    END IF;

    SELECT
      sk.id,
      sk.codigo,
      sk.nome,
      sk.unidade_estoque,
      sk.unidade_compra,
      sk.ativo,
      sk.controla_estoque
      INTO v_sku
    FROM public.cad_skus sk
    WHERE sk.id = v_sku_id
      AND sk.empresa_id = p_empresa_id;

    IF NOT FOUND OR v_sku.ativo IS NOT TRUE OR v_sku.controla_estoque IS NOT TRUE THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: SKU inválido ou inativo nesta empresa.';
    END IF;

    v_um_estoque := upper(btrim(COALESCE(v_sku.unidade_estoque, '')));
    v_um_compra := upper(btrim(COALESCE(NULLIF(btrim(v_sku.unidade_compra), ''), v_sku.unidade_estoque, '')));
    v_unidade := upper(btrim(COALESCE(NULLIF(v_item->>'unidade', ''), v_um_compra)));
    IF v_unidade IS DISTINCT FROM v_um_compra THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: unidade de compra divergente do cadastro do SKU %.', v_sku.codigo;
    END IF;
    IF v_um_compra = '' OR v_um_estoque = '' THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: SKU % sem unidade cadastrada.', v_sku.codigo;
    END IF;

    IF v_um_compra = v_um_estoque THEN
      v_fator := 1;
    ELSE
      SELECT c.fator_conversao
        INTO v_fator
      FROM public.cad_sku_unidade_conversao c
      WHERE c.empresa_id = p_empresa_id
        AND c.sku_id = v_sku_id
        AND upper(btrim(c.unidade_origem)) = v_um_compra
        AND upper(btrim(c.unidade_destino)) = v_um_estoque
      LIMIT 1;
      IF v_fator IS NULL THEN
        SELECT c.fator_conversao
          INTO v_fator
        FROM public.cad_sku_unidade_conversao c
        WHERE c.empresa_id = p_empresa_id
          AND c.sku_id IS NULL
          AND upper(btrim(c.unidade_origem)) = v_um_compra
          AND upper(btrim(c.unidade_destino)) = v_um_estoque
        LIMIT 1;
      END IF;
      IF v_fator IS NULL OR v_fator <= 0 THEN
        RAISE EXCEPTION 'PARAMETRO_INVALIDO: conversão de unidade ausente para o SKU %.', v_sku.codigo;
      END IF;
    END IF;

    INSERT INTO tmp_p02r1_itens (sku_id, descricao, quantidade, unidade, preco_unitario)
    VALUES (
      v_sku_id,
      v_sku.codigo || ' — ' || v_sku.nome,
      round(v_qtd, 4),
      v_um_compra,
      round(v_preco, 4)
    );
  END LOOP;

  SELECT COALESCE(SUM(quantidade * preco_unitario), 0)::numeric(14,4)
    INTO v_valor
  FROM tmp_p02r1_itens;

  SELECT
    cfg.aprovacao_ativa,
    cfg.nivel1_teto,
    cfg.nivel2_grupo_id,
    cfg.nivel2_a_partir
    INTO v_cfg
  FROM public.com_config cfg
  WHERE cfg.empresa_id = p_empresa_id;

  v_niveis := public.com_niveis_aprovacao_pedido(
    COALESCE(v_cfg.aprovacao_ativa, false),
    v_cfg.nivel1_teto,
    v_cfg.nivel2_grupo_id,
    v_cfg.nivel2_a_partir,
    v_valor
  );
  v_status := CASE WHEN v_niveis = 0 THEN 'aprovado' ELSE 'aguardando_aprovacao' END;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_empresa_id::text || ':com_pedidos_numero', 0)
  );

  v_prefixo := 'PC-' || to_char(v_hoje, 'YYYYMMDD') || '-';

  LOOP
    v_tentativa := v_tentativa + 1;
    SELECT COALESCE(COUNT(*), 0) + 1
      INTO v_seq
    FROM public.com_pedidos p
    WHERE p.empresa_id = p_empresa_id
      AND p.numero ILIKE v_prefixo || '%';
    v_numero := v_prefixo || lpad(v_seq::text, 4, '0');

    BEGIN
      INSERT INTO public.com_pedidos (
        empresa_id,
        numero,
        fornecedor_id,
        comprador_pessoa_id,
        previsao_chegada,
        tipo,
        status,
        valor_total,
        origem,
        criador_usuario_id
      ) VALUES (
        p_empresa_id,
        v_numero,
        p_fornecedor_id,
        p_comprador_pessoa_id,
        p_previsao_chegada,
        p_tipo,
        v_status,
        v_valor,
        'direto',
        v_usuario_id
      )
      RETURNING id INTO v_pedido_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        IF v_tentativa >= 8 THEN
          RAISE EXCEPTION 'FALHA_NUMERACAO: não foi possível reservar o número do pedido.';
        END IF;
    END;
  END LOOP;

  INSERT INTO public.com_pedido_itens (
    empresa_id, pedido_id, sku_id, descricao, quantidade, unidade, preco_unitario
  )
  SELECT
    p_empresa_id,
    v_pedido_id,
    t.sku_id,
    t.descricao,
    t.quantidade,
    t.unidade,
    t.preco_unitario
  FROM tmp_p02r1_itens t;

  INSERT INTO public.com_pedido_reposicao_idempotencia (empresa_id, chave, pedido_id, usuario_id)
  VALUES (p_empresa_id, p_chave, v_pedido_id, v_usuario_id);

  BEGIN
    PERFORM public.com_espelhar_funil_pedido(v_pedido_id);
  EXCEPTION
    WHEN OTHERS THEN
      v_funil_ok := false;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'id', v_pedido_id,
    'numero', v_numero,
    'status', v_status,
    'valor_total', v_valor,
    'funil_ok', v_funil_ok
  );
END;
$$;

COMMENT ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) IS
  'Gera um único pedido de reposição de forma atômica. SECURITY INVOKER. Idempotente pela chave de confirmação.';

REVOKE ALL ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) TO authenticated;
