-- P11: indicadores de Workflow/CRM nos dashboards configuráveis.
-- RPC agrupada, SECURITY INVOKER, empresa da sessão.
-- Não altera crm_rpc_relatorio.

CREATE OR REPLACE FUNCTION public.crm_rpc_dashboard_workflow(
  p_periodo text DEFAULT 'hoje',
  p_codigos text[] DEFAULT NULL,
  p_familia_ids uuid[] DEFAULT NULL,
  p_formatos jsonb DEFAULT '{}'::jsonb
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

  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard disponível apenas ao administrador da empresa.';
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
$$;

COMMENT ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb) IS
  'P11: consulta agrupada dos indicadores WF-01 a WF-11. SECURITY INVOKER. Empresa da sessão. Não altera crm_rpc_relatorio.';

REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.crm_rpc_dashboard_workflow(text, text[], uuid[], jsonb) TO authenticated;
