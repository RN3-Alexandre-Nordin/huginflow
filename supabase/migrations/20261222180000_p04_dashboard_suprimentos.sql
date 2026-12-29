-- P04: dashboard gerencial de Suprimentos.
-- Preferência individual em usuarios, RPC agregadora SECURITY INVOKER.
-- Não altera RLS, grants de usuarios, P01, P02, P03 nem processos operacionais.

ALTER TABLE public.usuarios
  ADD COLUMN IF NOT EXISTS dashboard_gerencial_preferido text NOT NULL DEFAULT 'geral';

ALTER TABLE public.usuarios
  DROP CONSTRAINT IF EXISTS usuarios_dashboard_gerencial_preferido_check;

ALTER TABLE public.usuarios
  ADD CONSTRAINT usuarios_dashboard_gerencial_preferido_check
  CHECK (dashboard_gerencial_preferido IN ('geral', 'suprimentos'));

COMMENT ON COLUMN public.usuarios.dashboard_gerencial_preferido IS
  'Visão do dashboard gerencial do administrador: geral ou suprimentos. Default geral.';

CREATE OR REPLACE FUNCTION public.usr_rpc_salvar_dashboard_gerencial_preferido(
  p_preferencia text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_usuario_id uuid;
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
  v_preferencia text := btrim(COALESCE(p_preferencia, ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF v_preferencia NOT IN ('geral', 'suprimentos') THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: preferência deve ser geral ou suprimentos.';
  END IF;

  SELECT u.id, u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO v_usuario_id, v_empresa_id, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid();

  IF NOT FOUND OR v_ativo IS NOT TRUE OR v_usuario_id IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: preferência disponível apenas ao administrador da empresa.';
  END IF;

  IF v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: empresa da sessão não encontrada.';
  END IF;

  UPDATE public.usuarios
     SET dashboard_gerencial_preferido = v_preferencia
   WHERE id = v_usuario_id
     AND auth_user_id = auth.uid()
     AND empresa_id = v_empresa_id
     AND role_global = 'admin';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: não foi possível gravar a preferência.';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'dashboard_gerencial_preferido', v_preferencia
  );
END;
$$;

COMMENT ON FUNCTION public.usr_rpc_salvar_dashboard_gerencial_preferido(text) IS
  'Grava somente dashboard_gerencial_preferido do administrador autenticado. Não amplia UPDATE em usuarios.';

REVOKE ALL ON FUNCTION public.usr_rpc_salvar_dashboard_gerencial_preferido(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.usr_rpc_salvar_dashboard_gerencial_preferido(text) FROM anon;
REVOKE ALL ON FUNCTION public.usr_rpc_salvar_dashboard_gerencial_preferido(text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.usr_rpc_salvar_dashboard_gerencial_preferido(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.est_rpc_dashboard_suprimentos(
  p_periodo text DEFAULT 'hoje'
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

  v_p02 := public.com_rpc_necessidade_compras(
    v_empresa_id,
    jsonb_build_object('limit', 1, 'offset', 0)
  );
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

COMMENT ON FUNCTION public.est_rpc_dashboard_suprimentos(text) IS
  'Dashboard gerencial de Suprimentos. SECURITY INVOKER, RLS ativo. Agrega KPIs e previsão de recebimentos em uma chamada. Reutiliza o resumo Comprar do P02.';

REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text) FROM anon;
REVOKE ALL ON FUNCTION public.est_rpc_dashboard_suprimentos(text) FROM service_role;
GRANT EXECUTE ON FUNCTION public.est_rpc_dashboard_suprimentos(text) TO authenticated;
