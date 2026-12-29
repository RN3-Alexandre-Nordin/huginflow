-- P10-B: relatórios e posições de Compras nos dashboards configuráveis.
-- RPC agrupada, SECURITY INVOKER, empresa da sessão.
-- Não altera com_rpc_relatorio, com_rpc_relatorio_divergencias_caixa nem com_rpc_necessidade_compras.

CREATE OR REPLACE FUNCTION public.com_rpc_dashboard_compras(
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
$$;

COMMENT ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb) IS
  'P10-B: consulta agrupada dos componentes COM-05 a COM-16. SECURITY INVOKER. Empresa da sessão. Não altera as RPCs legadas de relatório.';

REVOKE ALL ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_dashboard_compras(text, text[], uuid[], jsonb) TO authenticated;
