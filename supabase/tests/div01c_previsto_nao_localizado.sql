-- DIV-01C. Não é migration. Encerra com exceção para desfazer a transação.
-- Executar somente no DEV, depois da migration 20261202143000, com autorização.
-- Não aplicar em PROD.

DO $div01c$
DECLARE
  v_emp uuid; v_emp_b uuid; v_emp_padrao uuid;
  v_auth uuid := gen_random_uuid();
  v_auth_b uuid := gen_random_uuid();
  v_grupo uuid;
  v_forn uuid;
  v_sku_falta uuid; v_sku_zero uuid; v_sku_sobra uuid; v_sku_ok uuid;
  v_sku_lida uuid; v_sku_cego uuid; v_sku_fora uuid;
  v_ped uuid;
  v_item_falta uuid; v_item_zero uuid; v_item_sobra uuid; v_item_ok uuid;
  v_item_lida uuid; v_item_cego uuid;
  v_caixa uuid; v_caixa_ok uuid; v_caixa_mista uuid;
  v_res jsonb; v_res2 jsonb;
  v_fech uuid; v_fech2 uuid;
  v_hist int;
  v_n int;
  v_mov int; v_rec int;
  v_msg text;
  v_report jsonb := '[]'::jsonb;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (v_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth::text || '@div01c.test', crypt('div01c', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
    (v_auth_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth_b::text || '@div01c.test', crypt('div01c', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

  INSERT INTO public.empresas (nome) VALUES ('DIV01C Atlas') RETURNING id INTO v_emp;
  INSERT INTO public.empresas (nome) VALUES ('DIV01C Outra') RETURNING id INTO v_emp_b;
  INSERT INTO public.empresas (nome) VALUES ('DIV01C Padrao') RETURNING id INTO v_emp_padrao;
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin, permissoes)
  VALUES (v_emp, 'DIV01C admin', true, '{}'::jsonb) RETURNING id INTO v_grupo;
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  VALUES (v_auth, v_emp, v_auth, 'DIV01C Atlas', 'operador', v_grupo, true);
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin) VALUES (v_emp_b, 'DIV01C B', true);
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  SELECT v_auth_b, v_emp_b, v_auth_b, 'DIV01C Outra', 'operador', g.id, true
  FROM public.grupos_acesso g WHERE g.empresa_id = v_emp_b AND g.nome = 'DIV01C B';
  INSERT INTO public.empresa_addons (empresa_id, addon_codigo, enabled, commercial_status, quantity, config_json)
  VALUES
    (v_emp, 'compras', true, 'active', 1, '{}'::jsonb),
    (v_emp_b, 'compras', true, 'active', 1, '{}'::jsonb),
    (v_emp_padrao, 'compras', true, 'active', 1, '{}'::jsonb);
  INSERT INTO public.com_config (empresa_id, recebimento_importados, planilha_pedido_modelo)
  VALUES (v_emp, true, 'atlas'), (v_emp_b, true, 'atlas'), (v_emp_padrao, true, 'padrao');
  INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp, 'Forn DIV01C') RETURNING id INTO v_forn;

  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-FALTA', 'Falta parcial', 'Falta parcial DIV01C', 'UN', 'UN') RETURNING id INTO v_sku_falta;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-ZERO', 'Falta integral', 'Falta integral DIV01C', 'UN', 'UN') RETURNING id INTO v_sku_zero;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-SOBRA', 'Sobra', 'Sobra DIV01C', 'UN', 'UN') RETURNING id INTO v_sku_sobra;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-OK', 'Conferido', 'Conferido DIV01C', 'UN', 'UN') RETURNING id INTO v_sku_ok;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-LIDA', 'Qtd desconhecida lida', 'Lida sem prevista', 'CX', 'CX') RETURNING id INTO v_sku_lida;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-CEGO', 'Qtd desconhecida sem leitura', 'Sem leitura e sem prevista', 'UN', 'UN') RETURNING id INTO v_sku_cego;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-01C-FORA', 'Fora da caixa', 'Produto fora DIV01C', 'UN', 'UN') RETURNING id INTO v_sku_fora;

  INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem)
  VALUES (v_emp, 'PC-DIV01C', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;

  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp, v_ped, v_sku_falta, 'Falta parcial DIV01C', 10, 'UN') RETURNING id INTO v_item_falta;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp, v_ped, v_sku_zero, 'Falta integral DIV01C', 5, 'UN') RETURNING id INTO v_item_zero;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp, v_ped, v_sku_sobra, 'Sobra DIV01C', 2, 'UN') RETURNING id INTO v_item_sobra;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp, v_ped, v_sku_ok, 'Conferido DIV01C', 8, 'UN') RETURNING id INTO v_item_ok;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp, v_ped, v_sku_lida, 'Lida sem prevista', 4, 'CX') RETURNING id INTO v_item_lida;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp, v_ped, v_sku_cego, 'Sem leitura e sem prevista', 9, 'UN') RETURNING id INTO v_item_cego;

  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
  VALUES (v_emp, v_ped, 1, 'CX-DIV01C-MISTA', v_auth) RETURNING id INTO v_caixa_mista;
  INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES
    (v_emp, v_caixa_mista, v_item_falta, 10),
    (v_emp, v_caixa_mista, v_item_zero, 5),
    (v_emp, v_caixa_mista, v_item_sobra, 2),
    (v_emp, v_caixa_mista, v_item_ok, 8),
    (v_emp, v_caixa_mista, v_item_lida, NULL),
    (v_emp, v_caixa_mista, v_item_cego, NULL);
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id)
  VALUES
    (v_emp, v_ped, v_item_falta, 'SKU-01C-FALTA', 'SKU-01C-FALTA', 4, v_caixa_mista),
    (v_emp, v_ped, v_item_sobra, 'SKU-01C-SOBRA', 'SKU-01C-SOBRA', 6, v_caixa_mista),
    (v_emp, v_ped, v_item_ok, 'SKU-01C-OK', 'SKU-01C-OK', 8, v_caixa_mista),
    (v_emp, v_ped, v_item_lida, 'SKU-01C-LIDA', 'SKU-01C-LIDA', 3, v_caixa_mista);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.com_registrar_produto_fora_caixa(v_caixa_mista, v_sku_fora, 'SKU-01C-FORA', 1, gen_random_uuid(), 'sku', NULL);
  v_res := public.com_solicitar_fechamento_caixa(v_caixa_mista);
  EXECUTE 'RESET ROLE';
  v_fech := (v_res->>'id')::uuid;

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND empresa_id = v_emp AND tipo = 'falta' AND pedido_item_id = v_item_falta
    AND quantidade_prevista = 10 AND quantidade_encontrada = 4 AND diferenca = 6;
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'falta_parcial', 'ok', v_n = 1));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND tipo = 'falta' AND pedido_item_id = v_item_zero
    AND quantidade_prevista = 5 AND quantidade_encontrada = 0 AND diferenca = 5;
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'falta_integral', 'ok', v_n = 1));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND tipo = 'sobra' AND pedido_item_id = v_item_sobra
    AND quantidade_prevista = 2 AND quantidade_encontrada = 6 AND diferenca = 4;
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'sobra', 'ok', v_n = 1));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND pedido_item_id = v_item_ok;
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'conferido_integral', 'ok', v_n = 0));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND pedido_item_id = v_item_lida;
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'desconhecida_com_leitura', 'ok', v_n = 0));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND tipo = 'previsto_nao_localizado' AND pedido_item_id = v_item_cego
    AND quantidade_prevista IS NULL AND quantidade_encontrada = 0 AND diferenca IS NULL
    AND sku_id = v_sku_cego AND unidade = 'UN' AND descricao_informada = 'Sem leitura e sem prevista'
    AND codigo_lido = 'SKU-01C-CEGO';
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'desconhecida_sem_leitura', 'ok', v_n = 1));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND tipo = 'produto_diferente' AND sku_id = v_sku_fora AND quantidade_encontrada = 1;
  v_report := v_report || jsonb_build_array(jsonb_build_object(
    'c', 'multiplas_inclusive_fora',
    'ok', v_n = 1 AND v_res->>'status' = 'em_analise' AND jsonb_array_length(v_res->'itens') = 5
  ));

  EXECUTE 'SET LOCAL ROLE authenticated';
  v_res2 := public.com_decidir_fechamento_caixa(v_fech, 'rejeitar', 'revisar DIV01C');
  v_res := public.com_solicitar_fechamento_caixa(v_caixa_mista);
  EXECUTE 'RESET ROLE';
  v_fech2 := (v_res->>'id')::uuid;
  SELECT count(*) INTO v_n FROM public.com_caixa_fechamentos
  WHERE empresa_id = v_emp AND caixa_id = v_caixa_mista;
  SELECT count(*) INTO v_hist FROM public.com_caixa_fechamentos
  WHERE empresa_id = v_emp AND caixa_id = v_caixa_mista AND status = 'rejeitada';
  v_report := v_report || jsonb_build_array(jsonb_build_object(
    'c', 'rejeicao_nova_solicitacao_historico',
    'ok', v_res2->>'status' = 'rejeitada' AND v_res->>'id' IS DISTINCT FROM v_fech::text
      AND v_res->>'status' = 'em_analise' AND v_n = 2 AND v_hist = 1
  ));

  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
  VALUES (v_emp, v_ped, 2, 'CX-DIV01C-OK', v_auth) RETURNING id INTO v_caixa_ok;
  INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
  VALUES (v_emp, v_caixa_ok, v_item_ok, 8);
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id)
  VALUES (v_emp, v_ped, v_item_ok, 'SKU-01C-OK', 'SKU-01C-OK', 8, v_caixa_ok);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v_res := public.com_solicitar_fechamento_caixa(v_caixa_ok);
  EXECUTE 'RESET ROLE';
  v_report := v_report || jsonb_build_array(jsonb_build_object(
    'c', 'somente_conhecida_integral',
    'ok', v_res->>'status' = 'aprovada' AND v_res->>'decisao' = 'sem_divergencia' AND jsonb_array_length(v_res->'itens') = 0
  ));

  v_msg := NULL;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_b, 'role', 'authenticated')::text, true);
    PERFORM public.com_solicitar_fechamento_caixa(v_caixa_mista);
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'isolamento_empresa', 'ok', v_msg LIKE '%não encontrada%', 'erro', v_msg));

  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND tipo = 'previsto_nao_localizado' AND pedido_item_id = v_item_cego
    AND quantidade_encontrada = 0 AND codigo_lido = 'SKU-01C-CEGO'
    AND descricao_informada = 'Sem leitura e sem prevista' AND unidade = 'UN';
  v_msg := NULL;
  BEGIN
    UPDATE public.com_caixa_fechamento_itens
    SET quantidade_encontrada = NULL
    WHERE fechamento_id = v_fech AND tipo = 'previsto_nao_localizado' AND pedido_item_id = v_item_cego;
  EXCEPTION WHEN check_violation THEN v_msg := SQLERRM; END;
  v_report := v_report || jsonb_build_array(jsonb_build_object(
    'c', 'constraint_encontrada_nula',
    'ok', v_msg IS NOT NULL AND v_n = 1,
    'erro', v_msg
  ));
  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = v_fech AND tipo = 'previsto_nao_localizado' AND pedido_item_id = v_item_cego
    AND quantidade_encontrada = 0 AND codigo_lido = 'SKU-01C-CEGO'
    AND descricao_informada = 'Sem leitura e sem prevista' AND unidade = 'UN';
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'snapshot_preservado_apos_rejeicao', 'ok', v_n = 1));

  UPDATE public.com_caixa_fechamentos
  SET status = 'aprovada', decisao = 'aprovada', decisor_id = v_auth, decidida_em = now()
  WHERE id = v_fech2 AND empresa_id = v_emp;
  INSERT INTO public.com_caixa_efetivacoes (
    empresa_id, requisicao_id, caixa_id, modalidade, local_id, assinatura, recebimento_id, resultado, fechamento_id
  ) VALUES (
    v_emp, gen_random_uuid(), v_caixa_mista, 'nenhum', NULL, 'div01c', NULL, '{}'::jsonb, v_fech2
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_n FROM public.com_vw_relatorio_divergencias_caixa
  WHERE caixa = 'CX-DIV01C-MISTA' AND tipo_codigo = 'previsto_nao_localizado'
    AND qtd_divergente IS NULL AND qtd_prevista IS NULL AND qtd_fisica = 0
    AND codigo = 'SKU-01C-CEGO' AND descricao = 'Sem leitura e sem prevista' AND unidade = 'UN';
  EXECUTE 'RESET ROLE';
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'relatorio_tipo_diferenca_nula', 'ok', v_n = 1));

  UPDATE public.cad_skus SET codigo = '   ' WHERE id = v_sku_cego AND empresa_id = v_emp;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
  VALUES (v_emp, v_ped, 3, 'CX-DIV01C-SEMCOD', v_auth) RETURNING id INTO v_caixa;
  INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
  VALUES (v_emp, v_caixa, v_item_cego, NULL);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  v_res2 := public.com_solicitar_fechamento_caixa(v_caixa);
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
  WHERE fechamento_id = (v_res2->>'id')::uuid AND tipo = 'previsto_nao_localizado'
    AND codigo_lido IS NULL AND descricao_informada = 'Sem leitura e sem prevista';
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'codigo_ausente_nao_inventado', 'ok', v_n = 1));

  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin) VALUES (v_emp_padrao, 'DIV01C P', true) RETURNING id INTO v_grupo;
  UPDATE public.usuarios SET empresa_id = v_emp_padrao, grupo_id = v_grupo WHERE id = v_auth;
  INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp_padrao, 'Forn DIV01C P') RETURNING id INTO v_forn;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp_padrao, 'SKU-01C-P', 'Padrao', 'Item padrao', 'UN', 'UN') RETURNING id INTO v_sku_ok;
  INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem)
  VALUES (v_emp_padrao, 'PC-DIV01C-P', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
  VALUES (v_emp_padrao, v_ped, v_sku_ok, 'Item padrao', 1, 'UN') RETURNING id INTO v_item_ok;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
  VALUES (v_emp_padrao, v_ped, 1, 'CX-DIV01C-P', v_auth) RETURNING id INTO v_caixa;
  INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
  VALUES (v_emp_padrao, v_caixa, v_item_ok, NULL);
  v_msg := NULL;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    PERFORM public.com_solicitar_fechamento_caixa(v_caixa);
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  EXECUTE 'RESET ROLE';
  UPDATE public.usuarios SET empresa_id = v_emp WHERE id = v_auth;
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 'modelo_convencional', 'ok', v_msg ILIKE '%Atlas%', 'erro', v_msg));

  SELECT count(*) INTO v_mov FROM public.est_movimentos WHERE empresa_id IN (v_emp, v_emp_b, v_emp_padrao);
  SELECT count(*) INTO v_rec FROM public.com_recebimentos WHERE empresa_id IN (v_emp, v_emp_b, v_emp_padrao);
  SELECT count(*) INTO v_n FROM public.est_saldos WHERE empresa_id IN (v_emp, v_emp_b, v_emp_padrao);
  v_report := v_report || jsonb_build_array(jsonb_build_object(
    'c', 'sem_estoque_nem_recebimento',
    'ok', v_mov = 0 AND v_rec = 0 AND v_n = 0
      AND NOT EXISTS (SELECT 1 FROM public.est_lotes_produto WHERE empresa_id IN (v_emp, v_emp_b, v_emp_padrao))
  ));

  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_report) e WHERE (e->>'ok')::boolean IS NOT TRUE) THEN
    RAISE EXCEPTION 'DIV01C_FALHA %', v_report::text;
  END IF;
  RAISE EXCEPTION 'DIV01C_OK %', v_report::text;
END
$div01c$;
