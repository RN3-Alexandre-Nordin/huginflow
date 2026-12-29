-- M01: separa administração e consulta dos dashboards configuráveis.
-- Administração permanece nas policies/RPCs de configuração (P06/P07).
-- Consulta: usuário ativo da empresa, dashboard associado, addons e permissões por KPI.
-- SECURITY INVOKER. Sem service_role. Não altera fórmulas.

CREATE OR REPLACE FUNCTION public.dash_addon_ativo(p_empresa_id uuid, p_addon text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.empresa_addons ea
    JOIN public.addon_registry ar
      ON ar.codigo = ea.addon_codigo
     AND ar.ativo
    WHERE ea.empresa_id = p_empresa_id
      AND ea.addon_codigo = p_addon
      AND ea.enabled
      AND ea.commercial_status IN ('active', 'trial', 'courtesy')
      AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
      AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
  );
$$;

REVOKE ALL ON FUNCTION public.dash_addon_ativo(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_addon_ativo(uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.dash_addon_ativo(uuid, text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.dash_addon_ativo(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_kpi_autorizado(p_codigo text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_id uuid;
  v_codigo text := upper(btrim(COALESCE(p_codigo, '')));
BEGIN
  v_empresa_id := public.current_empresa_id();
  IF v_empresa_id IS NULL THEN
    RETURN false;
  END IF;

  IF v_codigo IN ('EST-01', 'EST-02', 'EST-03', 'EST-04') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'estoque')
      AND (
        public.check_permission('estoque_requisicoes', 'view')
        OR public.check_permission('estoque', 'view')
      );
  END IF;

  IF v_codigo = 'EST-05' THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'estoque')
      AND public.check_permission('estoque', 'view')
      AND public.check_permission('skus', 'view');
  END IF;

  IF v_codigo IN ('COM-01', 'COM-02', 'COM-04') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'compras')
      AND public.check_permission('compras_pedidos', 'view')
      AND public.check_permission('leads', 'view');
  END IF;

  IF v_codigo IN ('COM-03', 'COM-14') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'compras')
      AND public.dash_addon_ativo(v_empresa_id, 'estoque')
      AND public.check_permission('compras_relatorios', 'view')
      AND public.check_permission('skus', 'view')
      AND public.check_permission('estoque', 'view')
      AND public.check_permission('compras_pedidos', 'view')
      AND public.check_permission('leads', 'view')
      AND (
        public.check_permission('compras', 'view')
        OR public.check_permission('compras_config', 'view')
        OR public.check_permission('compras_notas', 'view')
      );
  END IF;

  IF v_codigo IN ('EST-06', 'EST-07', 'EST-08', 'EST-09', 'EST-10', 'EST-11', 'EST-12', 'EST-13', 'EST-14', 'EST-15') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'estoque')
      AND public.check_permission('skus', 'view')
      AND (
        public.check_permission('estoque_relatorios', 'view')
        OR public.check_permission('estoque', 'view')
      );
  END IF;

  IF v_codigo = 'COM-13' THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'compras')
      AND public.dash_addon_ativo(v_empresa_id, 'estoque')
      AND public.check_permission('compras_relatorios', 'view')
      AND public.check_permission('skus', 'view');
  END IF;

  IF v_codigo = 'COM-15' THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'compras')
      AND public.check_permission('compras_relatorios', 'view')
      AND (
        public.check_permission('compras_pedidos', 'view')
        OR public.check_permission('compras_conferencia', 'view')
      );
  END IF;

  IF v_codigo = 'COM-16' THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'compras')
      AND public.check_permission('compras_relatorios', 'view')
      AND public.check_permission('compras_pedidos', 'view');
  END IF;

  IF v_codigo IN ('COM-05', 'COM-06', 'COM-07', 'COM-08', 'COM-09', 'COM-10', 'COM-11', 'COM-12') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'compras')
      AND public.check_permission('compras_relatorios', 'view');
  END IF;

  IF v_codigo IN ('WF-01', 'WF-02', 'WF-03', 'WF-04', 'WF-05', 'WF-06', 'WF-07', 'WF-08', 'WF-09', 'WF-10', 'WF-11') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'workflow')
      AND public.check_permission('relatorios', 'view');
  END IF;

  IF v_codigo IN ('OMN-01', 'OMN-02', 'OMN-03', 'OMN-04', 'OMN-05', 'OMN-06', 'OMN-07', 'OMN-08', 'OMN-10', 'OMN-11') THEN
    RETURN public.dash_addon_ativo(v_empresa_id, 'omni')
      AND public.check_permission('relatorios', 'view');
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.dash_kpi_autorizado(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_kpi_autorizado(text) FROM anon;
REVOKE ALL ON FUNCTION public.dash_kpi_autorizado(text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.dash_kpi_autorizado(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.dash_validar_consulta_dashboard(
  p_dashboard_id uuid,
  p_codigos text[],
  p_familia_ids uuid[],
  p_familia_aplica boolean
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_id uuid;
  v_usuario_id uuid;
  v_role text;
  v_dash record;
  v_codigo text;
  v_dash_codigos text[] := ARRAY[]::text[];
  v_item jsonb;
BEGIN
  SELECT u.empresa_id, u.id, u.role_global
    INTO v_empresa_id, v_usuario_id, v_role
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid()
    AND COALESCE(u.ativo, true) = true;

  IF v_empresa_id IS NULL OR v_usuario_id IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF v_role = 'superadmin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não disponível para esta sessão.';
  END IF;

  IF p_dashboard_id IS NULL THEN
    IF v_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: dashboard associado obrigatório para esta consulta.';
    END IF;
    RETURN;
  END IF;

  SELECT c.id, c.empresa_id, c.ativo, c.componentes, c.familias_modo, c.familia_ids
    INTO v_dash
  FROM public.dash_configuracoes c
  WHERE c.id = p_dashboard_id
    AND c.empresa_id = v_empresa_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não encontrado nesta empresa.';
  END IF;

  IF v_dash.ativo IS NOT TRUE THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard inativo não pode ser consultado.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.dash_usuario_configuracoes a
    WHERE a.empresa_id = v_empresa_id
      AND a.usuario_id = v_usuario_id
      AND a.dashboard_id = p_dashboard_id
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não associado a este usuário.';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(v_dash.componentes, '[]'::jsonb))
  LOOP
    v_codigo := upper(btrim(COALESCE(v_item ->> 'codigo', '')));
    IF v_codigo <> '' AND NOT (v_codigo = ANY (v_dash_codigos)) THEN
      v_dash_codigos := array_append(v_dash_codigos, v_codigo);
    END IF;
  END LOOP;

  IF p_codigos IS NULL OR COALESCE(array_length(p_codigos, 1), 0) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe ao menos um componente do dashboard.';
  END IF;

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    v_codigo := upper(btrim(COALESCE(v_codigo, '')));
    IF NOT (v_codigo = ANY (v_dash_codigos)) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente incompatível com o dashboard associado.';
    END IF;
    IF NOT public.dash_kpi_autorizado(v_codigo) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente não autorizado para esta consulta.';
    END IF;
  END LOOP;

  IF p_familia_aplica THEN
    IF COALESCE(v_dash.familias_modo, 'todas') = 'todas' THEN
      IF p_familia_ids IS NOT NULL THEN
        RAISE EXCEPTION 'PARAMETRO_INVALIDO: família incompatível com o recorte do dashboard.';
      END IF;
    ELSE
      IF p_familia_ids IS NULL
         OR public.dash_normalizar_familia_ids(p_familia_ids) IS DISTINCT FROM public.dash_normalizar_familia_ids(v_dash.familia_ids) THEN
        RAISE EXCEPTION 'PARAMETRO_INVALIDO: família incompatível com o recorte do dashboard.';
      END IF;
    END IF;
  ELSIF p_familia_ids IS NOT NULL THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: família incompatível com o recorte do dashboard.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.dash_validar_consulta_dashboard(uuid, text[], uuid[], boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dash_validar_consulta_dashboard(uuid, text[], uuid[], boolean) FROM anon;
REVOKE ALL ON FUNCTION public.dash_validar_consulta_dashboard(uuid, text[], uuid[], boolean) FROM service_role;
GRANT EXECUTE ON FUNCTION public.dash_validar_consulta_dashboard(uuid, text[], uuid[], boolean) TO authenticated;


DROP FUNCTION IF EXISTS public.est_rpc_dashboard_suprimentos(text);
DROP FUNCTION IF EXISTS public.est_rpc_dashboard_suprimentos(text, uuid[]);

CREATE OR REPLACE FUNCTION public.est_rpc_dashboard_suprimentos(p_periodo text DEFAULT 'hoje', p_familia_ids uuid[] DEFAULT NULL, p_codigos text[] DEFAULT NULL, p_dashboard_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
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
  v_codigos text[] := ARRAY[]::text[];
  v_codigo text;
  v_kpis jsonb := '{}'::jsonb;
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

  IF v_role = 'superadmin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não disponível para esta sessão.';
  END IF;


  IF p_familia_ids IS NOT NULL THEN
    v_familia_ids := public.dash_normalizar_familia_ids(p_familia_ids);
    IF NOT public.dash_familias_ativas_da_empresa(v_empresa_id, v_familia_ids) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa.';
    END IF;
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND p_dashboard_id IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard associado obrigatório para esta consulta.';
  END IF;

  IF p_codigos IS NULL THEN
    IF p_dashboard_id IS NOT NULL OR v_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe ao menos um componente de Suprimentos.';
    END IF;
    v_codigos := ARRAY['EST-01','EST-02','EST-03','EST-04','EST-05','COM-01','COM-02','COM-03','COM-04'];
  ELSE
    FOREACH v_codigo IN ARRAY p_codigos LOOP
      v_codigo := upper(btrim(COALESCE(v_codigo, '')));
      IF v_codigo NOT IN ('EST-01','EST-02','EST-03','EST-04','EST-05','COM-01','COM-02','COM-03','COM-04') THEN
        RAISE EXCEPTION 'PARAMETRO_INVALIDO: componente de Suprimentos não autorizado.';
      END IF;
      IF NOT (v_codigo = ANY (v_codigos)) THEN
        v_codigos := array_append(v_codigos, v_codigo);
      END IF;
    END LOOP;
  END IF;

  PERFORM public.dash_validar_consulta_dashboard(
    p_dashboard_id,
    v_codigos,
    p_familia_ids,
    true
  );

  FOREACH v_codigo IN ARRAY v_codigos LOOP
    IF NOT public.dash_kpi_autorizado(v_codigo) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente não autorizado para esta consulta.';
    END IF;
  END LOOP;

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

  IF ('EST-01' = ANY (v_codigos) OR 'EST-02' = ANY (v_codigos) OR 'EST-03' = ANY (v_codigos) OR 'EST-04' = ANY (v_codigos)) AND v_familia_ids IS NULL THEN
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
  ELSIF ('EST-01' = ANY (v_codigos) OR 'EST-02' = ANY (v_codigos) OR 'EST-03' = ANY (v_codigos) OR 'EST-04' = ANY (v_codigos)) THEN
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

  IF ('COM-01' = ANY (v_codigos) OR 'COM-02' = ANY (v_codigos) OR 'COM-04' = ANY (v_codigos)) AND v_familia_ids IS NULL THEN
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
  ELSIF ('COM-01' = ANY (v_codigos) OR 'COM-02' = ANY (v_codigos) OR 'COM-04' = ANY (v_codigos)) THEN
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

  IF 'EST-05' = ANY (v_codigos) AND v_familia_ids IS NULL THEN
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
  ELSIF 'EST-05' = ANY (v_codigos) THEN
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

  IF 'COM-03' = ANY (v_codigos) AND v_familia_ids IS NULL THEN
    v_p02 := public.com_rpc_necessidade_compras(
      v_empresa_id,
      jsonb_build_object('limit', 1, 'offset', 0)
    );
  ELSIF 'COM-03' = ANY (v_codigos) THEN
    v_p02 := public.com_rpc_necessidade_compras(
      v_empresa_id,
      jsonb_build_object(
        'limit', 1,
        'offset', 0,
        'familia_ids', to_jsonb(v_familia_ids)
      )
    );
  END IF;

  IF 'COM-03' = ANY (v_codigos) THEN
    v_comprar_hoje := COALESCE((v_p02 -> 'resumo' ->> 'comprar')::int, 0);
    v_classes_abc_vazias := COALESCE((v_p02 -> 'resumo' ->> 'classes_abc_vazias')::boolean, false);
  END IF;

  IF 'EST-01' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('requisicoes_aguardando_separacao', v_aguardando);
  END IF;
  IF 'EST-02' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('requisicoes_em_separacao', v_em_separacao);
  END IF;
  IF 'EST-03' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('requisicoes_atendidas_parcialmente', v_parciais);
  END IF;
  IF 'EST-04' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('requisicoes_finalizadas', v_finalizadas);
  END IF;
  IF 'COM-01' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('pedidos_em_aberto', v_pedidos_abertos);
  END IF;
  IF 'COM-02' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('pedidos_atrasados', v_pedidos_atrasados);
  END IF;
  IF 'EST-05' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('skus_abaixo_safety_stock', v_skus_abaixo_minimo);
  END IF;
  IF 'COM-03' = ANY (v_codigos) THEN
    v_kpis := v_kpis || jsonb_build_object('skus_comprar_hoje', v_comprar_hoje);
  END IF;

  RETURN jsonb_build_object(
    'periodo', v_periodo,
    'hoje', v_hoje,
    'inicio', v_inicio,
    'fim', v_fim,
    'kpis', v_kpis,
    'classes_abc_vazias', v_classes_abc_vazias,
    'previsoes', CASE WHEN 'COM-04' = ANY (v_codigos) THEN v_previsoes ELSE '[]'::jsonb END,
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
$function$
;

REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[], text[], uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[], text[], uuid) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[], text[], uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_dashboard_suprimentos(text, uuid[], text[], uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb);
CREATE OR REPLACE FUNCTION public.est_rpc_dashboard_estoque(p_periodo text DEFAULT 'hoje'::text, p_codigos text[] DEFAULT NULL::text[], p_familia_ids uuid[] DEFAULT NULL::uuid[], p_formatos jsonb DEFAULT '{}'::jsonb, p_dashboard_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
  v_periodo text := lower(btrim(COALESCE(p_periodo, 'hoje')));
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_inicio date;
  v_fim date;
  v_inicio_ts timestamptz;
  v_fim_ts timestamptz;
  v_dias int;
  v_familia_ids uuid[] := NULL;
  v_codigos text[] := ARRAY[]::text[];
  v_codigo text;
  v_formato text;
  v_componentes jsonb := '{}'::jsonb;
  v_valor numeric;
  v_lista jsonb;
  v_lista_doh jsonb;
  v_media numeric;
  v_amostra int;
  v_dias_corte int := 60;
  v_validade_dias int := 30;
  v_limite int := 10;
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

  IF v_role = 'superadmin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não disponível para esta sessão.';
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

  IF NOT (
    public.check_permission('estoque_relatorios', 'view')
    OR public.check_permission('estoque', 'view')
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de estoque.';
  END IF;

  IF NOT public.check_permission('skus', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar SKUs.';
  END IF;

  IF p_codigos IS NULL OR COALESCE(array_length(p_codigos, 1), 0) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe ao menos um componente de Estoque.';
  END IF;

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    v_codigo := upper(btrim(COALESCE(v_codigo, '')));
    IF v_codigo NOT IN (
      'EST-06', 'EST-07', 'EST-08', 'EST-09', 'EST-10',
      'EST-11', 'EST-12', 'EST-13', 'EST-14', 'EST-15'
    ) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: componente de Estoque não autorizado.';
    END IF;
    IF NOT (v_codigo = ANY (v_codigos)) THEN
      v_codigos := array_append(v_codigos, v_codigo);
    END IF;
  END LOOP;

  IF p_familia_ids IS NOT NULL THEN
    v_familia_ids := public.dash_normalizar_familia_ids(p_familia_ids);
    IF NOT public.dash_familias_ativas_da_empresa(v_empresa_id, v_familia_ids) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa.';
    END IF;
  END IF;

  PERFORM public.dash_validar_consulta_dashboard(p_dashboard_id, p_codigos, p_familia_ids, true);

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    IF NOT public.dash_kpi_autorizado(upper(btrim(COALESCE(v_codigo, '')))) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente não autorizado para esta consulta.';
    END IF;
  END LOOP;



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

  -- Mesma conversão de datas do relatório legado quando o filtro é date.
  v_inicio_ts := v_inicio::timestamptz;
  v_fim_ts := ((v_fim + 1)::timestamptz) - interval '1 millisecond';
  v_dias := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_fim_ts - v_inicio_ts)) / 86400.0)::int);

  IF 'EST-06' = ANY (v_codigos) THEN
    SELECT ROUND(COALESCE(SUM(ROUND((s.quantidade * COALESCE(sk.preco_custo, 0))::numeric, 2)), 0), 2)
      INTO v_valor
    FROM public.est_saldos s
    JOIN public.cad_skus sk ON sk.id = s.sku_id AND sk.empresa_id = s.empresa_id
    JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
    WHERE s.empresa_id = v_empresa_id
      AND s.quantidade > 0
      AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids));

    v_componentes := v_componentes || jsonb_build_object(
      'EST-06', jsonb_build_object(
        'tipo', 'indicador',
        'valor', v_valor,
        'fonte', 'valor-estoque',
        'criterio', 'custo_cadastrado',
        'so_com_saldo', true
      )
    );
  END IF;

  IF 'EST-07' = ANY (v_codigos) OR 'EST-08' = ANY (v_codigos) THEN
    WITH consumo AS (
      SELECT
        m.sku_id,
        sk.codigo AS sku_codigo,
        sk.nome AS sku_nome,
        COALESCE(sk.unidade_estoque, '') AS unidade_estoque,
        CASE WHEN f.id IS NULL THEN '' ELSE f.codigo || ' · ' || f.nome END AS familia,
        COALESCE(sk.preco_custo, 0)::numeric AS preco_custo,
        SUM(m.quantidade)::numeric AS consumo
      FROM public.est_movimentos m
      JOIN public.cad_skus sk ON sk.id = m.sku_id AND sk.empresa_id = m.empresa_id
      LEFT JOIN public.cad_sku_familias f ON f.id = sk.familia_id AND f.empresa_id = sk.empresa_id
      WHERE m.empresa_id = v_empresa_id
        AND m.tipo = 'saida'
        AND m.movimento_em >= v_inicio_ts
        AND m.movimento_em <= v_fim_ts
        AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
      GROUP BY m.sku_id, sk.codigo, sk.nome, sk.unidade_estoque, f.id, f.codigo, f.nome, sk.preco_custo
    ),
    saldos AS (
      SELECT s.sku_id, SUM(s.quantidade)::numeric AS saldo
      FROM public.est_saldos s
      WHERE s.empresa_id = v_empresa_id
      GROUP BY s.sku_id
    ),
    base AS (
      SELECT
        c.sku_codigo,
        c.sku_nome,
        c.familia,
        c.unidade_estoque,
        COALESCE(s.saldo, 0) AS saldo,
        ROUND(c.consumo, 3) AS consumo,
        ROUND(c.consumo / v_dias, 3) AS consumo_dia,
        CASE WHEN c.consumo / v_dias > 0
          THEN ROUND((COALESCE(s.saldo, 0) / (c.consumo / v_dias))::numeric, 1)
          ELSE NULL END AS doh,
        ROUND(c.consumo * c.preco_custo, 2) AS valor_consumo
      FROM consumo c
      LEFT JOIN saldos s ON s.sku_id = c.sku_id
    )
    SELECT
      COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.consumo DESC, p.sku_codigo)
        FROM (
          SELECT sku_codigo, sku_nome, familia, unidade_estoque, saldo, consumo, consumo_dia, valor_consumo
          FROM base
          ORDER BY consumo DESC, sku_codigo
          LIMIT v_limite
        ) p
      ), '[]'::jsonb),
      COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.doh ASC NULLS LAST, p.sku_codigo)
        FROM (
          SELECT sku_codigo, sku_nome, familia, unidade_estoque, saldo, consumo_dia, doh
          FROM base
          ORDER BY doh ASC NULLS LAST, sku_codigo
          LIMIT v_limite
        ) p
      ), '[]'::jsonb)
    INTO v_lista, v_lista_doh;

    IF 'EST-07' = ANY (v_codigos) THEN
      v_componentes := v_componentes || jsonb_build_object(
        'EST-07', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'consumo-doh',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'dias', v_dias
        )
      );
    END IF;

    IF 'EST-08' = ANY (v_codigos) THEN
      v_componentes := v_componentes || jsonb_build_object(
        'EST-08', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista_doh,
          'limiteRegistros', v_limite,
          'fonte', 'consumo-doh',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'dias', v_dias
        )
      );
    END IF;
  END IF;

  IF 'EST-09' = ANY (v_codigos) THEN
    WITH ultima_saida AS (
      SELECT m.sku_id, m.local_id, MAX(m.movimento_em) AS ultima
      FROM public.est_movimentos m
      WHERE m.empresa_id = v_empresa_id
        AND m.tipo = 'saida'
      GROUP BY m.sku_id, m.local_id
    ),
    base AS (
      SELECT
        sk.codigo AS sku_codigo,
        sk.nome AS sku_nome,
        COALESCE(sk.unidade_estoque, '') AS unidade_estoque,
        CASE WHEN f.id IS NULL THEN '' ELSE f.codigo || ' · ' || f.nome END AS familia,
        loc.codigo || ' · ' || loc.nome AS local,
        s.quantidade,
        ROUND((s.quantidade * COALESCE(sk.preco_custo, 0))::numeric, 2) AS valor,
        CASE WHEN u.ultima IS NULL THEN 'nunca' ELSE to_char(u.ultima AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') END AS ultima_saida,
        CASE WHEN u.ultima IS NULL THEN NULL
          ELSE FLOOR(EXTRACT(EPOCH FROM (now() - u.ultima)) / 86400)::int END AS dias_num
      FROM public.est_saldos s
      JOIN public.cad_skus sk ON sk.id = s.sku_id AND sk.empresa_id = s.empresa_id
      JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
      LEFT JOIN public.cad_sku_familias f ON f.id = sk.familia_id AND f.empresa_id = sk.empresa_id
      LEFT JOIN ultima_saida u ON u.sku_id = s.sku_id AND u.local_id = s.local_id
      WHERE s.empresa_id = v_empresa_id
        AND s.quantidade > 0
        AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        AND (u.ultima IS NULL OR u.ultima < (now() - (v_dias_corte || ' days')::interval))
    )
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.valor DESC, p.sku_codigo)
      FROM (
        SELECT
          sku_codigo, sku_nome, familia, unidade_estoque, local, quantidade, valor, ultima_saida,
          COALESCE(dias_num::text, '∞') AS dias
        FROM base
        ORDER BY valor DESC, sku_codigo
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'EST-09', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'estoque-sem-movimento',
        'dias_sem_movimento', v_dias_corte
      )
    );
  END IF;

  IF 'EST-10' = ANY (v_codigos) THEN
    v_formato := lower(btrim(COALESCE(p_formatos ->> 'EST-10', 'card')));
    IF v_formato NOT IN ('card', 'tabela') THEN
      v_formato := 'card';
    END IF;

    SELECT ROUND(COALESCE(SUM(ROUND((s.quantidade * COALESCE(sk.preco_custo, 0))::numeric, 2)), 0), 2)
      INTO v_valor
    FROM public.est_saldos_poder_terceiros s
    JOIN public.cad_skus sk ON sk.id = s.sku_id AND sk.empresa_id = s.empresa_id
    WHERE s.empresa_id = v_empresa_id
      AND s.quantidade > 0
      AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids));

    IF v_formato = 'tabela' THEN
      WITH base AS (
        SELECT
          COALESCE(p.nome, '') AS terceiro,
          sk.codigo AS sku_codigo,
          sk.nome AS sku_nome,
          COALESCE(sk.unidade_estoque, '') AS unidade_estoque,
          CASE WHEN f.id IS NULL THEN '' ELSE f.codigo || ' · ' || f.nome END AS familia,
          s.quantidade,
          ROUND((s.quantidade * COALESCE(sk.preco_custo, 0))::numeric, 2) AS valor
        FROM public.est_saldos_poder_terceiros s
        JOIN public.cad_skus sk ON sk.id = s.sku_id AND sk.empresa_id = s.empresa_id
        LEFT JOIN public.crm_leads p ON p.id = s.pessoa_id AND p.empresa_id = s.empresa_id
        LEFT JOIN public.cad_sku_familias f ON f.id = sk.familia_id AND f.empresa_id = sk.empresa_id
        WHERE s.empresa_id = v_empresa_id
          AND s.quantidade > 0
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
      )
      SELECT COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.valor DESC, p.terceiro, p.sku_codigo)
        FROM (
          SELECT * FROM base
          ORDER BY valor DESC, terceiro, sku_codigo
          LIMIT v_limite
        ) p
      ), '[]'::jsonb)
      INTO v_lista;

      v_componentes := v_componentes || jsonb_build_object(
        'EST-10', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'poder-terceiros',
          'total_valor', v_valor
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'EST-10', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'poder-terceiros',
          'criterio', 'custo_cadastrado'
        )
      );
    END IF;
  END IF;

  IF 'EST-11' = ANY (v_codigos) OR 'EST-12' = ANY (v_codigos) THEN
    WITH primeira_baixa AS (
      SELECT m.requisicao_id, MIN(m.movimento_em) AS primeira
      FROM public.est_movimentos m
      WHERE m.empresa_id = v_empresa_id
        AND m.origem = 'requisicao'
        AND m.requisicao_id IS NOT NULL
      GROUP BY m.requisicao_id
    ),
    base AS (
      SELECT
        r.id,
        CASE WHEN r.aprovado_em IS NULL THEN NULL
          ELSE ROUND((EXTRACT(EPOCH FROM (r.aprovado_em - r.created_at)) / 3600.0)::numeric, 1) END AS horas_aprovacao,
        CASE WHEN pb.primeira IS NULL THEN NULL
          ELSE ROUND((EXTRACT(EPOCH FROM (pb.primeira - r.created_at)) / 3600.0)::numeric, 1) END AS horas_primeira_baixa
      FROM public.est_requisicoes r
      LEFT JOIN primeira_baixa pb ON pb.requisicao_id = r.id
      WHERE r.empresa_id = v_empresa_id
        AND r.created_at >= v_inicio_ts
        AND r.created_at <= v_fim_ts
        AND (
          v_familia_ids IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.est_requisicao_itens i
            JOIN public.cad_skus sk
              ON sk.id = i.sku_id
             AND sk.empresa_id = i.empresa_id
            WHERE i.requisicao_id = r.id
              AND i.empresa_id = v_empresa_id
              AND sk.familia_id = ANY (v_familia_ids)
          )
        )
    )
    SELECT
      ROUND(AVG(horas_aprovacao) FILTER (WHERE horas_aprovacao IS NOT NULL), 1),
      COUNT(*) FILTER (WHERE horas_aprovacao IS NOT NULL)::int,
      ROUND(AVG(horas_primeira_baixa) FILTER (WHERE horas_primeira_baixa IS NOT NULL), 1),
      COUNT(*) FILTER (WHERE horas_primeira_baixa IS NOT NULL)::int
    INTO v_media, v_amostra, v_valor, v_dias_corte
    FROM base;

    -- v_dias_corte reutilizado temporariamente como amostra da primeira baixa; restaura o corte.
    IF 'EST-11' = ANY (v_codigos) THEN
      v_componentes := v_componentes || jsonb_build_object(
        'EST-11', jsonb_build_object(
          'tipo', 'indicador',
          'valor', COALESCE(v_media, 0),
          'amostra', COALESCE(v_amostra, 0),
          'fonte', 'lead-time-req',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'unidade', 'horas'
        )
      );
    END IF;

    IF 'EST-12' = ANY (v_codigos) THEN
      v_componentes := v_componentes || jsonb_build_object(
        'EST-12', jsonb_build_object(
          'tipo', 'indicador',
          'valor', COALESCE(v_valor, 0),
          'amostra', COALESCE(v_dias_corte, 0),
          'fonte', 'lead-time-req',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'unidade', 'horas'
        )
      );
    END IF;

    v_dias_corte := 60;
  END IF;

  IF 'EST-13' = ANY (v_codigos) THEN
    v_formato := lower(btrim(COALESCE(p_formatos ->> 'EST-13', 'card')));
    IF v_formato NOT IN ('card', 'tabela') THEN
      v_formato := 'card';
    END IF;

    SELECT ROUND(COALESCE(SUM(ROUND((m.quantidade * COALESCE(sk.preco_custo, 0))::numeric, 2)), 0), 2)
      INTO v_valor
    FROM public.est_movimentos m
    JOIN public.cad_skus sk ON sk.id = m.sku_id AND sk.empresa_id = m.empresa_id
    WHERE m.empresa_id = v_empresa_id
      AND m.tipo = 'ajuste'
      AND m.movimento_em >= v_inicio_ts
      AND m.movimento_em <= v_fim_ts
      AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids));

    IF v_formato = 'tabela' THEN
      WITH base AS (
        SELECT
          to_char(m.movimento_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS movimento_em,
          sk.codigo AS sku_codigo,
          COALESCE(sk.unidade_estoque, '') AS unidade_estoque,
          CASE WHEN f.id IS NULL THEN '' ELSE f.codigo || ' · ' || f.nome END AS familia,
          loc.codigo || ' · ' || loc.nome AS local,
          COALESCE(m.ajuste_sinal, '') AS sinal,
          m.quantidade,
          ROUND((m.quantidade * COALESCE(sk.preco_custo, 0))::numeric, 2) AS valor,
          COALESCE(m.motivo, '') AS motivo
        FROM public.est_movimentos m
        JOIN public.cad_skus sk ON sk.id = m.sku_id AND sk.empresa_id = m.empresa_id
        JOIN public.cad_locais_estoque loc ON loc.id = m.local_id AND loc.empresa_id = m.empresa_id
        LEFT JOIN public.cad_sku_familias f ON f.id = sk.familia_id AND f.empresa_id = sk.empresa_id
        WHERE m.empresa_id = v_empresa_id
          AND m.tipo = 'ajuste'
          AND m.movimento_em >= v_inicio_ts
          AND m.movimento_em <= v_fim_ts
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
      )
      SELECT COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.movimento_em DESC, p.sku_codigo)
        FROM (
          SELECT * FROM base
          ORDER BY movimento_em DESC, sku_codigo
          LIMIT v_limite
        ) p
      ), '[]'::jsonb)
      INTO v_lista;

      v_componentes := v_componentes || jsonb_build_object(
        'EST-13', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'ajustes-shrinkage',
          'criterio', 'valor_movimentado',
          'total_valor', v_valor,
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'EST-13', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'ajustes-shrinkage',
          'criterio', 'valor_movimentado',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim
        )
      );
    END IF;
  END IF;

  IF 'EST-14' = ANY (v_codigos) THEN
    WITH base AS (
      SELECT
        sk.codigo AS sku_codigo,
        sk.nome AS sku_nome,
        COALESCE(sk.unidade_estoque, '') AS unidade_estoque,
        loc.codigo || ' — ' || loc.nome AS local,
        lt.numero_lote,
        lt.data_validade,
        s.quantidade,
        CASE
          WHEN lt.data_validade < v_hoje THEN 'vencido'
          ELSE 'a_vencer'
        END AS status_validade
      FROM public.est_saldos s
      JOIN public.cad_skus sk ON sk.id = s.sku_id AND sk.empresa_id = s.empresa_id
      JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
      JOIN public.est_lotes_produto lt ON lt.id = s.lote_produto_id AND lt.empresa_id = s.empresa_id
      WHERE s.empresa_id = v_empresa_id
        AND s.lote_produto_id IS NOT NULL
        AND s.quantidade > 0
        AND lt.data_validade IS NOT NULL
        AND lt.data_validade <= (v_hoje + v_validade_dias)
        AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
    )
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.data_validade ASC, p.sku_codigo, p.numero_lote)
      FROM (
        SELECT * FROM base
        ORDER BY data_validade ASC, sku_codigo, numero_lote
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'EST-14', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'validade-lotes',
        'validade_a_vencer_dias', v_validade_dias,
        'hoje', v_hoje
      )
    );
  END IF;

  IF 'EST-15' = ANY (v_codigos) THEN
    WITH reqs AS (
      SELECT r.id, r.numero, r.status
      FROM public.est_requisicoes r
      WHERE r.empresa_id = v_empresa_id
        AND r.created_at >= v_inicio_ts
        AND r.created_at <= v_fim_ts
    ),
    base AS (
      SELECT
        rq.numero,
        sk.codigo AS sku_codigo,
        COALESCE(sk.unidade_estoque, '') AS unidade_estoque,
        CASE WHEN f.id IS NULL THEN '' ELSE f.codigo || ' · ' || f.nome END AS familia,
        i.quantidade_pedida AS pedida,
        i.quantidade_atendida AS atendida,
        i.quantidade_pendente AS pendente,
        CASE WHEN i.quantidade_pedida > 0
          THEN ROUND((i.quantidade_atendida / i.quantidade_pedida) * 1000) / 10
          ELSE 0 END AS fill_rate,
        rq.status
      FROM public.est_requisicao_itens i
      JOIN reqs rq ON rq.id = i.requisicao_id
      JOIN public.cad_skus sk ON sk.id = i.sku_id AND sk.empresa_id = i.empresa_id
      LEFT JOIN public.cad_sku_familias f ON f.id = sk.familia_id AND f.empresa_id = sk.empresa_id
      WHERE i.empresa_id = v_empresa_id
        AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
    )
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.fill_rate ASC, p.numero DESC, p.sku_codigo)
      FROM (
        SELECT * FROM base
        ORDER BY fill_rate ASC, numero DESC, sku_codigo
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'EST-15', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'fill-rate-requisicoes',
        'criterio', 'fill_rate_por_sku_requisicao',
        'periodo', v_periodo,
        'inicio', v_inicio,
        'fim', v_fim
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'periodo', v_periodo,
    'hoje', v_hoje,
    'inicio', v_inicio,
    'fim', v_fim,
    'dias', v_dias,
    'parametros', jsonb_build_object(
      'so_com_saldo', true,
      'custo', 'preco_custo_cadastrado',
      'dias_sem_movimento', 60,
      'validade_a_vencer_dias', 30,
      'limite_listagens', 10,
      'ajustes', 'valor_movimentado',
      'fill_rate', 'por_sku_requisicao'
    ),
    'componentes', v_componentes
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb, uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb, uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb);
CREATE OR REPLACE FUNCTION public.com_rpc_dashboard_compras(p_periodo text DEFAULT 'hoje'::text, p_codigos text[] DEFAULT NULL::text[], p_familia_ids uuid[] DEFAULT NULL::uuid[], p_formatos jsonb DEFAULT '{}'::jsonb, p_dashboard_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
  v_periodo text := lower(btrim(COALESCE(p_periodo, 'hoje')));
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_inicio date;
  v_fim date;
  v_familia_ids uuid[] := NULL;
  v_codigos text[] := ARRAY[]::text[];
  v_codigo text;
  v_formato text;
  v_componentes jsonb := '{}'::jsonb;
  v_lista jsonb;
  v_valor numeric;
  v_limite int := 10;
  v_atlas boolean := false;
  v_p02 jsonb;
  v_incompativel text := 'Componente incompatível com a segmentação por famílias: não há recorte monetário confiável do documento.';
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

  IF v_role = 'superadmin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não disponível para esta sessão.';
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

  IF NOT public.check_permission('compras_relatorios', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios de compras.';
  END IF;

  IF p_codigos IS NULL OR COALESCE(array_length(p_codigos, 1), 0) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe ao menos um componente de Compras.';
  END IF;

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    v_codigo := upper(btrim(COALESCE(v_codigo, '')));
    IF v_codigo NOT IN (
      'COM-05', 'COM-06', 'COM-07', 'COM-08', 'COM-09', 'COM-10',
      'COM-11', 'COM-12', 'COM-13', 'COM-14', 'COM-15', 'COM-16'
    ) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: componente de Compras não autorizado.';
    END IF;
    IF NOT (v_codigo = ANY (v_codigos)) THEN
      v_codigos := array_append(v_codigos, v_codigo);
    END IF;
  END LOOP;

  IF p_familia_ids IS NOT NULL THEN
    v_familia_ids := public.dash_normalizar_familia_ids(p_familia_ids);
    IF NOT public.dash_familias_ativas_da_empresa(v_empresa_id, v_familia_ids) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: família inativa, inexistente ou de outra empresa.';
    END IF;
  END IF;

  PERFORM public.dash_validar_consulta_dashboard(p_dashboard_id, p_codigos, p_familia_ids, true);

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    IF NOT public.dash_kpi_autorizado(upper(btrim(COALESCE(v_codigo, '')))) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente não autorizado para esta consulta.';
    END IF;
  END LOOP;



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

  SELECT COALESCE(cfg.planilha_pedido_modelo = 'atlas', false)
    INTO v_atlas
  FROM public.com_config cfg
  WHERE cfg.empresa_id = v_empresa_id;

  IF 'COM-05' = ANY (v_codigos) THEN
    IF v_familia_ids IS NULL THEN
      SELECT COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.tipo)
        FROM (
          SELECT
            CASE p.tipo
              WHEN 'produtivo' THEN 'Material produtivo'
              WHEN 'consumo' THEN 'Consumo'
              WHEN 'servico' THEN 'Serviço'
              ELSE p.tipo
            END AS tipo,
            count(*)::int AS quantidade,
            ROUND(COALESCE(SUM(p.valor_total), 0), 2) AS valor,
            'valor_pedido'::text AS criterio
          FROM public.com_pedidos p
          WHERE p.empresa_id = v_empresa_id
            AND (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
          GROUP BY p.tipo
          ORDER BY 1
          LIMIT v_limite
        ) p
      ), '[]'::jsonb)
      INTO v_lista;
    ELSE
      SELECT COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.tipo)
        FROM (
          SELECT
            CASE p.tipo
              WHEN 'produtivo' THEN 'Material produtivo'
              WHEN 'consumo' THEN 'Consumo'
              WHEN 'servico' THEN 'Serviço'
              ELSE p.tipo
            END AS tipo,
            count(DISTINCT p.id)::int AS quantidade,
            ROUND(COALESCE(SUM(i.quantidade * i.preco_unitario), 0), 2) AS valor,
            'valor_itens_familia'::text AS criterio
          FROM public.com_pedidos p
          JOIN public.com_pedido_itens i
            ON i.pedido_id = p.id
           AND i.empresa_id = p.empresa_id
          JOIN public.cad_skus sk
            ON sk.id = i.sku_id
           AND sk.empresa_id = i.empresa_id
          WHERE p.empresa_id = v_empresa_id
            AND (p.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
            AND sk.familia_id = ANY (v_familia_ids)
          GROUP BY p.tipo
          ORDER BY 1
          LIMIT v_limite
        ) p
      ), '[]'::jsonb)
      INTO v_lista;
    END IF;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-05', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'compras-por-tipo',
        'criterio', CASE WHEN v_familia_ids IS NULL THEN 'valor_pedido' ELSE 'valor_itens_familia' END,
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'COM-06' = ANY (v_codigos) THEN
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.ordem DESC)
      FROM (
        SELECT
          p.id AS pedido_id,
          p.numero AS pedido,
          f.nome AS fornecedor,
          a.nivel,
          COALESCE(u.nome_completo, u.email, '') AS quem,
          CASE a.decisao WHEN 'aprovado' THEN 'Aprovado' ELSE 'Recusado' END AS decisao,
          COALESCE(a.motivo, '') AS motivo,
          to_char(a.decidido_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS quando,
          a.decidido_em AS ordem
        FROM public.com_pedido_aprovacoes a
        JOIN public.com_pedidos p ON p.id = a.pedido_id AND p.empresa_id = a.empresa_id
        JOIN public.crm_leads f ON f.id = p.fornecedor_id AND f.empresa_id = p.empresa_id
        JOIN public.usuarios u ON u.id = a.usuario_id
        WHERE a.empresa_id = v_empresa_id
          AND (a.decidido_em AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
          AND (
            v_familia_ids IS NULL
            OR EXISTS (
              SELECT 1
              FROM public.com_pedido_itens i
              JOIN public.cad_skus sk
                ON sk.id = i.sku_id
               AND sk.empresa_id = i.empresa_id
              WHERE i.pedido_id = p.id
                AND i.empresa_id = p.empresa_id
                AND sk.familia_id = ANY (v_familia_ids)
            )
          )
        ORDER BY a.decidido_em DESC
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-06', jsonb_build_object(
        'tipo', 'lista',
        'registros', (
          SELECT COALESCE(jsonb_agg(elem - 'ordem'), '[]'::jsonb)
          FROM jsonb_array_elements(v_lista) elem
        ),
        'limiteRegistros', v_limite,
        'fonte', 'quem-liberou',
        'criterio', 'decisoes',
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'COM-07' = ANY (v_codigos) THEN
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.ordem DESC)
      FROM (
        SELECT
          p.id AS pedido_id,
          p.numero AS pedido,
          COALESCE(sk.codigo || ' · ', '') || pi.descricao AS item,
          pi.unidade,
          pi.quantidade AS qtd_pedido,
          ri.divergencia_quantidade AS divergencia,
          to_char(r.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS data,
          r.created_at AS ordem
        FROM public.com_recebimento_itens ri
        JOIN public.com_recebimentos r ON r.id = ri.recebimento_id AND r.empresa_id = ri.empresa_id
        JOIN public.com_pedido_itens pi ON pi.id = ri.pedido_item_id AND pi.empresa_id = ri.empresa_id
        JOIN public.com_pedidos p ON p.id = pi.pedido_id AND p.empresa_id = ri.empresa_id
        LEFT JOIN public.cad_skus sk ON sk.id = pi.sku_id AND sk.empresa_id = ri.empresa_id
        WHERE ri.empresa_id = v_empresa_id
          AND COALESCE(ri.divergencia_quantidade, 0) <> 0
          AND (r.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        ORDER BY r.created_at DESC
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-07', jsonb_build_object(
        'tipo', 'lista',
        'registros', (
          SELECT COALESCE(jsonb_agg(elem - 'ordem'), '[]'::jsonb)
          FROM jsonb_array_elements(v_lista) elem
        ),
        'limiteRegistros', v_limite,
        'fonte', 'divergencias',
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'COM-08' = ANY (v_codigos) THEN
    IF v_atlas IS NOT TRUE THEN
      RAISE EXCEPTION 'Esta consulta só está disponível quando o modelo de planilha da empresa é Atlas.';
    END IF;

    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.data_fechamento_ordem DESC, p.pedido, p.caixa, p.codigo)
      FROM (
        SELECT
          v.pedido,
          v.fornecedor,
          v.caixa,
          v.codigo,
          v.descricao,
          v.unidade,
          v.qtd_prevista,
          v.qtd_fisica,
          v.qtd_recebida,
          v.qtd_divergente,
          v.tipo,
          v.operador,
          v.aprovador,
          to_char(v.data_fechamento AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS data_fechamento,
          v.observacao,
          v.data_fechamento AS data_fechamento_ordem
        FROM public.com_vw_relatorio_divergencias_caixa v
        LEFT JOIN public.cad_skus sk
          ON sk.empresa_id = v_empresa_id
         AND sk.codigo = v.codigo
        WHERE (v.data_fechamento AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        ORDER BY v.data_fechamento DESC, v.pedido, v.caixa, v.codigo NULLS LAST
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-08', jsonb_build_object(
        'tipo', 'lista',
        'registros', (
          SELECT COALESCE(jsonb_agg(elem - 'data_fechamento_ordem'), '[]'::jsonb)
          FROM jsonb_array_elements(v_lista) elem
        ),
        'limiteRegistros', v_limite,
        'fonte', 'divergencias-caixa',
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'COM-09' = ANY (v_codigos) THEN
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.ordem DESC, p.nota)
      FROM (
        SELECT
          p.id AS pedido_id,
          n.numero || ' / ' || n.serie AS nota,
          p.numero AS pedido,
          COALESCE(sk.codigo || ' · ', '') || i.descricao AS item,
          COALESCE(i.preco_pedido, 0) AS preco_pedido,
          i.preco_unitario AS preco_nota,
          (i.preco_unitario - COALESCE(i.preco_pedido, 0)) AS diferenca,
          n.data_emissao AS ordem
        FROM public.com_nota_itens i
        JOIN public.com_notas n ON n.id = i.nota_id AND n.empresa_id = i.empresa_id
        JOIN public.com_pedidos p ON p.id = n.pedido_id AND p.empresa_id = i.empresa_id
        LEFT JOIN public.cad_skus sk ON sk.id = i.sku_id AND sk.empresa_id = i.empresa_id
        WHERE i.empresa_id = v_empresa_id
          AND i.aviso_preco
          AND n.status <> 'cancelada'
          AND n.data_emissao BETWEEN v_inicio AND v_fim
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        ORDER BY n.data_emissao DESC, n.numero
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-09', jsonb_build_object(
        'tipo', 'lista',
        'registros', (
          SELECT COALESCE(jsonb_agg(elem - 'ordem'), '[]'::jsonb)
          FROM jsonb_array_elements(v_lista) elem
        ),
        'limiteRegistros', v_limite,
        'fonte', 'preco-divergente',
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'COM-10' = ANY (v_codigos) THEN
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.ordem DESC, p.numero)
      FROM (
        SELECT
          d.pedido_id,
          d.numero,
          to_char(d.created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS data,
          f.nome AS fornecedor,
          COALESCE(sk.codigo || ' · ', '') || i.descricao AS item,
          i.unidade,
          i.quantidade,
          CASE i.motivo
            WHEN 'trocado' THEN 'SKU trocado'
            WHEN 'avaria' THEN 'Avaria'
            WHEN 'outro' THEN 'Outro'
            ELSE i.motivo
          END AS motivo,
          CASE d.status
            WHEN 'rascunho' THEN 'Rascunho'
            WHEN 'confirmada' THEN 'Confirmada'
            WHEN 'cancelada' THEN 'Cancelada'
            ELSE d.status
          END AS status,
          d.created_at AS ordem
        FROM public.com_devolucao_itens i
        JOIN public.com_devolucoes d ON d.id = i.devolucao_id AND d.empresa_id = i.empresa_id
        JOIN public.crm_leads f ON f.id = d.fornecedor_id AND f.empresa_id = d.empresa_id
        LEFT JOIN public.cad_skus sk ON sk.id = i.sku_id AND sk.empresa_id = i.empresa_id
        WHERE i.empresa_id = v_empresa_id
          AND (d.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN v_inicio AND v_fim
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        ORDER BY d.created_at DESC, d.numero
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-10', jsonb_build_object(
        'tipo', 'lista',
        'registros', (
          SELECT COALESCE(jsonb_agg(elem - 'ordem'), '[]'::jsonb)
          FROM jsonb_array_elements(v_lista) elem
        ),
        'limiteRegistros', v_limite,
        'fonte', 'devolucoes',
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'COM-11' = ANY (v_codigos) THEN
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.ordem DESC, p.sku)
      FROM (
        SELECT
          sk.codigo AS sku,
          sk.nome,
          c.valor,
          COALESCE(n.numero || ' / ' || n.serie, '') AS nota,
          to_char(c.atualizado_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS atualizado,
          c.atualizado_em AS ordem
        FROM public.com_sku_custo_ultima c
        JOIN public.cad_skus sk ON sk.id = c.sku_id AND sk.empresa_id = c.empresa_id
        LEFT JOIN public.com_notas n ON n.id = c.nota_id AND n.empresa_id = c.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        ORDER BY c.atualizado_em DESC, sk.codigo
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-11', jsonb_build_object(
        'tipo', 'lista',
        'registros', (
          SELECT COALESCE(jsonb_agg(elem - 'ordem'), '[]'::jsonb)
          FROM jsonb_array_elements(v_lista) elem
        ),
        'limiteRegistros', v_limite,
        'fonte', 'custo-ultima-compra'
      )
    );
  END IF;

  IF 'COM-12' = ANY (v_codigos) THEN
    IF v_familia_ids IS NOT NULL THEN
      v_componentes := v_componentes || jsonb_build_object(
        'COM-12', jsonb_build_object(
          'tipo', 'incompativel',
          'error', 'COM-12: ' || v_incompativel,
          'fonte', 'pre-titulos-parados'
        )
      );
    ELSE
    v_formato := COALESCE(p_formatos ->> 'COM-12', 'tabela');

    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.ordem)
      FROM (
        SELECT
          t.pedido_id,
          t.numero,
          f.nome AS fornecedor,
          n.numero || ' / ' || n.serie AS nota,
          t.valor,
          COALESCE(to_char(t.vencimento, 'DD/MM/YYYY'), '') AS vencimento,
          ((now() AT TIME ZONE 'America/Sao_Paulo')::date - (t.created_at AT TIME ZONE 'America/Sao_Paulo')::date) AS dias,
          t.created_at AS ordem
        FROM public.com_pre_titulos t
        JOIN public.crm_leads f ON f.id = t.fornecedor_id AND f.empresa_id = t.empresa_id
        JOIN public.com_notas n ON n.id = t.nota_id AND n.empresa_id = t.empresa_id
        WHERE t.empresa_id = v_empresa_id
          AND t.status = 'aguardando_ap'
        ORDER BY t.created_at
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    SELECT count(*)::int
      INTO v_valor
    FROM public.com_pre_titulos t
    WHERE t.empresa_id = v_empresa_id
      AND t.status = 'aguardando_ap';

    IF v_formato = 'card' THEN
      v_componentes := v_componentes || jsonb_build_object(
        'COM-12', jsonb_build_object(
          'tipo', 'indicador',
          'valor', COALESCE(v_valor, 0),
          'fonte', 'pre-titulos-parados',
          'criterio', 'pre_titulos_aguardando_ap'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'COM-12', jsonb_build_object(
          'tipo', 'lista',
          'registros', (
            SELECT COALESCE(jsonb_agg(elem - 'ordem'), '[]'::jsonb)
            FROM jsonb_array_elements(v_lista) elem
          ),
          'limiteRegistros', v_limite,
          'fonte', 'pre-titulos-parados',
          'criterio', 'pre_titulos_aguardando_ap'
        )
      );
    END IF;
    END IF;
  END IF;

  IF 'COM-13' = ANY (v_codigos) THEN
    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.sku, p.numero)
      FROM (
        SELECT
          sk.codigo AS sku,
          sk.nome,
          s.numero,
          CASE s.situacao
            WHEN 'em_estoque' THEN 'Em estoque'
            WHEN 'em_terceiro' THEN 'Em terceiro'
            WHEN 'baixada' THEN 'Baixada'
            ELSE s.situacao
          END AS situacao,
          CASE
            WHEN s.situacao = 'em_estoque' AND loc.id IS NOT NULL THEN loc.codigo || ' · ' || loc.nome
            WHEN s.situacao = 'em_terceiro' THEN COALESCE(pe.nome, '')
            ELSE ''
          END AS onde
        FROM public.est_series s
        JOIN public.cad_skus sk ON sk.id = s.sku_id AND sk.empresa_id = s.empresa_id
        LEFT JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
        LEFT JOIN public.crm_leads pe ON pe.id = s.pessoa_id AND pe.empresa_id = s.empresa_id
        WHERE s.empresa_id = v_empresa_id
          AND s.situacao <> 'baixada'
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        ORDER BY sk.codigo, s.numero
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-13', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'onde-esta-serie'
      )
    );
  END IF;

  IF 'COM-14' = ANY (v_codigos) THEN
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

    v_p02 := public.com_rpc_necessidade_compras(
      v_empresa_id,
      CASE
        WHEN v_familia_ids IS NULL THEN jsonb_build_object('limit', v_limite, 'offset', 0)
        ELSE jsonb_build_object('limit', v_limite, 'offset', 0, 'familia_ids', to_jsonb(v_familia_ids))
      END
    );

    IF v_p02 ? 'error' THEN
      RAISE EXCEPTION '%', COALESCE(v_p02 ->> 'error', 'Falha na Necessidade de Compras.');
    END IF;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-14', jsonb_build_object(
        'tipo', 'lista',
        'registros', COALESCE(v_p02 -> 'rows', '[]'::jsonb),
        'limiteRegistros', v_limite,
        'fonte', 'necessidade-compras',
        'criterio', 'p02_quantidade_sugerida_positiva'
      )
    );
  END IF;

  IF 'COM-15' = ANY (v_codigos) THEN
    IF NOT (
      public.check_permission('compras_conferencia', 'view')
      OR public.check_permission('compras_pedidos', 'view')
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para conferência de caixas.';
    END IF;

    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.pedido, p.caixa)
      FROM (
        SELECT
          c.pedido_id,
          c.id AS caixa_id,
          p.numero AS pedido,
          c.codigo AS caixa,
          CASE c.status
            WHEN 'aberta' THEN 'Aberta'
            WHEN 'lida' THEN 'Recebida'
            WHEN 'cancelada' THEN 'Cancelada'
            ELSE c.status
          END AS status,
          count(*)::int AS itens,
          count(*) FILTER (
            WHERE v.quantidade_prevista IS NOT NULL
              AND COALESCE(v.quantidade_conferida, 0) >= v.quantidade_prevista
          )::int AS itens_conferidos,
          count(*) FILTER (WHERE v.quantidade_prevista IS NULL)::int AS itens_sem_previsto
        FROM public.com_caixas c
        JOIN public.com_pedidos p
          ON p.id = c.pedido_id
         AND p.empresa_id = c.empresa_id
        JOIN public.com_vw_conferencia_caixa v
          ON v.caixa_id = c.id
         AND v.empresa_id = c.empresa_id
        LEFT JOIN public.cad_skus sk
          ON sk.id = v.sku_id
         AND sk.empresa_id = v.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND c.status <> 'cancelada'
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        GROUP BY c.pedido_id, c.id, p.numero, c.codigo, c.status
        ORDER BY p.numero, c.codigo
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-15', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'conferencia-caixa',
        'criterio', 'item_integralmente_conferido'
      )
    );
  END IF;

  IF 'COM-16' = ANY (v_codigos) THEN
    IF NOT public.check_permission('compras_pedidos', 'view') THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para consultar pedidos de compra.';
    END IF;

    SELECT COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.pedido, p.unidade)
      FROM (
        SELECT
          v.pedido_id,
          ped.numero AS pedido,
          COALESCE(v.unidade, '—') AS unidade,
          SUM(v.quantidade) AS qtd_pedido,
          SUM(v.quantidade_recebida) AS qtd_recebida,
          SUM(v.quantidade_pendente) AS qtd_pendente,
          CASE
            WHEN SUM(v.quantidade) <= 0 THEN NULL
            ELSE ROUND((SUM(v.quantidade_recebida) / SUM(v.quantidade)) * 100, 1)
          END AS percentual,
          CASE
            WHEN SUM(v.quantidade_recebida) <= 0 THEN 'Pendente'
            WHEN SUM(v.quantidade_recebida) < SUM(v.quantidade) THEN 'Parcial'
            WHEN SUM(v.quantidade_recebida) = SUM(v.quantidade) THEN 'Recebido'
            ELSE 'Excedente'
          END AS situacao
        FROM public.com_vw_pedido_itens_recebimento v
        JOIN public.com_pedidos ped
          ON ped.id = v.pedido_id
         AND ped.empresa_id = v.empresa_id
        LEFT JOIN public.cad_skus sk
          ON sk.id = v.sku_id
         AND sk.empresa_id = v.empresa_id
        WHERE v.empresa_id = v_empresa_id
          AND ped.status IN ('aprovado', 'recebido_parcial', 'recebido')
          AND (v_familia_ids IS NULL OR sk.familia_id = ANY (v_familia_ids))
        GROUP BY v.pedido_id, ped.numero, COALESCE(v.unidade, '—')
        ORDER BY ped.numero, COALESCE(v.unidade, '—')
        LIMIT v_limite
      ) p
    ), '[]'::jsonb)
    INTO v_lista;

    v_componentes := v_componentes || jsonb_build_object(
      'COM-16', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'posicao-recebimento',
        'criterio', 'quantidade_liquida_por_unidade'
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'periodo', v_periodo,
    'hoje', v_hoje,
    'inicio', v_inicio,
    'fim', v_fim,
    'parametros', jsonb_build_object(
      'limite_listagens', 10,
      'com05', 'valor_pedido_nao_gasto',
      'com06', 'decisoes',
      'com12', 'pre_titulos_nao_contas_pagar',
      'com14', 'p02',
      'unidades', 'sem_agregar_incompativeis'
    ),
    'componentes', v_componentes
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb, uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb, uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb);
CREATE OR REPLACE FUNCTION public.crm_rpc_dashboard_workflow(p_periodo text DEFAULT 'hoje'::text, p_codigos text[] DEFAULT NULL::text[], p_familia_ids uuid[] DEFAULT NULL::uuid[], p_formatos jsonb DEFAULT '{}'::jsonb, p_dashboard_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
  v_periodo text := lower(btrim(COALESCE(p_periodo, 'hoje')));
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_inicio date;
  v_fim date;
  v_inicio_ts timestamptz;
  v_fim_ts timestamptz;
  v_codigos text[] := ARRAY[]::text[];
  v_codigo text;
  v_formato text;
  v_componentes jsonb := '{}'::jsonb;
  v_lista jsonb;
  v_series jsonb;
  v_valor numeric;
  v_amostra int;
  v_fallback int;
  v_limite int := 10;
  v_limite_rosca int := 8;
  v_min_cards int := 3;
  v_precisa_carteira boolean := false;
  v_precisa_receita boolean := false;
  v_incompativel text := 'Famílias de SKU não se aplicam ao Workflow.';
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

  IF v_role = 'superadmin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não disponível para esta sessão.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.empresa_addons ea
    JOIN public.addon_registry ar
      ON ar.codigo = ea.addon_codigo
     AND ar.ativo
    WHERE ea.empresa_id = v_empresa_id
      AND ea.addon_codigo = 'workflow'
      AND ea.enabled
      AND ea.commercial_status IN ('active', 'trial', 'courtesy')
      AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
      AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: addon Workflow não está ativo nesta empresa.';
  END IF;

  IF NOT public.check_permission('relatorios', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios.';
  END IF;

  IF p_codigos IS NULL OR COALESCE(array_length(p_codigos, 1), 0) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe ao menos um componente de Workflow.';
  END IF;

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    v_codigo := upper(btrim(COALESCE(v_codigo, '')));
    IF v_codigo NOT IN (
      'WF-01', 'WF-02', 'WF-03', 'WF-04', 'WF-05', 'WF-06',
      'WF-07', 'WF-08', 'WF-09', 'WF-10', 'WF-11'
    ) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: componente de Workflow não autorizado.';
    END IF;
    IF NOT (v_codigo = ANY (v_codigos)) THEN
      v_codigos := array_append(v_codigos, v_codigo);
    END IF;
  END LOOP;

  PERFORM public.dash_validar_consulta_dashboard(p_dashboard_id, p_codigos, p_familia_ids, false);

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    IF NOT public.dash_kpi_autorizado(upper(btrim(COALESCE(v_codigo, '')))) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente não autorizado para esta consulta.';
    END IF;
  END LOOP;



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

  v_inicio_ts := v_inicio::timestamptz;
  v_fim_ts := ((v_fim + 1)::timestamptz) - interval '1 millisecond';

  IF p_familia_ids IS NOT NULL THEN
    FOREACH v_codigo IN ARRAY v_codigos LOOP
      v_componentes := v_componentes || jsonb_build_object(
        v_codigo, jsonb_build_object(
          'tipo', 'incompativel',
          'error', v_codigo || ': ' || v_incompativel
        )
      );
    END LOOP;

    RETURN jsonb_build_object(
      'periodo', v_periodo,
      'hoje', v_hoje,
      'inicio', v_inicio,
      'fim', v_fim,
      'familias_aplicaveis', false,
      'componentes', v_componentes
    );
  END IF;

  v_precisa_carteira := ('WF-01' = ANY (v_codigos) OR 'WF-02' = ANY (v_codigos) OR 'WF-03' = ANY (v_codigos));
  v_precisa_receita := ('WF-04' = ANY (v_codigos) OR 'WF-05' = ANY (v_codigos) OR 'WF-06' = ANY (v_codigos));

  IF 'WF-01' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-01', ''), 'card');
    SELECT COUNT(*)::int INTO v_valor
    FROM public.crm_cards c
    WHERE c.empresa_id = v_empresa_id
      AND COALESCE(c.finalizado, false) = false;

    IF v_formato IN ('barras', 'rosca') THEN
      WITH base AS (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          COUNT(*)::int AS valor
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
        GROUP BY c.pipeline_id, p.nome
      ),
      ranked AS (
        SELECT *, ROW_NUMBER() OVER (ORDER BY valor DESC, pipeline_id) AS rn,
          COALESCE(SUM(valor) OVER (), 0) AS total
        FROM base
      ),
      consolidado AS (
        SELECT COALESCE(pipeline_id::text, 'sem-funil') AS id, pipeline AS categoria, valor
        FROM ranked
        WHERE v_formato <> 'rosca' OR rn <= v_limite_rosca
        UNION ALL
        SELECT 'outros', 'Outros', COALESCE(SUM(valor), 0)::int
        FROM ranked
        WHERE v_formato = 'rosca' AND rn > v_limite_rosca
        HAVING COUNT(*) > 0
      )
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id,
        'categoria', categoria,
        'valor', valor
      ) ORDER BY valor DESC, categoria), '[]'::jsonb)
        INTO v_series
      FROM consolidado;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-01', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'cards',
          'series', v_series,
          'fonte', 'wf-carteira',
          'criterio', 'cards_ativos'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-01', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'wf-carteira',
          'criterio', 'cards_ativos'
        )
      );
    END IF;
  END IF;

  IF 'WF-02' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-02', ''), 'card');
    SELECT COUNT(*)::int INTO v_valor
    FROM public.crm_cards c
    WHERE c.empresa_id = v_empresa_id
      AND COALESCE(c.finalizado, false) = false
      AND c.data_prazo IS NOT NULL
      AND c.data_prazo < v_hoje;

    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.atrasados DESC, linha.pipeline, linha.etapa), '[]'::jsonb)
        INTO v_lista
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          c.stage_id,
          COALESCE(s.nome, 'Sem etapa') AS etapa,
          COUNT(*)::int AS atrasados
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        LEFT JOIN public.pipeline_stages s ON s.id = c.stage_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
          AND c.data_prazo IS NOT NULL
          AND c.data_prazo < v_hoje
        GROUP BY c.pipeline_id, p.nome, c.stage_id, s.nome, s.ordem
        ORDER BY atrasados DESC, pipeline, etapa
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-02', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'wf-carteira',
          'criterio', 'cards_atrasados'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-02', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'wf-carteira',
          'criterio', 'cards_atrasados'
        )
      );
    END IF;
  END IF;

  IF 'WF-03' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-03', ''), 'card');
    SELECT ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) INTO v_valor
    FROM public.crm_cards c
    WHERE c.empresa_id = v_empresa_id
      AND COALESCE(c.finalizado, false) = false;

    IF v_formato = 'barras' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', COALESCE(pipeline_id::text, 'sem-funil'),
        'categoria', pipeline,
        'valor', valor_aberto
      ) ORDER BY valor_aberto DESC, pipeline_id), '[]'::jsonb)
        INTO v_series
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) AS valor_aberto
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
        GROUP BY c.pipeline_id, p.nome
      ) base;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-03', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'BRL',
          'series', v_series,
          'fonte', 'wf-carteira',
          'criterio', 'valor_carteira_aberta'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-03', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'wf-carteira',
          'criterio', 'valor_carteira_aberta'
        )
      );
    END IF;
  END IF;

  IF v_precisa_receita THEN
    SELECT
      COUNT(*)::int,
      ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2),
      COUNT(*) FILTER (WHERE c.finalizado_em IS NULL)::int
      INTO v_amostra, v_valor, v_fallback
    FROM public.crm_cards c
    WHERE c.empresa_id = v_empresa_id
      AND COALESCE(c.finalizado, false) = true
      AND COALESCE(c.finalizado_em, c.updated_at) >= v_inicio_ts
      AND COALESCE(c.finalizado_em, c.updated_at) <= v_fim_ts;
  END IF;

  IF 'WF-04' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-04', ''), 'card');
    IF v_formato = 'barras' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', COALESCE(pipeline_id::text, 'sem-funil'),
        'categoria', pipeline,
        'valor', finalizados
      ) ORDER BY finalizados DESC, pipeline_id), '[]'::jsonb)
        INTO v_series
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          COUNT(*)::int AS finalizados
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = true
          AND COALESCE(c.finalizado_em, c.updated_at) >= v_inicio_ts
          AND COALESCE(c.finalizado_em, c.updated_at) <= v_fim_ts
        GROUP BY c.pipeline_id, p.nome
      ) base;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-04', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_amostra,
          'total', v_amostra,
          'unidade', 'cards',
          'series', v_series,
          'fonte', 'wf-receita',
          'criterio', 'cards_finalizados',
          'cards_fallback_finalizacao', v_fallback,
          'periodo', v_periodo
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-04', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_amostra,
          'fonte', 'wf-receita',
          'criterio', 'cards_finalizados',
          'cards_fallback_finalizacao', v_fallback,
          'periodo', v_periodo
        )
      );
    END IF;
  END IF;

  IF 'WF-05' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-05', ''), 'card');
    IF v_formato = 'barras' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', COALESCE(pipeline_id::text, 'sem-funil'),
        'categoria', pipeline,
        'valor', valor_finalizado
      ) ORDER BY valor_finalizado DESC, pipeline_id), '[]'::jsonb)
        INTO v_series
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) AS valor_finalizado
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = true
          AND COALESCE(c.finalizado_em, c.updated_at) >= v_inicio_ts
          AND COALESCE(c.finalizado_em, c.updated_at) <= v_fim_ts
        GROUP BY c.pipeline_id, p.nome
      ) base;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-05', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'BRL',
          'series', v_series,
          'fonte', 'wf-receita',
          'criterio', 'valor_cards_finalizados',
          'cards_fallback_finalizacao', v_fallback,
          'periodo', v_periodo
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-05', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'wf-receita',
          'criterio', 'valor_cards_finalizados',
          'cards_fallback_finalizacao', v_fallback,
          'periodo', v_periodo
        )
      );
    END IF;
  END IF;

  IF 'WF-06' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-06', ''), 'card');
    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.valor_medio DESC, linha.pipeline), '[]'::jsonb)
        INTO v_lista
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          COUNT(*)::int AS finalizados,
          ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) AS valor_finalizado,
          ROUND(
            CASE WHEN COUNT(*) > 0
              THEN COALESCE(SUM(c.valor), 0)::numeric / COUNT(*)
              ELSE 0
            END
          , 2) AS valor_medio,
          COUNT(*) FILTER (WHERE c.finalizado_em IS NULL)::int AS cards_fallback_finalizacao
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = true
          AND COALESCE(c.finalizado_em, c.updated_at) >= v_inicio_ts
          AND COALESCE(c.finalizado_em, c.updated_at) <= v_fim_ts
        GROUP BY c.pipeline_id, p.nome
        ORDER BY valor_medio DESC, pipeline
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-06', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'wf-receita',
          'criterio', 'valor_medio_card_finalizado',
          'periodo', v_periodo
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-06', jsonb_build_object(
          'tipo', 'indicador',
          'valor', CASE WHEN v_amostra > 0 THEN ROUND(v_valor / v_amostra, 2) ELSE 0 END,
          'amostra', v_amostra,
          'fonte', 'wf-receita',
          'criterio', 'valor_medio_card_finalizado',
          'cards_fallback_finalizacao', v_fallback,
          'periodo', v_periodo
        )
      );
    END IF;
  END IF;

  IF 'WF-07' = ANY (v_codigos) THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.dias_medios DESC, linha.pipeline), '[]'::jsonb)
      INTO v_lista
    FROM (
      SELECT
        c.pipeline_id,
        COALESCE(p.nome, 'Sem funil') AS pipeline,
        COUNT(*)::int AS finalizados,
        ROUND(AVG(EXTRACT(EPOCH FROM (COALESCE(c.finalizado_em, c.updated_at) - c.created_at)) / 86400.0)::numeric, 1) AS dias_medios,
        ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM (COALESCE(c.finalizado_em, c.updated_at) - c.created_at)) / 86400.0
        )::numeric, 1) AS dias_mediana,
        COUNT(*) FILTER (WHERE c.finalizado_em IS NULL)::int AS cards_fallback_finalizacao
      FROM public.crm_cards c
      LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
      WHERE c.empresa_id = v_empresa_id
        AND COALESCE(c.finalizado, false) = true
        AND COALESCE(c.finalizado_em, c.updated_at) >= v_inicio_ts
        AND COALESCE(c.finalizado_em, c.updated_at) <= v_fim_ts
      GROUP BY c.pipeline_id, p.nome
      ORDER BY dias_medios DESC, pipeline
      LIMIT v_limite
    ) linha;

    v_componentes := v_componentes || jsonb_build_object(
      'WF-07', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'wf-velocidade',
        'criterio', 'tempo_ciclo_cards',
        'periodo', v_periodo
      )
    );
  END IF;

  IF 'WF-08' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-08', ''), 'tabela');
    IF v_formato = 'barras' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id,
        'categoria', categoria,
        'valor', movimentacoes
      ) ORDER BY movimentacoes DESC, id), '[]'::jsonb)
        INTO v_series
      FROM (
        SELECT
          COALESCE(h.de_stage_id::text, 'inicio') || '>' || COALESCE(h.para_stage_id::text, 'fim') AS id,
          COALESCE(ds.nome, '(início)') || ' → ' || COALESCE(ps.nome, '(fim)') AS categoria,
          COUNT(*)::int AS movimentacoes
        FROM public.crm_cards_history h
        LEFT JOIN public.pipeline_stages ds ON ds.id = h.de_stage_id
        LEFT JOIN public.pipeline_stages ps ON ps.id = h.para_stage_id
        LEFT JOIN public.crm_cards c ON c.id = h.card_id AND c.empresa_id = h.empresa_id
        WHERE h.empresa_id = v_empresa_id
          AND h.acao = 'STATUS_CHANGED'
          AND h.created_at >= v_inicio_ts
          AND h.created_at <= v_fim_ts
        GROUP BY h.de_stage_id, h.para_stage_id, ds.nome, ps.nome
        ORDER BY movimentacoes DESC
        LIMIT v_limite
      ) base;

      SELECT COUNT(*)::int INTO v_valor
      FROM public.crm_cards_history h
      WHERE h.empresa_id = v_empresa_id
        AND h.acao = 'STATUS_CHANGED'
        AND h.created_at >= v_inicio_ts
        AND h.created_at <= v_fim_ts;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-08', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'movimentacoes',
          'series', v_series,
          'fonte', 'wf-conversao-etapas',
          'criterio', 'movimentacoes_entre_etapas',
          'periodo', v_periodo
        )
      );
    ELSE
      SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.movimentacoes DESC, linha.de_etapa, linha.para_etapa), '[]'::jsonb)
        INTO v_lista
      FROM (
        SELECT
          h.de_stage_id,
          COALESCE(ds.nome, '(início)') AS de_etapa,
          h.para_stage_id,
          COALESCE(ps.nome, '(fim)') AS para_etapa,
          COALESCE(ds.pipeline_id, ps.pipeline_id) AS pipeline_id,
          COUNT(*)::int AS movimentacoes
        FROM public.crm_cards_history h
        LEFT JOIN public.pipeline_stages ds ON ds.id = h.de_stage_id
        LEFT JOIN public.pipeline_stages ps ON ps.id = h.para_stage_id
        WHERE h.empresa_id = v_empresa_id
          AND h.acao = 'STATUS_CHANGED'
          AND h.created_at >= v_inicio_ts
          AND h.created_at <= v_fim_ts
        GROUP BY h.de_stage_id, ds.nome, h.para_stage_id, ps.nome, ds.pipeline_id, ps.pipeline_id
        ORDER BY movimentacoes DESC, de_etapa, para_etapa
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-08', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'wf-conversao-etapas',
          'criterio', 'movimentacoes_entre_etapas',
          'periodo', v_periodo
        )
      );
    END IF;
  END IF;

  IF 'WF-09' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-09', ''), 'card');
    SELECT ROUND(COALESCE(SUM(c.valor * COALESCE(s.probabilidade_fechamento, 0) / 100.0), 0)::numeric, 2)
      INTO v_valor
    FROM public.crm_cards c
    LEFT JOIN public.pipeline_stages s ON s.id = c.stage_id
    WHERE c.empresa_id = v_empresa_id
      AND COALESCE(c.finalizado, false) = false;

    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.valor_ponderado DESC, linha.pipeline, linha.etapa), '[]'::jsonb)
        INTO v_lista
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          c.stage_id,
          COALESCE(s.nome, 'Sem etapa') AS etapa,
          COUNT(*)::int AS cards,
          ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) AS valor_bruto,
          ROUND(COALESCE(AVG(s.probabilidade_fechamento), 0)::numeric, 1) AS probabilidade,
          ROUND(COALESCE(SUM(c.valor * COALESCE(s.probabilidade_fechamento, 0) / 100.0), 0)::numeric, 2) AS valor_ponderado
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        LEFT JOIN public.pipeline_stages s ON s.id = c.stage_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
        GROUP BY c.pipeline_id, p.nome, c.stage_id, s.nome, s.ordem
        ORDER BY valor_ponderado DESC, pipeline, etapa
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-09', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'wf-forecast',
          'criterio', 'forecast_ponderado'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'WF-09', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'fonte', 'wf-forecast',
          'criterio', 'forecast_ponderado'
        )
      );
    END IF;
  END IF;

  IF 'WF-10' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'WF-10', ''), 'tabela');
    IF v_formato = 'barras' THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id,
        'categoria', categoria,
        'valor', cards
      ) ORDER BY cards DESC, id), '[]'::jsonb)
        INTO v_series
      FROM (
        SELECT
          COALESCE(c.pipeline_id::text, 'sem-funil') || ':' || COALESCE(c.stage_id::text, 'sem-etapa') AS id,
          COALESCE(p.nome, 'Sem funil') || ' / ' || COALESCE(s.nome, 'Sem etapa') AS categoria,
          COUNT(*)::int AS cards
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        LEFT JOIN public.pipeline_stages s ON s.id = c.stage_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
        GROUP BY c.pipeline_id, p.nome, c.stage_id, s.nome, s.ordem
        HAVING COUNT(*) >= v_min_cards
        ORDER BY cards DESC
        LIMIT v_limite
      ) base;

      SELECT COALESCE(SUM(cards), 0)::int INTO v_valor
      FROM (
        SELECT COUNT(*)::int AS cards
        FROM public.crm_cards c
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
        GROUP BY c.pipeline_id, c.stage_id
        HAVING COUNT(*) >= v_min_cards
      ) gargalos;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-10', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'cards',
          'series', v_series,
          'fonte', 'wf-gargalos',
          'criterio', 'gargalos_funil',
          'min_cards', v_min_cards
        )
      );
    ELSE
      SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.cards DESC, linha.pipeline, linha.etapa), '[]'::jsonb)
        INTO v_lista
      FROM (
        SELECT
          c.pipeline_id,
          COALESCE(p.nome, 'Sem funil') AS pipeline,
          c.stage_id,
          COALESCE(s.nome, 'Sem etapa') AS etapa,
          COUNT(*)::int AS cards,
          ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) AS valor_aberto
        FROM public.crm_cards c
        LEFT JOIN public.pipelines p ON p.id = c.pipeline_id AND p.empresa_id = c.empresa_id
        LEFT JOIN public.pipeline_stages s ON s.id = c.stage_id
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = false
        GROUP BY c.pipeline_id, p.nome, c.stage_id, s.nome, s.ordem
        HAVING COUNT(*) >= v_min_cards
        ORDER BY cards DESC, pipeline, etapa
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'WF-10', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'wf-gargalos',
          'criterio', 'gargalos_funil',
          'min_cards', v_min_cards
        )
      );
    END IF;
  END IF;

  IF 'WF-11' = ANY (v_codigos) THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(linha) ORDER BY linha.valor_finalizado DESC, linha.movimentacoes DESC, linha.responsavel), '[]'::jsonb)
      INTO v_lista
    FROM (
      WITH movs AS (
        SELECT h.usuario_id, COUNT(*)::int AS movimentacoes
        FROM public.crm_cards_history h
        LEFT JOIN public.crm_cards c ON c.id = h.card_id AND c.empresa_id = h.empresa_id
        WHERE h.empresa_id = v_empresa_id
          AND h.acao = 'STATUS_CHANGED'
          AND h.created_at >= v_inicio_ts
          AND h.created_at <= v_fim_ts
          AND h.usuario_id IS NOT NULL
        GROUP BY h.usuario_id
      ),
      fech AS (
        SELECT
          c.responsavel_id AS usuario_id,
          COUNT(*)::int AS finalizados,
          ROUND(COALESCE(SUM(c.valor), 0)::numeric, 2) AS valor_finalizado,
          COUNT(*) FILTER (WHERE c.finalizado_em IS NULL)::int AS cards_fallback_finalizacao
        FROM public.crm_cards c
        WHERE c.empresa_id = v_empresa_id
          AND COALESCE(c.finalizado, false) = true
          AND COALESCE(c.finalizado_em, c.updated_at) >= v_inicio_ts
          AND COALESCE(c.finalizado_em, c.updated_at) <= v_fim_ts
          AND c.responsavel_id IS NOT NULL
        GROUP BY c.responsavel_id
      )
      SELECT
        ids.usuario_id AS responsavel_id,
        COALESCE(u.nome_completo, u.email, 'Sem nome') AS responsavel,
        COALESCE(m.movimentacoes, 0) AS movimentacoes,
        COALESCE(f.finalizados, 0) AS finalizados,
        COALESCE(f.valor_finalizado, 0) AS valor_finalizado,
        COALESCE(f.cards_fallback_finalizacao, 0) AS cards_fallback_finalizacao
      FROM (
        SELECT usuario_id FROM movs
        UNION
        SELECT usuario_id FROM fech
      ) ids
      LEFT JOIN movs m ON m.usuario_id = ids.usuario_id
      LEFT JOIN fech f ON f.usuario_id = ids.usuario_id
      LEFT JOIN public.usuarios u ON u.id = ids.usuario_id AND u.empresa_id = v_empresa_id
      ORDER BY valor_finalizado DESC, movimentacoes DESC, responsavel
      LIMIT v_limite
    ) linha;

    v_componentes := v_componentes || jsonb_build_object(
      'WF-11', jsonb_build_object(
        'tipo', 'lista',
        'registros', v_lista,
        'limiteRegistros', v_limite,
        'fonte', 'wf-produtividade',
        'criterio', 'produtividade_responsavel',
        'periodo', v_periodo
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'periodo', v_periodo,
    'hoje', v_hoje,
    'inicio', v_inicio,
    'fim', v_fim,
    'familias_aplicaveis', false,
    'reuso_carteira', v_precisa_carteira,
    'reuso_receita', v_precisa_receita,
    'parametros', jsonb_build_object(
      'limite_listagens', v_limite,
      'limite_rosca', v_limite_rosca,
      'min_cards_gargalo', v_min_cards,
      'fallback_finalizacao', 'finalizado_em_nulo_usa_updated_at'
    ),
    'componentes', v_componentes
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb, uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb, uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb);
CREATE OR REPLACE FUNCTION public.crm_rpc_dashboard_omni(p_periodo text DEFAULT 'hoje'::text, p_codigos text[] DEFAULT NULL::text[], p_familia_ids uuid[] DEFAULT NULL::uuid[], p_formatos jsonb DEFAULT '{}'::jsonb, p_dashboard_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
  v_periodo text := lower(btrim(COALESCE(p_periodo, 'hoje')));
  v_fuso text := 'America/Sao_Paulo';
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_inicio date;
  v_fim date;
  v_inicio_ts timestamptz;
  v_fim_ts timestamptz;
  v_codigos text[] := ARRAY[]::text[];
  v_codigo text;
  v_formato text;
  v_componentes jsonb := '{}'::jsonb;
  v_lista jsonb;
  v_series jsonb;
  v_valor numeric;
  v_amostra int;
  v_fallback int;
  v_sem_ts int;
  v_abertas int;
  v_nao_atribuidas int;
  v_em_ia int;
  v_em_humano int;
  v_limite int := 10;
  v_limite_heatmap int := 168;
  v_incompativel text := 'Famílias de SKU não se aplicam ao Omnichannel.';
  v_precisa_fila boolean := false;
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

  IF v_role = 'superadmin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard não disponível para esta sessão.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.empresa_addons ea
    JOIN public.addon_registry ar
      ON ar.codigo = ea.addon_codigo
     AND ar.ativo
    WHERE ea.empresa_id = v_empresa_id
      AND ea.addon_codigo = 'omni'
      AND ea.enabled
      AND ea.commercial_status IN ('active', 'trial', 'courtesy')
      AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
      AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: addon Omni não está ativo nesta empresa.';
  END IF;

  IF NOT public.check_permission('relatorios', 'view') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para relatórios.';
  END IF;

  IF p_codigos IS NULL OR COALESCE(array_length(p_codigos, 1), 0) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe ao menos um componente de Omnichannel.';
  END IF;

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    v_codigo := upper(btrim(COALESCE(v_codigo, '')));
    IF v_codigo NOT IN (
      'OMN-01', 'OMN-02', 'OMN-03', 'OMN-04', 'OMN-05',
      'OMN-06', 'OMN-07', 'OMN-08', 'OMN-10', 'OMN-11'
    ) THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: componente de Omnichannel não autorizado.';
    END IF;
    IF NOT (v_codigo = ANY (v_codigos)) THEN
      v_codigos := array_append(v_codigos, v_codigo);
    END IF;
  END LOOP;

  PERFORM public.dash_validar_consulta_dashboard(p_dashboard_id, p_codigos, p_familia_ids, false);

  FOREACH v_codigo IN ARRAY p_codigos LOOP
    IF NOT public.dash_kpi_autorizado(upper(btrim(COALESCE(v_codigo, '')))) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: componente não autorizado para esta consulta.';
    END IF;
  END LOOP;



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

  v_inicio_ts := (v_inicio::timestamp AT TIME ZONE v_fuso);
  v_fim_ts := ((v_fim + 1)::timestamp AT TIME ZONE v_fuso) - interval '1 millisecond';

  IF p_familia_ids IS NOT NULL THEN
    FOREACH v_codigo IN ARRAY v_codigos LOOP
      v_componentes := v_componentes || jsonb_build_object(
        v_codigo, jsonb_build_object(
          'tipo', 'incompativel',
          'error', v_codigo || ': ' || v_incompativel
        )
      );
    END LOOP;

    RETURN jsonb_build_object(
      'periodo', v_periodo,
      'hoje', v_hoje,
      'inicio', v_inicio,
      'fim', v_fim,
      'fuso', v_fuso,
      'familias_aplicaveis', false,
      'componentes', v_componentes
    );
  END IF;

  v_precisa_fila := (
    'OMN-01' = ANY (v_codigos)
    OR 'OMN-02' = ANY (v_codigos)
    OR 'OMN-03' = ANY (v_codigos)
    OR 'OMN-04' = ANY (v_codigos)
  );

  IF v_precisa_fila THEN
    SELECT
      COUNT(*) FILTER (WHERE v.status IS DISTINCT FROM 'closed')::int,
      COUNT(*) FILTER (
        WHERE v.status IS DISTINCT FROM 'closed'
          AND v.conversa_status = 'human'
          AND v.atribuido_a_id IS NULL
      )::int,
      COUNT(*) FILTER (
        WHERE v.status IS DISTINCT FROM 'closed'
          AND (v.conversa_status = 'ai' OR v.status = 'ai')
      )::int,
      COUNT(*) FILTER (
        WHERE v.status IS DISTINCT FROM 'closed'
          AND (v.conversa_status = 'human' OR v.status = 'human')
      )::int
    INTO v_abertas, v_nao_atribuidas, v_em_ia, v_em_humano
    FROM public.vw_analytics_threads v
    WHERE v.empresa_id = v_empresa_id;
  END IF;

  IF 'OMN-01' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-01', ''), 'card');
    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(linha ORDER BY linha.opened_at, linha.sessao_id), '[]'::jsonb)
      INTO v_lista
      FROM (
        SELECT
          v.sessao_id,
          COALESCE(NULLIF(btrim(l.nome), ''), NULLIF(btrim(l.telefone), ''), NULLIF(btrim(l.whatsapp), ''), 'Contato') AS contato,
          COALESCE(NULLIF(btrim(c.nome), ''), 'Sem canal') AS canal,
          COALESCE(v.conversa_status, v.status, 'aberta') AS status,
          GREATEST(EXTRACT(EPOCH FROM (pg_catalog.now() - v.opened_at))::int, 0) AS tempo_aberto_seg,
          v.opened_at
        FROM public.vw_analytics_threads v
        LEFT JOIN public.crm_leads l
          ON l.id = v.lead_id
         AND l.empresa_id = v.empresa_id
        LEFT JOIN public.crm_canais c
          ON c.id = v.canal_id
         AND c.empresa_id = v.empresa_id
        WHERE v.empresa_id = v_empresa_id
          AND v.status IS DISTINCT FROM 'closed'
        ORDER BY v.opened_at ASC NULLS LAST, v.sessao_id
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-01', jsonb_build_object(
          'tipo', 'lista',
          'valor', v_abertas,
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'omni-fila',
          'populacao', 'conversas_abertas',
          'criterio', 'status_distinto_de_closed'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-01', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_abertas,
          'fonte', 'omni-fila',
          'populacao', 'conversas_abertas',
          'unidade', 'conversas'
        )
      );
    END IF;
  END IF;

  IF 'OMN-02' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-02', ''), 'card');
    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(linha ORDER BY linha.opened_at, linha.sessao_id), '[]'::jsonb)
      INTO v_lista
      FROM (
        SELECT
          v.sessao_id,
          COALESCE(NULLIF(btrim(l.nome), ''), NULLIF(btrim(l.telefone), ''), NULLIF(btrim(l.whatsapp), ''), 'Contato') AS contato,
          COALESCE(NULLIF(btrim(c.nome), ''), 'Sem canal') AS canal,
          COALESCE(v.conversa_status, v.status, 'human') AS status,
          GREATEST(EXTRACT(EPOCH FROM (pg_catalog.now() - v.opened_at))::int, 0) AS tempo_aberto_seg,
          v.opened_at
        FROM public.vw_analytics_threads v
        LEFT JOIN public.crm_leads l
          ON l.id = v.lead_id
         AND l.empresa_id = v.empresa_id
        LEFT JOIN public.crm_canais c
          ON c.id = v.canal_id
         AND c.empresa_id = v.empresa_id
        WHERE v.empresa_id = v_empresa_id
          AND v.status IS DISTINCT FROM 'closed'
          AND v.conversa_status = 'human'
          AND v.atribuido_a_id IS NULL
        ORDER BY v.opened_at ASC NULLS LAST, v.sessao_id
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-02', jsonb_build_object(
          'tipo', 'lista',
          'valor', v_nao_atribuidas,
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'omni-fila',
          'populacao', 'atendimento_humano_sem_responsavel',
          'criterio', 'conversa_status_human_sem_atribuido'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-02', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_nao_atribuidas,
          'fonte', 'omni-fila',
          'populacao', 'atendimento_humano_sem_responsavel',
          'unidade', 'conversas'
        )
      );
    END IF;
  END IF;

  IF 'OMN-03' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-03', ''), 'card');
    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(linha ORDER BY linha.opened_at, linha.sessao_id), '[]'::jsonb)
      INTO v_lista
      FROM (
        SELECT
          v.sessao_id,
          COALESCE(NULLIF(btrim(l.nome), ''), NULLIF(btrim(l.telefone), ''), NULLIF(btrim(l.whatsapp), ''), 'Contato') AS contato,
          COALESCE(NULLIF(btrim(c.nome), ''), 'Sem canal') AS canal,
          COALESCE(v.conversa_status, v.status, 'ai') AS status,
          GREATEST(EXTRACT(EPOCH FROM (pg_catalog.now() - v.opened_at))::int, 0) AS tempo_aberto_seg,
          v.opened_at
        FROM public.vw_analytics_threads v
        LEFT JOIN public.crm_leads l
          ON l.id = v.lead_id
         AND l.empresa_id = v.empresa_id
        LEFT JOIN public.crm_canais c
          ON c.id = v.canal_id
         AND c.empresa_id = v.empresa_id
        WHERE v.empresa_id = v_empresa_id
          AND v.status IS DISTINCT FROM 'closed'
          AND (v.conversa_status = 'ai' OR v.status = 'ai')
        ORDER BY v.opened_at ASC NULLS LAST, v.sessao_id
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-03', jsonb_build_object(
          'tipo', 'lista',
          'valor', v_em_ia,
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'omni-fila',
          'populacao', 'conversas_em_ia',
          'criterio', 'aberta_e_status_ai'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-03', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_em_ia,
          'fonte', 'omni-fila',
          'populacao', 'conversas_em_ia',
          'unidade', 'conversas'
        )
      );
    END IF;
  END IF;

  IF 'OMN-04' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-04', ''), 'card');
    IF v_formato = 'tabela' THEN
      SELECT COALESCE(jsonb_agg(linha ORDER BY linha.opened_at, linha.sessao_id), '[]'::jsonb)
      INTO v_lista
      FROM (
        SELECT
          v.sessao_id,
          COALESCE(NULLIF(btrim(l.nome), ''), NULLIF(btrim(l.telefone), ''), NULLIF(btrim(l.whatsapp), ''), 'Contato') AS contato,
          COALESCE(NULLIF(btrim(c.nome), ''), 'Sem canal') AS canal,
          COALESCE(v.conversa_status, v.status, 'human') AS status,
          GREATEST(EXTRACT(EPOCH FROM (pg_catalog.now() - v.opened_at))::int, 0) AS tempo_aberto_seg,
          v.opened_at
        FROM public.vw_analytics_threads v
        LEFT JOIN public.crm_leads l
          ON l.id = v.lead_id
         AND l.empresa_id = v.empresa_id
        LEFT JOIN public.crm_canais c
          ON c.id = v.canal_id
         AND c.empresa_id = v.empresa_id
        WHERE v.empresa_id = v_empresa_id
          AND v.status IS DISTINCT FROM 'closed'
          AND (v.conversa_status = 'human' OR v.status = 'human')
        ORDER BY v.opened_at ASC NULLS LAST, v.sessao_id
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-04', jsonb_build_object(
          'tipo', 'lista',
          'valor', v_em_humano,
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'fonte', 'omni-fila',
          'populacao', 'conversas_em_atendimento_humano',
          'criterio', 'aberta_e_status_human'
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-04', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_em_humano,
          'fonte', 'omni-fila',
          'populacao', 'conversas_em_atendimento_humano',
          'unidade', 'conversas'
        )
      );
    END IF;
  END IF;

  IF 'OMN-05' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-05', ''), 'card');
    SELECT COUNT(*)::int INTO v_valor
    FROM public.vw_analytics_threads v
    WHERE v.empresa_id = v_empresa_id
      AND v.opened_at >= v_inicio_ts
      AND v.opened_at <= v_fim_ts;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', d.dia::text,
        'categoria', d.dia::text,
        'data', d.dia::text,
        'valor', COALESCE(n.qtd, 0)
      ) ORDER BY d.dia
    ), '[]'::jsonb)
    INTO v_series
    FROM generate_series(v_inicio, v_fim, interval '1 day') AS g(ts)
    CROSS JOIN LATERAL (SELECT g.ts::date AS dia) d
    LEFT JOIN (
      SELECT (v.opened_at AT TIME ZONE v_fuso)::date AS dia, COUNT(*)::int AS qtd
      FROM public.vw_analytics_threads v
      WHERE v.empresa_id = v_empresa_id
        AND v.opened_at >= v_inicio_ts
        AND v.opened_at <= v_fim_ts
      GROUP BY 1
    ) n ON n.dia = d.dia;

    v_componentes := v_componentes || jsonb_build_object(
      'OMN-05', jsonb_build_object(
        'tipo', CASE WHEN v_formato = 'linhas' THEN 'grafico' ELSE 'indicador' END,
        'valor', v_valor,
        'total', v_valor,
        'unidade', 'conversas',
        'series', CASE WHEN v_formato = 'linhas' THEN v_series ELSE '[]'::jsonb END,
        'fonte', 'omni-volume',
        'periodo', v_periodo,
        'inicio', v_inicio,
        'fim', v_fim,
        'fuso', v_fuso,
        'criterio', 'opened_at_no_periodo'
      )
    );
  END IF;

  IF 'OMN-06' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-06', ''), 'card');
    SELECT COUNT(*)::int INTO v_valor
    FROM public.crm_interacoes i
    JOIN public.crm_chat_threads t
      ON t.id = i.conversa_id
     AND t.empresa_id = i.empresa_id
    WHERE i.empresa_id = v_empresa_id
      AND i.role = 'user'
      AND i.created_at >= v_inicio_ts
      AND i.created_at <= v_fim_ts;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', d.dia::text,
        'categoria', d.dia::text,
        'data', d.dia::text,
        'valor', COALESCE(n.qtd, 0)
      ) ORDER BY d.dia
    ), '[]'::jsonb)
    INTO v_series
    FROM generate_series(v_inicio, v_fim, interval '1 day') AS g(ts)
    CROSS JOIN LATERAL (SELECT g.ts::date AS dia) d
    LEFT JOIN (
      SELECT (i.created_at AT TIME ZONE v_fuso)::date AS dia, COUNT(*)::int AS qtd
      FROM public.crm_interacoes i
      JOIN public.crm_chat_threads t
        ON t.id = i.conversa_id
       AND t.empresa_id = i.empresa_id
      WHERE i.empresa_id = v_empresa_id
        AND i.role = 'user'
        AND i.created_at >= v_inicio_ts
        AND i.created_at <= v_fim_ts
      GROUP BY 1
    ) n ON n.dia = d.dia;

    v_componentes := v_componentes || jsonb_build_object(
      'OMN-06', jsonb_build_object(
        'tipo', CASE WHEN v_formato = 'linhas' THEN 'grafico' ELSE 'indicador' END,
        'valor', v_valor,
        'total', v_valor,
        'unidade', 'mensagens',
        'series', CASE WHEN v_formato = 'linhas' THEN v_series ELSE '[]'::jsonb END,
        'fonte', 'omni-volume',
        'periodo', v_periodo,
        'inicio', v_inicio,
        'fim', v_fim,
        'fuso', v_fuso,
        'criterio', 'mensagens_inbound_role_user'
      )
    );
  END IF;

  IF 'OMN-07' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-07', ''), 'card');

    SELECT
      COUNT(*)::int,
      COUNT(*) FILTER (WHERE t.closed_at IS NULL)::int,
      COUNT(*) FILTER (WHERE t.closed_at IS NULL AND t.updated_at IS NULL)::int
    INTO v_valor, v_fallback, v_sem_ts
    FROM public.crm_chat_threads t
    WHERE t.empresa_id = v_empresa_id
      AND t.status = 'closed'
      AND COALESCE(t.closed_at, t.updated_at) >= v_inicio_ts
      AND COALESCE(t.closed_at, t.updated_at) <= v_fim_ts;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', d.dia::text,
        'categoria', d.dia::text,
        'data', d.dia::text,
        'valor', COALESCE(n.qtd, 0)
      ) ORDER BY d.dia
    ), '[]'::jsonb)
    INTO v_series
    FROM generate_series(v_inicio, v_fim, interval '1 day') AS g(ts)
    CROSS JOIN LATERAL (SELECT g.ts::date AS dia) d
    LEFT JOIN (
      SELECT (COALESCE(t.closed_at, t.updated_at) AT TIME ZONE v_fuso)::date AS dia, COUNT(*)::int AS qtd
      FROM public.crm_chat_threads t
      WHERE t.empresa_id = v_empresa_id
        AND t.status = 'closed'
        AND COALESCE(t.closed_at, t.updated_at) IS NOT NULL
        AND COALESCE(t.closed_at, t.updated_at) >= v_inicio_ts
        AND COALESCE(t.closed_at, t.updated_at) <= v_fim_ts
      GROUP BY 1
    ) n ON n.dia = d.dia;

    v_componentes := v_componentes || jsonb_build_object(
      'OMN-07', jsonb_build_object(
        'tipo', CASE WHEN v_formato = 'linhas' THEN 'grafico' ELSE 'indicador' END,
        'valor', v_valor,
        'total', v_valor,
        'unidade', 'conversas',
        'series', CASE WHEN v_formato = 'linhas' THEN v_series ELSE '[]'::jsonb END,
        'fonte', 'analytics_resolucao',
        'periodo', v_periodo,
        'inicio', v_inicio,
        'fim', v_fim,
        'fuso', v_fuso,
        'criterio', 'data_encerramento_nao_abertura',
        'encerramentos_fallback_legado', v_fallback,
        'encerramentos_sem_timestamp', v_sem_ts,
        'fallback_encerramento', 'closed_at_nulo_usa_updated_at'
      )
    );
  END IF;

  IF 'OMN-08' = ANY (v_codigos) THEN
    SELECT
      ROUND(AVG(dur.segundos)::numeric, 1),
      COUNT(*)::int
    INTO v_valor, v_amostra
    FROM (
      SELECT EXTRACT(EPOCH FROM (
        COALESCE(t.resolved_at, t.closed_at) - COALESCE(t.opened_at, t.created_at)
      )) AS segundos
      FROM public.crm_chat_threads t
      WHERE t.empresa_id = v_empresa_id
        AND t.status = 'closed'
        AND COALESCE(t.closed_at, t.updated_at) >= v_inicio_ts
        AND COALESCE(t.closed_at, t.updated_at) <= v_fim_ts
        AND COALESCE(t.resolved_at, t.closed_at) IS NOT NULL
        AND COALESCE(t.opened_at, t.created_at) IS NOT NULL
        AND COALESCE(t.resolved_at, t.closed_at) > COALESCE(t.opened_at, t.created_at)
    ) dur
    WHERE dur.segundos IS NOT NULL
      AND dur.segundos > 0;

    IF COALESCE(v_amostra, 0) = 0 THEN
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-08', jsonb_build_object(
          'tipo', 'indicador',
          'valor', NULL,
          'amostra', 0,
          'unidade', 'segundos',
          'fonte', 'omni-sla',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'fuso', v_fuso,
          'criterio', 'duracao_valida_maior_que_zero',
          'sem_amostra', true
        )
      );
    ELSE
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-08', jsonb_build_object(
          'tipo', 'indicador',
          'valor', v_valor,
          'amostra', v_amostra,
          'unidade', 'segundos',
          'fonte', 'omni-sla',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'fuso', v_fuso,
          'criterio', 'duracao_valida_maior_que_zero',
          'sem_amostra', false
        )
      );
    END IF;
  END IF;

  IF 'OMN-10' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-10', ''), 'tabela');

    IF v_formato = 'barras' THEN
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'id', h.hora::text,
          'categoria', lpad(h.hora::text, 2, '0') || 'h',
          'valor', COALESCE(n.qtd, 0)
        ) ORDER BY h.hora
      ), '[]'::jsonb)
      INTO v_series
      FROM generate_series(0, 23) AS h(hora)
      LEFT JOIN (
        SELECT EXTRACT(HOUR FROM (i.created_at AT TIME ZONE v_fuso))::int AS hora, COUNT(*)::int AS qtd
        FROM public.crm_interacoes i
        JOIN public.crm_chat_threads t
          ON t.id = i.conversa_id
         AND t.empresa_id = i.empresa_id
        WHERE i.empresa_id = v_empresa_id
          AND i.role = 'user'
          AND i.created_at >= v_inicio_ts
          AND i.created_at <= v_fim_ts
        GROUP BY 1
      ) n ON n.hora = h.hora;

      SELECT COALESCE(SUM((e->>'valor')::int), 0) INTO v_valor
      FROM jsonb_array_elements(v_series) e;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-10', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'mensagens',
          'series', v_series,
          'fonte', 'omni-heatmap',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'fuso', v_fuso,
          'criterio', 'inbound_por_hora_fuso_sessao'
        )
      );
    ELSE
      SELECT COALESCE(jsonb_agg(linha ORDER BY linha.dow, linha.hora), '[]'::jsonb)
      INTO v_lista
      FROM (
        SELECT
          EXTRACT(DOW FROM (i.created_at AT TIME ZONE v_fuso))::int AS dow,
          CASE EXTRACT(DOW FROM (i.created_at AT TIME ZONE v_fuso))::int
            WHEN 0 THEN 'Dom' WHEN 1 THEN 'Seg' WHEN 2 THEN 'Ter' WHEN 3 THEN 'Qua'
            WHEN 4 THEN 'Qui' WHEN 5 THEN 'Sex' WHEN 6 THEN 'Sáb' ELSE '?'
          END AS dia_semana,
          EXTRACT(HOUR FROM (i.created_at AT TIME ZONE v_fuso))::int AS hora,
          COUNT(*)::int AS mensagens
        FROM public.crm_interacoes i
        JOIN public.crm_chat_threads t
          ON t.id = i.conversa_id
         AND t.empresa_id = i.empresa_id
        WHERE i.empresa_id = v_empresa_id
          AND i.role = 'user'
          AND i.created_at >= v_inicio_ts
          AND i.created_at <= v_fim_ts
        GROUP BY 1, 2, 3
        ORDER BY 1, 3
        LIMIT v_limite_heatmap
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-10', jsonb_build_object(
          'tipo', 'lista',
          'registros', v_lista,
          'limiteRegistros', v_limite_heatmap,
          'fonte', 'omni-heatmap',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'fuso', v_fuso,
          'unidade', 'mensagens',
          'criterio', 'inbound_por_dia_semana_e_hora'
        )
      );
    END IF;
  END IF;

  IF 'OMN-11' = ANY (v_codigos) THEN
    v_formato := COALESCE(NULLIF(p_formatos->>'OMN-11', ''), 'tabela');

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', COALESCE(canal_id::text, 'sem-canal'),
        'categoria', canal,
        'valor', conversas,
        'canal_id', canal_id,
        'canal', canal,
        'tipo_canal', tipo_canal,
        'conversas', conversas,
        'encerradas_coorte', encerradas_coorte
      ) ORDER BY conversas DESC, canal
    ), '[]'::jsonb)
    INTO v_series
    FROM (
      SELECT
        t.canal_id,
        COALESCE(NULLIF(btrim(c.nome), ''), 'Sem canal') AS canal,
        COALESCE(c.tipo, '') AS tipo_canal,
        COUNT(DISTINCT t.id)::int AS conversas,
        COUNT(DISTINCT t.id) FILTER (WHERE t.status = 'closed')::int AS encerradas_coorte
      FROM public.crm_chat_threads t
      LEFT JOIN public.crm_canais c
        ON c.id = t.canal_id
       AND c.empresa_id = t.empresa_id
      WHERE t.empresa_id = v_empresa_id
        AND COALESCE(t.opened_at, t.created_at) >= v_inicio_ts
        AND COALESCE(t.opened_at, t.created_at) <= v_fim_ts
      GROUP BY t.canal_id, c.nome, c.tipo
    ) base;

    SELECT COALESCE(SUM((e->>'conversas')::int), 0) INTO v_valor
    FROM jsonb_array_elements(v_series) e;

    IF v_formato IN ('barras', 'rosca') THEN
      v_componentes := v_componentes || jsonb_build_object(
        'OMN-11', jsonb_build_object(
          'tipo', 'grafico',
          'valor', v_valor,
          'total', v_valor,
          'unidade', 'conversas',
          'series', (
            SELECT COALESCE(jsonb_agg(
              jsonb_build_object(
                'id', e->>'id',
                'categoria', e->>'categoria',
                'valor', (e->>'valor')::int
              )
            ), '[]'::jsonb)
            FROM jsonb_array_elements(v_series) e
          ),
          'canais', v_series,
          'fonte', 'omni-por-canal',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'fuso', v_fuso,
          'criterio', 'abertas_no_periodo_e_encerradas_da_mesma_coorte'
        )
      );
    ELSE
      SELECT COALESCE(jsonb_agg(linha ORDER BY (linha.conversas) DESC, linha.canal), '[]'::jsonb)
      INTO v_lista
      FROM (
        SELECT
          (e->>'canal_id') AS canal_id,
          e->>'canal' AS canal,
          e->>'tipo_canal' AS tipo_canal,
          (e->>'conversas')::int AS conversas,
          (e->>'encerradas_coorte')::int AS encerradas_coorte
        FROM jsonb_array_elements(v_series) e
        ORDER BY (e->>'conversas')::int DESC, e->>'canal'
        LIMIT v_limite
      ) linha;

      v_componentes := v_componentes || jsonb_build_object(
        'OMN-11', jsonb_build_object(
          'tipo', 'lista',
          'valor', v_valor,
          'registros', v_lista,
          'limiteRegistros', v_limite,
          'series', v_series,
          'fonte', 'omni-por-canal',
          'periodo', v_periodo,
          'inicio', v_inicio,
          'fim', v_fim,
          'fuso', v_fuso,
          'criterio', 'abertas_no_periodo_e_encerradas_da_mesma_coorte'
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'periodo', v_periodo,
    'hoje', v_hoje,
    'inicio', v_inicio,
    'fim', v_fim,
    'fuso', v_fuso,
    'familias_aplicaveis', false,
    'reuso_fila', v_precisa_fila,
    'parametros', jsonb_build_object(
      'limite_listagens', v_limite,
      'limite_heatmap', v_limite_heatmap,
      'fallback_encerramento', 'closed_at_nulo_usa_updated_at',
      'fuso', v_fuso
    ),
    'componentes', v_componentes
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb, uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb, uuid) TO authenticated;

