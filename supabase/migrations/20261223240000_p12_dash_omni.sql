-- P12: indicadores de Omnichannel nos dashboards configuráveis.
-- RPC agrupada, SECURITY INVOKER, empresa da sessão.
-- Não altera crm_rpc_relatorio nem as funções fn_analytics_*.

CREATE OR REPLACE FUNCTION public.crm_rpc_dashboard_omni(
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
$$;

COMMENT ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb) IS
  'P12: consulta agrupada dos indicadores OMN-01 a OMN-08, OMN-10 e OMN-11. SECURITY INVOKER. Empresa da sessão. Não altera crm_rpc_relatorio.';

REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.crm_rpc_dashboard_omni(text, text[], uuid[], jsonb) TO authenticated;
