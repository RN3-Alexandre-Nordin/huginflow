-- P13: homologação integrada P05–P12-A no DEV.
-- Fixtures isoladas em transação revertida. Não altera dados operacionais persistidos.
-- Executar somente no projeto DEV. Sem produção.

BEGIN;

CREATE TEMP TABLE p13_resultados (
  id text PRIMARY KEY,
  area text NOT NULL,
  status text NOT NULL,
  detalhe text
) ON COMMIT DROP;

GRANT INSERT, SELECT ON p13_resultados TO authenticated;

CREATE OR REPLACE FUNCTION pg_temp.p13_ok(p_id text, p_area text, p_ok boolean, p_detalhe text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO p13_resultados(id, area, status, detalhe)
  VALUES (p_id, p_area, CASE WHEN p_ok THEN 'aprovado' ELSE 'falha' END, p_detalhe);
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.p13_as(p_sub uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_sub::text, true);
  PERFORM set_config('role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
END;
$$;

-- Constantes do tenant de homologação (Monte Sinai) e controles.
-- Admin MS: ccaa213a-f85d-4df7-aa79-79cefa80edb4
-- Operador MS: 68033bb4-4dc3-4cea-8885-6552e8957464
-- Admin Atlas: 17e3448c-2df3-422f-b002-c1da73543d90

DO $$
DECLARE
  v_ms uuid := '415854c0-84a4-489f-a357-2cc0142b6b65';
  v_atlas uuid := '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
  v_admin_ms uuid := 'ccaa213a-f85d-4df7-aa79-79cefa80edb4';
  v_oper_ms uuid := '68033bb4-4dc3-4cea-8885-6552e8957464';
  v_admin_atlas uuid := '17e3448c-2df3-422f-b002-c1da73543d90';
  v_sku_a uuid := '754d9881-85da-4d7f-bbaa-b6d7cdbb333d';
  v_sku_b uuid := 'ace7c63c-46e9-4eb0-9d05-6ea5425492dd';
  v_fam_a uuid := '03b02ae9-a537-4b7c-96be-fd27dd1a354d';
  v_fam_b uuid := '21bc9c6e-ce19-4167-b72a-edb2e4101ddb';
  v_forn uuid := 'd63509f2-4b1c-48dd-8b69-990f370a398e';
  v_canal uuid := '1651ed70-d255-4284-8fbd-66a51a7cfadc';
  v_pedido uuid := 'aaaaaaaa-0000-4000-8000-00000000c001';
  v_item_un uuid := 'aaaaaaaa-0000-4000-8000-00000000c011';
  v_item_cx uuid := 'aaaaaaaa-0000-4000-8000-00000000c012';
  v_rec uuid := 'aaaaaaaa-0000-4000-8000-00000000c021';
  v_rec_item uuid := 'aaaaaaaa-0000-4000-8000-00000000c022';
  v_thread uuid := 'aaaaaaaa-0000-4000-8000-00000000c031';
  v_dash_atlas uuid;
  v_payload jsonb;
  v_erro text;
  v_n int;
  v_unidades int;
  v_com05_todas int;
  v_com05_fam int;
  v_omn07 numeric;
  v_omn05 numeric;
  v_antes int;
  v_depois int;
BEGIN
  -- Fixtures de compras: pedido com duas famílias e duas unidades, recebimento parcial e reversão.
  INSERT INTO public.com_pedidos (
    id, empresa_id, numero, fornecedor_id, tipo, status, valor_total, origem, created_at
  ) VALUES (
    v_pedido, v_ms, 'P13-FIX-001', v_forn, 'consumo', 'recebido_parcial', 30, 'direto', now()
  );

  INSERT INTO public.com_pedido_itens (
    id, empresa_id, pedido_id, sku_id, descricao, quantidade, unidade, preco_unitario
  ) VALUES
    (v_item_un, v_ms, v_pedido, v_sku_a, 'P13 item UN', 10, 'UN', 1),
    (v_item_cx, v_ms, v_pedido, v_sku_b, 'P13 item CX', 4, 'CX', 5);

  INSERT INTO public.com_recebimentos (id, empresa_id, pedido_id, created_at)
  VALUES (v_rec, v_ms, v_pedido, now());

  INSERT INTO public.com_recebimento_itens (
    id, empresa_id, recebimento_id, pedido_item_id, quantidade, quantidade_revertida
  ) VALUES (
    v_rec_item, v_ms, v_rec, v_item_un, 6, 2
  );

  -- Conversa encerrada hoje, aberta no mês anterior.
  INSERT INTO public.crm_chat_threads (
    id, empresa_id, canal_id, external_id, status, created_at, updated_at, opened_at, closed_at, resolved_at
  ) VALUES (
    v_thread, v_ms, v_canal, 'p13-fixture-closed', 'closed',
    (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) - interval '10 days') AT TIME ZONE 'America/Sao_Paulo',
    now(),
    (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')) - interval '10 days') AT TIME ZONE 'America/Sao_Paulo',
    now(),
    now()
  );

  -- Dashboard de outra empresa para acesso direto.
  INSERT INTO public.dash_configuracoes (
    empresa_id, nome, descricao, ativo, componentes, familias_modo, familia_ids
  ) VALUES (
    v_atlas,
    'P13 Atlas isolado',
    'Fixture P13',
    true,
    '[{"codigo":"EST-01","formato":"card","ordem":1,"largura":3}]'::jsonb,
    'todas',
    ARRAY[]::uuid[]
  )
  RETURNING id INTO v_dash_atlas;

  -- Consistência autenticada Monte Sinai
  PERFORM pg_temp.p13_as(v_admin_ms);

  v_payload := public.com_rpc_dashboard_compras(
    'mes',
    ARRAY['COM-05','COM-16'],
    NULL,
    '{"COM-05":"tabela","COM-16":"tabela"}'::jsonb
  );

  SELECT COALESCE(SUM((r->>'quantidade')::int), 0)
    INTO v_com05_todas
  FROM jsonb_array_elements(v_payload->'componentes'->'COM-05'->'registros') r;

  SELECT COUNT(DISTINCT r->>'unidade')
    INTO v_unidades
  FROM jsonb_array_elements(v_payload->'componentes'->'COM-16'->'registros') r
  WHERE r->>'pedido' = 'P13-FIX-001';

  PERFORM pg_temp.p13_ok(
    'COM-MULTI-FAMILIA-TODAS',
    'dados',
    v_com05_todas >= 1,
    'COM-05 em todas as famílias conta o pedido fixture: ' || v_com05_todas::text
  );

  PERFORM pg_temp.p13_ok(
    'COM-UNIDADES-SEPARADAS',
    'dados',
    v_unidades = 2,
    'COM-16 separa UN e CX no pedido fixture: ' || COALESCE(v_unidades, 0)::text
  );

  SELECT COALESCE(SUM((r->>'qtd_recebida')::numeric), 0)
    INTO v_n
  FROM jsonb_array_elements(v_payload->'componentes'->'COM-16'->'registros') r
  WHERE r->>'pedido' = 'P13-FIX-001' AND r->>'unidade' = 'UN';

  PERFORM pg_temp.p13_ok(
    'COM-PARCIAL-REVERSAO',
    'dados',
    v_n = 4,
    'COM-16 UN líquido após receber 6 e reverter 2: ' || COALESCE(v_n, -1)::text
  );

  v_payload := public.com_rpc_dashboard_compras(
    'mes',
    ARRAY['COM-05'],
    ARRAY[v_fam_a],
    '{"COM-05":"tabela"}'::jsonb
  );
  SELECT COALESCE(SUM((r->>'quantidade')::int), 0)
    INTO v_com05_fam
  FROM jsonb_array_elements(v_payload->'componentes'->'COM-05'->'registros') r;

  PERFORM pg_temp.p13_ok(
    'COM-MULTI-FAMILIA-UMA',
    'dados',
    v_com05_fam = 1,
    'COM-05 com uma família conta o pedido uma vez: ' || v_com05_fam::text
  );

  v_payload := public.com_rpc_dashboard_compras(
    'mes',
    ARRAY['COM-05'],
    ARRAY[v_fam_a, v_fam_b],
    '{"COM-05":"tabela"}'::jsonb
  );
  SELECT COALESCE(SUM((r->>'quantidade')::int), 0)
    INTO v_n
  FROM jsonb_array_elements(v_payload->'componentes'->'COM-05'->'registros') r;
  PERFORM pg_temp.p13_ok(
    'COM-MULTI-FAMILIA-DUAS',
    'dados',
    v_n = 1,
    'COM-05 com duas famílias não duplica o pedido: ' || v_n::text
  );

  BEGIN
    v_payload := public.com_rpc_dashboard_compras('mes', ARRAY['COM-08'], NULL, '{}'::jsonb);
    PERFORM pg_temp.p13_ok('COM-08-NAO-ATLAS', 'dados', false, 'COM-08 deveria recusar empresa fora do modelo Atlas');
  EXCEPTION WHEN OTHERS THEN
    v_erro := SQLERRM;
    PERFORM pg_temp.p13_ok(
      'COM-08-NAO-ATLAS',
      'dados',
      v_erro ILIKE '%Atlas%',
      v_erro
    );
  END;

  v_payload := public.crm_rpc_dashboard_omni(
    'mes',
    ARRAY['OMN-05','OMN-07','OMN-08'],
    NULL,
    '{"OMN-05":"linhas","OMN-07":"linhas"}'::jsonb
  );
  v_omn05 := COALESCE((v_payload->'componentes'->'OMN-05'->>'valor')::numeric, -1);
  v_omn07 := COALESCE((v_payload->'componentes'->'OMN-07'->>'valor')::numeric, -1);

  SELECT COUNT(*) INTO v_antes
  FROM public.crm_chat_threads t
  WHERE t.empresa_id = v_ms
    AND t.id = v_thread
    AND (t.opened_at AT TIME ZONE 'America/Sao_Paulo')::date
        BETWEEN (v_payload->>'inicio')::date AND (v_payload->>'fim')::date;

  SELECT COUNT(*) INTO v_depois
  FROM public.crm_chat_threads t
  WHERE t.empresa_id = v_ms
    AND t.id = v_thread
    AND (COALESCE(t.closed_at, t.updated_at) AT TIME ZONE 'America/Sao_Paulo')::date
        BETWEEN (v_payload->>'inicio')::date AND (v_payload->>'fim')::date;

  PERFORM pg_temp.p13_ok(
    'OMN-07-ENCERRAMENTO',
    'dados',
    v_antes = 0 AND v_depois = 1 AND v_omn07 >= 1,
    format('abertura no mês=%s encerramento no mês=%s OMN-07=%s OMN-05=%s', v_antes, v_depois, v_omn07, v_omn05)
  );

  PERFORM pg_temp.p13_ok(
    'OMN-08-SEM-ZERO-FICTICIO',
    'dados',
    (v_payload->'componentes'->'OMN-08'->>'valor') IS NOT NULL
      OR (v_payload->'componentes'->'OMN-08'->>'sem_amostra') = 'true',
    COALESCE((v_payload->'componentes'->'OMN-08')::text, 'ausente')
  );

  v_payload := public.crm_rpc_dashboard_workflow(
    'mes',
    ARRAY['WF-01'],
    NULL,
    '{"WF-01":"rosca"}'::jsonb
  );
  SELECT jsonb_array_length(COALESCE(v_payload->'componentes'->'WF-01'->'series', '[]'::jsonb))
    INTO v_n;
  PERFORM pg_temp.p13_ok(
    'WF-01-CATEGORIAS',
    'dados',
    v_n >= 1,
    'WF-01 rosca devolve ' || v_n::text || ' categorias (consolidação Outros ocorre na apresentação, limite 8)'
  );

  v_payload := public.crm_rpc_dashboard_omni('mes', ARRAY['OMN-01'], ARRAY[v_fam_a], '{}'::jsonb);
  PERFORM pg_temp.p13_ok(
    'OMN-FAMILIAS-INCOMPATIVEIS',
    'dados',
    (v_payload->'componentes'->'OMN-01'->>'tipo') = 'incompativel',
    COALESCE(v_payload->'componentes'->'OMN-01'->>'error', v_payload::text)
  );

  -- Segurança
  SELECT COUNT(*) INTO v_n
  FROM public.dash_configuracoes
  WHERE id = v_dash_atlas;
  PERFORM pg_temp.p13_ok(
    'TENANT-SELECT-DASH-ALHEIO',
    'seguranca',
    v_n = 0,
    'Admin Monte Sinai não lê dashboard Atlas por ID direto: ' || v_n::text
  );

  RESET ROLE;

  PERFORM pg_temp.p13_as(v_oper_ms);
  BEGIN
    v_payload := public.est_rpc_dashboard_estoque('hoje', ARRAY['EST-06'], NULL, '{}'::jsonb);
    PERFORM pg_temp.p13_ok('OPERADOR-RPC-ESTOQUE', 'seguranca', false, 'Operador executou RPC de dashboard');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.p13_ok('OPERADOR-RPC-ESTOQUE', 'seguranca', SQLERRM ILIKE '%ACESSO_NEGADO%', SQLERRM);
  END;
  BEGIN
    v_payload := public.crm_rpc_dashboard_omni('hoje', ARRAY['OMN-01'], NULL, '{}'::jsonb);
    PERFORM pg_temp.p13_ok('OPERADOR-RPC-OMNI', 'seguranca', false, 'Operador executou RPC Omni');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.p13_ok('OPERADOR-RPC-OMNI', 'seguranca', SQLERRM ILIKE '%ACESSO_NEGADO%', SQLERRM);
  END;
  RESET ROLE;

  PERFORM pg_temp.p13_as(v_admin_atlas);
  BEGIN
    v_payload := public.crm_rpc_dashboard_omni('hoje', ARRAY['OMN-01'], NULL, '{}'::jsonb);
    PERFORM pg_temp.p13_ok('ADDON-OMNI-AUSENTE', 'seguranca', false, 'Atlas sem Omni executou a RPC');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.p13_ok('ADDON-OMNI-AUSENTE', 'seguranca', SQLERRM ILIKE '%ACESSO_NEGADO%' OR SQLERRM ILIKE '%Omni%' OR SQLERRM ILIKE '%addon%', SQLERRM);
  END;
  BEGIN
    v_payload := public.crm_rpc_dashboard_workflow('hoje', ARRAY['WF-01'], NULL, '{}'::jsonb);
    PERFORM pg_temp.p13_ok('ADDON-WF-AUSENTE', 'seguranca', false, 'Atlas sem Workflow executou a RPC');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.p13_ok('ADDON-WF-AUSENTE', 'seguranca', SQLERRM ILIKE '%ACESSO_NEGADO%' OR SQLERRM ILIKE '%Workflow%' OR SQLERRM ILIKE '%addon%', SQLERRM);
  END;
  RESET ROLE;

  -- Família de outra empresa
  PERFORM pg_temp.p13_as(v_admin_ms);
  BEGIN
    v_payload := public.est_rpc_dashboard_estoque(
      'hoje',
      ARRAY['EST-06'],
      ARRAY['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']::uuid[],
      '{}'::jsonb
    );
    PERFORM pg_temp.p13_ok('FAMILIA-ALHEIA', 'seguranca', false, 'Família inexistente/alheia foi aceita');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.p13_ok('FAMILIA-ALHEIA', 'seguranca', true, SQLERRM);
  END;
  RESET ROLE;
END;
$$;

SELECT id, area, status, detalhe FROM p13_resultados ORDER BY area, id;

ROLLBACK;
