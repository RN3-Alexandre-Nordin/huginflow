-- P10-A: indicadores de relatórios de Estoque nos dashboards configuráveis.
-- RPC agrupada, SECURITY INVOKER, empresa da sessão. Não altera est_rpc_relatorio.

CREATE OR REPLACE FUNCTION public.est_rpc_dashboard_estoque(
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
$$;

COMMENT ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb) IS
  'P10-A: consulta agrupada dos indicadores EST-06 a EST-15. SECURITY INVOKER. Empresa da sessão. Não altera est_rpc_relatorio.';

REVOKE ALL ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_dashboard_estoque(text, text[], uuid[], jsonb) TO authenticated;
