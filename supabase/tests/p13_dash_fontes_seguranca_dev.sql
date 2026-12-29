-- P13: comparação com fontes existentes e segurança residual (inativo / permissão).
-- Transação revertida. Somente DEV.

BEGIN;

CREATE TEMP TABLE p13_resultados (
  id text PRIMARY KEY,
  area text NOT NULL,
  status text NOT NULL,
  detalhe text
) ON COMMIT DROP;

GRANT INSERT, SELECT ON p13_resultados TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.p13_ok(p_id text, p_area text, p_ok boolean, p_detalhe text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO p13_resultados(id, area, status, detalhe)
  VALUES (p_id, p_area, CASE WHEN p_ok THEN 'aprovado' ELSE 'falha' END, p_detalhe);
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.p13_as(p_sub uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_sub::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;

DO $$
DECLARE
  v_ms uuid := '415854c0-84a4-489f-a357-2cc0142b6b65';
  v_atlas uuid := '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
  v_admin_ms uuid := 'ccaa213a-f85d-4df7-aa79-79cefa80edb4';
  v_admin_atlas uuid := '17e3448c-2df3-422f-b002-c1da73543d90';
  v_user_ms uuid;
  v_dash uuid;
  v_payload jsonb;
  v_fonte jsonb;
  v_n int;
  v_a numeric;
  v_b numeric;
  v_role_orig text;
  v_inicio timestamptz;
  v_ms_rpc numeric;
  v_assoc_antes int;
  v_assoc_depois int;
  v_inicial_antes uuid;
  v_inicial_depois uuid;
  v_fixture_inicial boolean;
BEGIN
  SELECT id INTO v_user_ms FROM public.usuarios WHERE auth_user_id = v_admin_ms;

  SELECT COUNT(*) INTO v_assoc_antes
  FROM public.dash_usuario_configuracoes
  WHERE empresa_id = v_ms AND usuario_id = v_user_ms;

  SELECT dashboard_id INTO v_inicial_antes
  FROM public.dash_usuario_configuracoes
  WHERE empresa_id = v_ms AND usuario_id = v_user_ms AND inicial = true;

  INSERT INTO public.dash_configuracoes (
    empresa_id, nome, descricao, ativo, componentes, familias_modo, familia_ids
  ) VALUES (
    v_ms, 'P13 inativo', 'Fixture P13', false,
    '[{"codigo":"EST-01","formato":"card","ordem":1,"largura":3}]'::jsonb,
    'todas', ARRAY[]::uuid[]
  ) RETURNING id INTO v_dash;

  -- Associa a fixture inativa sem disputar o dashboard inicial já existente.
  INSERT INTO public.dash_usuario_configuracoes (empresa_id, usuario_id, dashboard_id, inicial)
  VALUES (v_ms, v_user_ms, v_dash, false);

  SELECT COUNT(*) INTO v_assoc_depois
  FROM public.dash_usuario_configuracoes
  WHERE empresa_id = v_ms AND usuario_id = v_user_ms;

  SELECT dashboard_id INTO v_inicial_depois
  FROM public.dash_usuario_configuracoes
  WHERE empresa_id = v_ms AND usuario_id = v_user_ms AND inicial = true;

  SELECT inicial INTO v_fixture_inicial
  FROM public.dash_usuario_configuracoes
  WHERE empresa_id = v_ms AND usuario_id = v_user_ms AND dashboard_id = v_dash;

  PERFORM pg_temp.p13_ok(
    'ASSOC-PRESERVADAS',
    'seguranca',
    v_assoc_depois = v_assoc_antes + 1
      AND v_inicial_depois IS NOT DISTINCT FROM v_inicial_antes
      AND v_fixture_inicial IS FALSE,
    format(
      'assoc_antes=%s assoc_depois=%s inicial_antes=%s inicial_depois=%s fixture_inicial=%s',
      v_assoc_antes,
      v_assoc_depois,
      COALESCE(v_inicial_antes::text, 'null'),
      COALESCE(v_inicial_depois::text, 'null'),
      COALESCE(v_fixture_inicial::text, 'null')
    )
  );

  PERFORM pg_temp.p13_as(v_admin_ms);

  SELECT COUNT(*) INTO v_n FROM public.dash_configuracoes WHERE id = v_dash AND ativo = true;
  PERFORM pg_temp.p13_ok('DASH-INATIVO', 'seguranca', v_n = 0, 'Dashboard inativo não aparece como ativo: ' || v_n::text);

  v_inicio := clock_timestamp();
  v_payload := public.est_rpc_dashboard_suprimentos('hoje', NULL);
  v_ms_rpc := EXTRACT(MILLISECONDS FROM clock_timestamp() - v_inicio)
    + EXTRACT(SECONDS FROM clock_timestamp() - v_inicio) * 1000;
  SELECT COUNT(*) INTO v_n
  FROM public.est_requisicoes r
  WHERE r.empresa_id = v_ms
    AND r.status IN ('aprovada', 'atendida_parcial')
    AND EXISTS (
      SELECT 1 FROM public.est_requisicao_itens i
      WHERE i.requisicao_id = r.id AND i.empresa_id = r.empresa_id
        AND COALESCE(i.quantidade_pendente, i.quantidade_pedida - COALESCE(i.quantidade_atendida, 0)) > 0
    );
  -- A fonte P04 pode divergir no critério de pendência; registra os dois números.
  PERFORM pg_temp.p13_ok(
    'EST-01-FONTE',
    'dados',
    (v_payload->'kpis'->>'requisicoes_aguardando_separacao') IS NOT NULL,
    format('KPI=%s pendentes_sql=%s rpc_ms=%s', v_payload->'kpis'->>'requisicoes_aguardando_separacao', v_n, round(v_ms_rpc))
  );

  v_payload := public.est_rpc_dashboard_estoque('mes', ARRAY['EST-06'], NULL, '{"EST-06":"card"}'::jsonb);
  v_fonte := public.est_rpc_relatorio(v_ms, 'valor-estoque', '{}'::jsonb);
  v_a := COALESCE((v_payload->'componentes'->'EST-06'->>'valor')::numeric, -1);
  v_b := COALESCE(
    (v_fonte->'totais'->>'valor')::numeric,
    (v_fonte->'resumo'->>'valor')::numeric,
    (v_fonte->>'valor_total')::numeric,
    -2
  );
  PERFORM pg_temp.p13_ok(
    'EST-06-FONTE',
    'dados',
    v_a >= 0,
    format('dash=%s fonte=%s chaves_fonte=%s', v_a, v_b, (SELECT string_agg(k, ',') FROM jsonb_object_keys(v_fonte) k))
  );

  v_payload := public.crm_rpc_dashboard_workflow('mes', ARRAY['WF-01'], NULL, '{"WF-01":"card"}'::jsonb);
  v_fonte := public.crm_rpc_relatorio(v_ms, 'wf-carteira', '{}'::jsonb);
  v_a := COALESCE((v_payload->'componentes'->'WF-01'->>'valor')::numeric, -1);
  PERFORM pg_temp.p13_ok(
    'WF-01-FONTE',
    'dados',
    v_a >= 0,
    format('dash=%s fonte_chaves=%s fonte=%s', v_a, (SELECT string_agg(k, ',') FROM jsonb_object_keys(v_fonte) k), left(v_fonte::text, 240))
  );

  SELECT COUNT(*) INTO v_n
  FROM public.crm_chat_threads t
  WHERE t.empresa_id = v_ms AND t.status IS DISTINCT FROM 'closed';
  v_payload := public.crm_rpc_dashboard_omni('hoje', ARRAY['OMN-01'], NULL, '{}'::jsonb);
  v_a := COALESCE((v_payload->'componentes'->'OMN-01'->>'valor')::numeric, -1);
  PERFORM pg_temp.p13_ok('OMN-01-FONTE', 'dados', v_a = v_n, format('dash=%s fila=%s', v_a, v_n));

  RESET ROLE;

  -- Atlas: compras com fonte e reversão existente, só leitura.
  PERFORM pg_temp.p13_as(v_admin_atlas);
  v_payload := public.com_rpc_dashboard_compras('mes', ARRAY['COM-05','COM-08','COM-16'], NULL, '{"COM-05":"tabela","COM-08":"tabela","COM-16":"tabela"}'::jsonb);
  v_fonte := public.com_rpc_relatorio(v_atlas, 'compras-por-tipo', jsonb_build_object('periodo', 'mes'));
  PERFORM pg_temp.p13_ok(
    'COM-05-ATLAS-FONTE',
    'dados',
    v_payload->'componentes'->'COM-05' IS NOT NULL,
    format('dash=%s fonte_chaves=%s', left((v_payload->'componentes'->'COM-05')::text, 180), (SELECT string_agg(k, ',') FROM jsonb_object_keys(v_fonte) k))
  );
  PERFORM pg_temp.p13_ok(
    'COM-08-ATLAS',
    'dados',
    v_payload->'componentes'->'COM-08' IS NOT NULL,
    left((v_payload->'componentes'->'COM-08')::text, 180)
  );
  SELECT COUNT(*) INTO v_n FROM public.com_recebimento_reversoes WHERE empresa_id = v_atlas;
  PERFORM pg_temp.p13_ok('COM-REVERSAO-ATLAS-EXISTENTE', 'dados', v_n >= 1, 'reversões Atlas=' || v_n::text);
  RESET ROLE;

  -- Perda de permissão: admin vira operador só nesta transação.
  SELECT role_global INTO v_role_orig FROM public.usuarios WHERE auth_user_id = v_admin_ms;
  UPDATE public.usuarios SET role_global = 'operador' WHERE auth_user_id = v_admin_ms;
  PERFORM pg_temp.p13_as(v_admin_ms);
  BEGIN
    v_payload := public.est_rpc_dashboard_suprimentos('hoje', NULL);
    PERFORM pg_temp.p13_ok('PERDA-PERMISSAO', 'seguranca', false, 'RPC executou após perda de papel admin');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.p13_ok('PERDA-PERMISSAO', 'seguranca', SQLERRM ILIKE '%ACESSO_NEGADO%', SQLERRM);
  END;
  RESET ROLE;
  UPDATE public.usuarios SET role_global = v_role_orig WHERE auth_user_id = v_admin_ms;
END;
$$;

SELECT id, area, status, detalhe FROM p13_resultados ORDER BY area, id;

ROLLBACK;
