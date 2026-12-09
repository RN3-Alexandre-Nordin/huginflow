-- DIV-01B homologação DEV. Não é migration.
-- A parte 1 encerra com exceção de propósito: o Postgres desfaz a transação.
-- A parte 2 não roda sozinha. Concorrência exige duas sessões (ver o final do arquivo).
-- Não aplicar em PROD.

-- ========== PARTE 1: cenários 1–20 e 23–34 ==========
DO $div01b$
DECLARE
  v_emp uuid; v_emp_b uuid;
  v_auth uuid := gen_random_uuid();
  v_auth_b uuid := gen_random_uuid();
  v_auth_sem uuid := gen_random_uuid();
  v_auth_sa uuid := gen_random_uuid();
  v_grupo uuid; v_grupo_sem uuid;
  v_forn uuid; v_forn_b uuid;
  v_sku uuid; v_sku_inativo uuid; v_sku_comp uuid; v_sku_sem_un uuid; v_sku_b uuid; v_sku_manual uuid; v_sku_ocr uuid;
  v_ped uuid; v_item uuid; v_caixa uuid; v_caixa2 uuid; v_req uuid; v_id uuid; v_id2 uuid;
  v_fech uuid; v_fech2 uuid;
  v_res jsonb; v_res2 jsonb;
  v_msg text; v_ok boolean;
  v_n int; v_n_mov int; v_n_saldo int; v_n_rec int; v_n_leit int; v_n_depara int;
  v_antes jsonb; v_depois jsonb;
  v_sig text; v_sig_old text;
  v_report jsonb := '[]'::jsonb;
  v_confirmar_md5 text;
BEGIN
  SELECT md5(pg_get_functiondef(p.oid)) INTO v_confirmar_md5
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'com_confirmar_leitura_caixa_importada';

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (v_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth::text || '@div01b.test', crypt('div01b', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
    (v_auth_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth_b::text || '@div01b.test', crypt('div01b', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
    (v_auth_sem, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth_sem::text || '@div01b.test', crypt('div01b', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
    (v_auth_sa, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth_sa::text || '@div01b.test', crypt('div01b', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

  INSERT INTO public.empresas (nome) VALUES ('DIV01B Atlas') RETURNING id INTO v_emp;
  INSERT INTO public.empresas (nome) VALUES ('DIV01B Convencional') RETURNING id INTO v_emp_b;
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin, permissoes)
  VALUES (v_emp, 'DIV01B admin', true, '{}'::jsonb) RETURNING id INTO v_grupo;
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin, permissoes)
  VALUES (v_emp, 'DIV01B sem conferencia', false, '{"compras_pedidos":["view"]}'::jsonb)
  RETURNING id INTO v_grupo_sem;
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  VALUES (v_auth, v_emp, v_auth, 'DIV01B Atlas', 'operador', v_grupo, true);
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin) VALUES (v_emp_b, 'DIV01B B', true);
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  SELECT v_auth_b, v_emp_b, v_auth_b, 'DIV01B Outra', 'operador', g.id, true
  FROM public.grupos_acesso g WHERE g.empresa_id = v_emp_b AND g.nome = 'DIV01B B';
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  VALUES
    (v_auth_sem, v_emp, v_auth_sem, 'DIV01B Sem', 'operador', v_grupo_sem, true),
    (v_auth_sa, v_emp_b, v_auth_sa, 'DIV01B Superadmin outra', 'superadmin', NULL, true);

  INSERT INTO public.empresa_addons (empresa_id, addon_codigo, enabled, commercial_status, quantity, config_json)
  VALUES (v_emp, 'compras', true, 'active', 1, '{}'::jsonb), (v_emp_b, 'compras', true, 'active', 1, '{}'::jsonb);
  INSERT INTO public.com_config (empresa_id, recebimento_importados, planilha_pedido_modelo)
  VALUES (v_emp, true, 'atlas'), (v_emp_b, true, 'padrao');

  INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp, 'Forn DIV01B') RETURNING id INTO v_forn;
  INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp_b, 'Forn DIV01B B') RETURNING id INTO v_forn_b;

  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra, controla_lote, controla_serie)
  VALUES (v_emp, 'SKU-DIV01B', 'Parafuso DIV01B', 'Parafuso sextavado DIV01B', 'UN', 'UN', false, false) RETURNING id INTO v_sku;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra, ativo)
  VALUES (v_emp, 'SKU-DIV01B-OFF', 'Inativo DIV01B', 'SKU inativo DIV01B', 'UN', 'UN', false) RETURNING id INTO v_sku_inativo;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-DIV01B-COMP', 'Da caixa DIV01B', 'Item da composicao', 'UN', 'UN') RETURNING id INTO v_sku_comp;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-DIV01B-NOUNIT', 'Sem unidade DIV01B', 'SKU sem unidade', '', 'UN') RETURNING id INTO v_sku_sem_un;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp_b, 'SKU-DIV01B-B', 'Outra empresa', 'SKU de outra empresa', 'UN', 'UN') RETURNING id INTO v_sku_b;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-DIV01B-MAN', 'Arruela manual DIV01B', 'Arruela lisa DIV01B', 'CX', 'CX') RETURNING id INTO v_sku_manual;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, descricao, unidade_estoque, unidade_compra)
  VALUES (v_emp, 'SKU-DIV01B-OCR', 'Porca OCR DIV01B', 'Porca sextavada DIV01B', 'UN', 'UN') RETURNING id INTO v_sku_ocr;

  INSERT INTO public.cad_sku_depara (empresa_id, sku_id, pessoa_id, codigo_parceiro, ativo)
  VALUES (v_emp, v_sku, v_forn, 'FORN-DIV01B-ALT', true);

  SELECT jsonb_build_object(
    'mov', (SELECT count(*) FROM public.est_movimentos WHERE empresa_id IN (v_emp, v_emp_b)),
    'saldo', (SELECT count(*) FROM public.est_saldos WHERE empresa_id IN (v_emp, v_emp_b)),
    'rec', (SELECT count(*) FROM public.com_recebimentos WHERE empresa_id IN (v_emp, v_emp_b)),
    'leit', (SELECT count(*) FROM public.com_importado_leituras WHERE empresa_id IN (v_emp, v_emp_b))
  ) INTO v_antes;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);

  -- 1 registro oficial e de-para
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem)
    VALUES (v_emp, 'PC-DIV01B-1', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
    VALUES (v_emp, v_ped, v_sku_comp, 'comp', 2, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
    VALUES (v_emp, v_ped, 1, 'CX-DIV01B-1', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
    VALUES (v_emp, v_caixa, v_item, 2);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', 1, gen_random_uuid(), 'sku', NULL);
    v_res2 := public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'FORN-DIV01B-ALT', 2, gen_random_uuid(), 'alternativo', NULL);
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 1, 'ok',
      v_res->>'idempotente' = 'false' AND v_res->>'unidade' = 'UN' AND v_res->>'origem' = 'sku'
      AND v_res2->>'origem' = 'alternativo' AND (v_res2->>'quantidade')::numeric = 2
      AND (SELECT count(*) FROM public.cad_sku_depara d WHERE d.empresa_id = v_emp AND d.sku_id = v_sku) = 1,
      'oficial', v_res, 'alternativo', v_res2));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 1, 'ok', false, 'erro', SQLERRM));
  END;

  -- 2 idempotencia
  BEGIN
    EXECUTE 'RESET ROLE';
    v_req := gen_random_uuid();
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_registrar_produto_fora_caixa(v_caixa, v_sku_ocr, 'SKU-DIV01B-OCR', 1.5, v_req, 'ocr', NULL);
    v_res2 := public.com_registrar_produto_fora_caixa(v_caixa, v_sku_ocr, 'SKU-DIV01B-OCR', 1.5, v_req, 'ocr', NULL);
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO v_n FROM public.com_caixa_produtos_fora WHERE requisicao_id = v_req;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 2, 'ok',
      v_res->>'idempotente' = 'false' AND v_res2->>'idempotente' = 'true'
      AND v_res->>'id' = v_res2->>'id' AND v_res2->>'origem' = 'ocr' AND v_n = 1));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 2, 'ok', false, 'erro', SQLERRM));
  END;

  -- 3 payload incompativel
  BEGIN
    v_msg := NULL;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_ocr, 'SKU-DIV01B-OCR', 9, v_req, 'ocr', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 3, 'ok', v_msg LIKE '%dados diferentes%', 'erro', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 3, 'ok', false, 'erro', SQLERRM));
  END;

  -- 4 varias ocorrencias do mesmo SKU
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', 3, gen_random_uuid(), 'sku', NULL);
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO v_n FROM public.com_caixa_produtos_fora
    WHERE empresa_id = v_emp AND caixa_id = v_caixa AND sku_id = v_sku AND retirada_em IS NULL;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 4, 'ok', v_n >= 3 AND v_res->>'id' IS NOT NULL, 'ativas', v_n));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 4, 'ok', false, 'erro', SQLERRM));
  END;

  -- 5 sku composicao, inexistente, inativo, outra empresa
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_comp, 'SKU-DIV01B-COMP', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_ok := v_msg LIKE '%composi%';
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, gen_random_uuid(), 'SKU-DIV01B', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_ok := v_ok AND v_msg LIKE '%não está ativo%';
    UPDATE public.cad_skus SET ativo = false WHERE id = v_sku_inativo;
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_inativo, 'SKU-DIV01B-OFF', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_ok := v_ok AND v_msg LIKE '%não está ativo%';
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_b, 'SKU-DIV01B-B', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_ok := v_ok AND v_msg LIKE '%não está ativo%';
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 5, 'ok', v_ok, 'ultimo', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 5, 'ok', false, 'erro', SQLERRM));
  END;

  -- 6 quantidades
  BEGIN
    v_ok := true;
    EXECUTE 'SET LOCAL ROLE authenticated';
    FOREACH v_msg IN ARRAY ARRAY['0', '-1', 'NaN', '1.00001', '10000000000'] LOOP
      BEGIN
        PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', v_msg::numeric, gen_random_uuid(), 'sku', NULL);
        v_ok := false;
      EXCEPTION WHEN OTHERS THEN
        v_ok := v_ok AND SQLERRM LIKE '%quantidade%';
      END;
    END LOOP;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', NULL, gen_random_uuid(), 'sku', NULL);
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN
      v_ok := v_ok AND SQLERRM LIKE '%quantidade%';
    END;
    EXECUTE 'RESET ROLE';
    v_msg := NULL;
    BEGIN
      INSERT INTO public.com_caixa_produtos_fora (
        empresa_id, caixa_id, pedido_id, requisicao_id, sku_id, codigo_lido, codigo_normalizado,
        descricao_sku, unidade, quantidade, origem, usuario_id
      ) VALUES (
        v_emp, v_caixa, v_ped, gen_random_uuid(), v_sku, 'X', 'X', 'X', 'UN', 0, 'sku', v_auth
      );
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 6, 'ok', v_ok AND v_msg IS NOT NULL, 'constraint', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 6, 'ok', false, 'erro', SQLERRM));
  END;

  -- 7 codigo nao identifica o SKU
  BEGIN
    v_msg := NULL;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'CODIGO-QUE-NAO-EXISTE', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 7, 'ok', v_msg LIKE '%não corresponde%', 'erro', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 7, 'ok', false, 'erro', SQLERRM));
  END;

  -- 8 retirada logica
  BEGIN
    EXECUTE 'RESET ROLE';
    SELECT id INTO v_id FROM public.com_caixa_produtos_fora
    WHERE caixa_id = v_caixa AND sku_id = v_sku_ocr AND retirada_em IS NULL LIMIT 1;
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_retirar_produto_fora_caixa(v_caixa, v_id);
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 8, 'ok',
      v_res->>'idempotente' = 'false' AND v_res->>'retirada' = 'true'
      AND (SELECT retirada_em IS NOT NULL AND retirada_usuario_id = v_auth FROM public.com_caixa_produtos_fora WHERE id = v_id),
      'id', v_id));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 8, 'ok', false, 'erro', SQLERRM));
  END;

  -- 9 segunda retirada
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res2 := public.com_retirar_produto_fora_caixa(v_caixa, v_id);
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 9, 'ok',
      v_res2->>'idempotente' = 'true' AND v_res2->>'id' = v_res->>'id'
      AND v_res2->>'retirada_em' = v_res->>'retirada_em'));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 9, 'ok', false, 'erro', SQLERRM));
  END;

  -- 26 repetir registro depois da retirada
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res2 := public.com_registrar_produto_fora_caixa(v_caixa, v_sku_ocr, 'SKU-DIV01B-OCR', 1.5, v_req, 'ocr', NULL);
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO v_n FROM public.com_caixa_produtos_fora WHERE requisicao_id = v_req;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 26, 'ok',
      v_res2->>'retirada' = 'true' AND v_res2->>'id' = v_id::text AND v_n = 1
      AND (SELECT retirada_em IS NOT NULL FROM public.com_caixa_produtos_fora WHERE id = v_id)));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 26, 'ok', false, 'erro', SQLERRM));
  END;

  -- 10 invalidar analise e preservar itens
  BEGIN
    EXECUTE 'RESET ROLE';
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_solicitar_fechamento_caixa(v_caixa);
    v_fech := (v_res->>'id')::uuid;
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech;
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_manual, 'SKU-DIV01B-MAN', 1, gen_random_uuid(), 'sku', NULL);
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 10, 'ok',
      (SELECT status FROM public.com_caixa_fechamentos WHERE id = v_fech) = 'invalidada'
      AND (SELECT count(*) FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech) = v_n
      AND v_n >= 1,
      'status', (SELECT status FROM public.com_caixa_fechamentos WHERE id = v_fech),
      'itens_preservados', v_n));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 10, 'ok', false, 'erro', SQLERRM));
  END;

  -- 11 agrupamento e unidade
  BEGIN
    EXECUTE 'RESET ROLE';
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_solicitar_fechamento_caixa(v_caixa);
    EXECUTE 'RESET ROLE';
    v_fech2 := (v_res->>'id')::uuid;
    SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens
    WHERE fechamento_id = v_fech2 AND tipo = 'produto_diferente' AND sku_id = v_sku;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 11, 'ok',
      v_n = 1
      AND (SELECT quantidade_encontrada FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech2 AND sku_id = v_sku) = 6
      AND (SELECT codigo_normalizado FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech2 AND sku_id = v_sku) = 'sku:' || v_sku::text
      AND (SELECT unidade FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech2 AND sku_id = v_sku) = 'UN'
      AND (SELECT observacao IS NULL FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech2 AND sku_id = v_sku)
      AND (SELECT unidade FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech2 AND sku_id = v_sku_manual) = 'CX',
      'qtd_agrupada', (SELECT quantidade_encontrada FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech2 AND sku_id = v_sku)));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 11, 'ok', false, 'erro', SQLERRM));
  END;

  -- 11b unidades diferentes bloqueiam
  BEGIN
    EXECUTE 'RESET ROLE';
    UPDATE public.cad_skus SET unidade_estoque = 'CX' WHERE id = v_sku AND empresa_id = v_emp;
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', 1, gen_random_uuid(), 'sku', NULL);
    v_msg := NULL;
    BEGIN
      PERFORM public.com_solicitar_fechamento_caixa(v_caixa);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    UPDATE public.cad_skus SET unidade_estoque = 'UN' WHERE id = v_sku AND empresa_id = v_emp;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', '11-unidades', 'ok', v_msg LIKE '%unidades incompat%', 'erro', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', '11-unidades', 'ok', false, 'erro', SQLERRM));
  END;

  -- 12 rejeicao preserva itens e nova solicitacao cria outro fechamento
  BEGIN
    EXECUTE 'RESET ROLE';
    DELETE FROM public.com_caixa_produtos_fora
    WHERE caixa_id = v_caixa AND sku_id = v_sku AND unidade = 'CX';
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_solicitar_fechamento_caixa(v_caixa);
    v_fech := (v_res->>'id')::uuid;
    v_res2 := public.com_decidir_fechamento_caixa(v_fech, 'rejeitar', 'homolog DIV01B');
    SELECT count(*) INTO v_n FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech;
    v_res := public.com_solicitar_fechamento_caixa(v_caixa);
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 12, 'ok',
      v_res2->>'status' = 'rejeitada'
      AND v_n >= 1
      AND (SELECT count(*) FROM public.com_caixa_fechamento_itens WHERE fechamento_id = v_fech) = v_n
      AND (v_res->>'id')::uuid IS DISTINCT FROM v_fech
      AND (SELECT status FROM public.com_caixa_fechamentos WHERE id = v_fech) = 'rejeitada'));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 12, 'ok', false, 'erro', SQLERRM));
  END;

  -- 13 assinatura sem ocorrencia ativa coincide com a formula anterior
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem)
    VALUES (v_emp, 'PC-DIV01B-13', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
    VALUES (v_emp, v_ped, v_sku_comp, 'comp', 2, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
    VALUES (v_emp, v_ped, 13, 'CX-DIV01B-13', v_auth) RETURNING id INTO v_caixa2;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
    VALUES (v_emp, v_caixa2, v_item, 2);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id)
    VALUES (v_emp, v_ped, v_item, 'SKU-DIV01B-COMP', 'SKU-DIV01B-COMP', 2, v_caixa2);
    v_sig := public.com_caixa_assinatura_conferencia(v_emp, v_caixa2);
    SELECT md5(
      COALESCE((SELECT string_agg(ci.id::text || ':' || ci.pedido_item_id::text || ':' || COALESCE(ci.quantidade::text, 'null'), '|' ORDER BY ci.id)
                FROM public.com_caixa_itens ci WHERE ci.empresa_id = v_emp AND ci.caixa_id = v_caixa2), '')
      || '#' ||
      COALESCE((SELECT string_agg(l.id::text || ':' || l.pedido_item_id::text || ':' || l.quantidade::text, '|' ORDER BY l.id)
                FROM public.com_importado_leituras l WHERE l.empresa_id = v_emp AND l.caixa_id = v_caixa2), '')
    ) INTO v_sig_old;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 13, 'ok', v_sig = v_sig_old, 'assinatura', v_sig));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 13, 'ok', false, 'erro', SQLERRM));
  END;

  -- 14 sem permissao
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_sem, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ok := true;
    BEGIN
      PERFORM public.com_identificar_codigo_caixa(v_ped, v_caixa2, 'SKU-DIV01B');
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%permiss%'; END;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa2, v_sku, 'SKU-DIV01B', 1, gen_random_uuid(), 'sku', NULL);
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%permiss%'; END;
    BEGIN
      PERFORM public.com_retirar_produto_fora_caixa(v_caixa, v_id);
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%permiss%'; END;
    BEGIN
      PERFORM public.com_solicitar_fechamento_caixa(v_caixa2);
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%permiss%'; END;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 14, 'ok', v_ok));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 14, 'ok', false, 'erro', SQLERRM));
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  END;

  -- 15 superadmin de outra empresa
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_sa, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    SELECT count(*) INTO v_n FROM public.com_caixa_produtos_fora WHERE empresa_id = v_emp;
    v_ok := public.current_user_is_superadmin();
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 15, 'ok',
      v_n = 0 AND (v_msg LIKE '%não encontrada%' OR v_msg LIKE '%não pertence%'),
      'linhas_visiveis', v_n, 'rpc', v_msg,
      'superadmin_na_sessao', v_ok));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 15, 'ok', false, 'erro', SQLERRM));
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  END;

  -- 16 sem modelo atlas
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem)
    VALUES (v_emp_b, 'PC-DIV01B-B', v_forn_b, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
    VALUES (v_emp_b, v_ped, 1, 'CX-DIV01B-B', v_auth_b) RETURNING id INTO v_caixa2;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_b, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa2, v_sku_b, 'SKU-DIV01B-B', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 16, 'ok', v_msg ILIKE '%atlas%', 'erro', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 16, 'ok', false, 'erro', SQLERRM));
  END;

  -- 17 caixa nao aberta
  BEGIN
    EXECUTE 'RESET ROLE';
    UPDATE public.com_caixas SET status = 'lida' WHERE id = v_caixa;
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ok := true;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', 1, gen_random_uuid(), 'sku', NULL);
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%não está aberta%'; END;
    BEGIN
      PERFORM public.com_retirar_produto_fora_caixa(v_caixa, v_id);
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%não está aberta%'; END;
    EXECUTE 'RESET ROLE';
    UPDATE public.com_caixas SET status = 'aberta' WHERE id = v_caixa;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 17, 'ok', v_ok));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 17, 'ok', false, 'erro', SQLERRM));
  END;

  -- 18 e 19 grants e RLS
  BEGIN
    EXECUTE 'RESET ROLE';
    v_msg := NULL;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      INSERT INTO public.com_caixa_produtos_fora (
        empresa_id, caixa_id, pedido_id, requisicao_id, sku_id, codigo_lido, codigo_normalizado,
        descricao_sku, unidade, quantidade, origem, usuario_id
      ) VALUES (v_emp, v_caixa, (SELECT pedido_id FROM public.com_caixas WHERE id = v_caixa), gen_random_uuid(), v_sku, 'Z', 'Z', 'Z', 'UN', 1, 'manual', v_auth);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 18, 'ok',
      NOT has_function_privilege('anon', 'public.com_registrar_produto_fora_caixa(uuid,uuid,text,numeric,uuid,text,text)', 'EXECUTE')
      AND NOT has_function_privilege('service_role', 'public.com_registrar_produto_fora_caixa(uuid,uuid,text,numeric,uuid,text,text)', 'EXECUTE')
      AND has_function_privilege('authenticated', 'public.com_registrar_produto_fora_caixa(uuid,uuid,text,numeric,uuid,text,text)', 'EXECUTE')
      AND has_function_privilege('authenticated', 'public.com_retirar_produto_fora_caixa(uuid,uuid)', 'EXECUTE')
      AND NOT has_function_privilege('anon', 'public.com_retirar_produto_fora_caixa(uuid,uuid)', 'EXECUTE')
      AND NOT has_table_privilege('anon', 'public.com_caixa_produtos_fora', 'SELECT')
      AND NOT has_table_privilege('service_role', 'public.com_caixa_produtos_fora', 'INSERT')));
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 19, 'ok',
      has_table_privilege('authenticated', 'public.com_caixa_produtos_fora', 'SELECT')
      AND NOT has_table_privilege('authenticated', 'public.com_caixa_produtos_fora', 'INSERT')
      AND NOT has_table_privilege('authenticated', 'public.com_caixa_produtos_fora', 'UPDATE')
      AND NOT has_table_privilege('authenticated', 'public.com_caixa_produtos_fora', 'DELETE')
      AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.com_caixa_produtos_fora'::regclass)
      AND v_msg IS NOT NULL,
      'insert_direto', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 18, 'ok', false, 'erro', SQLERRM));
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 19, 'ok', false, 'erro', SQLERRM));
  END;

  -- 20 sem estoque, leitura, recebimento
  BEGIN
    SELECT count(*) INTO v_n_mov FROM public.est_movimentos WHERE empresa_id = v_emp;
    SELECT count(*) INTO v_n_saldo FROM public.est_saldos WHERE empresa_id = v_emp;
    SELECT count(*) INTO v_n_rec FROM public.com_recebimentos WHERE empresa_id = v_emp;
    SELECT count(*) INTO v_n_leit FROM public.com_importado_leituras WHERE empresa_id = v_emp;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 20, 'ok',
      v_n_mov = 0 AND v_n_saldo = 0 AND v_n_rec = 0 AND v_n_leit = 1,
      'mov', v_n_mov, 'saldo', v_n_saldo, 'recebimentos', v_n_rec, 'leituras_fixture', v_n_leit));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 20, 'ok', false, 'erro', SQLERRM));
  END;

  -- 23 fluxo convencional sem ocorrencia
  BEGIN
    EXECUTE 'RESET ROLE';
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_solicitar_fechamento_caixa((SELECT id FROM public.com_caixas WHERE codigo = 'CX-DIV01B-13' AND empresa_id = v_emp));
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 23, 'ok',
      v_res->>'status' = 'aprovada' AND v_res->>'decisao' = 'sem_divergencia'
      AND jsonb_array_length(COALESCE(v_res->'itens', '[]'::jsonb)) = 0));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 23, 'ok', false, 'erro', SQLERRM));
  END;

  -- 24 inativo antes de classificar composicao
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem)
    VALUES (v_emp, 'PC-DIV01B-24', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade)
    VALUES (v_emp, v_ped, v_sku_inativo, 'inativo na caixa', 1, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id)
    VALUES (v_emp, v_ped, 24, 'CX-DIV01B-24', v_auth) RETURNING id INTO v_caixa2;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
    VALUES (v_emp, v_caixa2, v_item, 1);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_identificar_codigo_caixa(v_ped, v_caixa2, 'SKU-DIV01B-OFF');
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 24, 'ok', v_res->>'status' = 'inativo', 'json', v_res));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 24, 'ok', false, 'erro', SQLERRM));
  END;

  -- 25 sem unidade
  BEGIN
    EXECUTE 'RESET ROLE';
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_identificar_codigo_caixa((SELECT pedido_id FROM public.com_caixas WHERE id = v_caixa), v_caixa, 'SKU-DIV01B-NOUNIT');
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_sem_un, 'SKU-DIV01B-NOUNIT', 1, gen_random_uuid(), 'sku', NULL);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 25, 'ok',
      v_res->>'status' = 'sem_unidade' AND v_res->>'unidade' IS NULL AND v_msg LIKE '%unidade de estoque%',
      'json', v_res, 'registro', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 25, 'ok', false, 'erro', SQLERRM));
  END;

  -- 27 outra caixa
  BEGIN
    v_msg := NULL;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.com_retirar_produto_fora_caixa((SELECT id FROM public.com_caixas WHERE codigo = 'CX-DIV01B-13'), v_id);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 27, 'ok', v_msg LIKE '%não encontrada%', 'erro', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 27, 'ok', false, 'erro', SQLERRM));
  END;

  -- 28 json unidade e observacao historica
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, assinatura)
    SELECT empresa_id, id, pedido_id, 'em_analise', v_auth, 'hist-div01b'
    FROM public.com_caixas WHERE codigo = 'CX-DIV01B-13' RETURNING id INTO v_fech;
    INSERT INTO public.com_caixa_fechamento_itens (
      empresa_id, fechamento_id, tipo, quantidade_encontrada, codigo_lido, codigo_normalizado,
      descricao_informada, sku_id, unidade, observacao
    ) VALUES (
      v_emp, v_fech, 'produto_diferente', 1, 'ANTIGO', 'ANTIGO', 'Historico', v_sku, NULL, 'Unidade: CX'
    );
    v_res := public.com_caixa_fechamento_json(v_fech, v_emp);
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 28, 'ok',
      v_res->'itens'->0->>'unidade' IS NULL
      AND v_res->'itens'->0->>'observacao' = 'Unidade: CX'
      AND v_res->'itens'->0 ? 'unidade'));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 28, 'ok', false, 'erro', SQLERRM));
  END;

  -- 29 identidade canonica
  BEGIN
    v_msg := NULL;
    BEGIN
      INSERT INTO public.com_caixa_fechamento_itens (
        empresa_id, fechamento_id, tipo, codigo_lido, descricao_informada, codigo_normalizado, sku_id, quantidade_encontrada
      ) VALUES (v_emp, v_fech, 'produto_diferente', 'X', 'X', 'sku:' || v_sku::text, v_sku_manual, 1);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_ok := v_msg LIKE '%identidade canônica%' OR v_msg LIKE '%colide%';
    v_msg := NULL;
    BEGIN
      INSERT INTO public.com_caixa_fechamento_itens (
        empresa_id, fechamento_id, tipo, codigo_lido, descricao_informada, codigo_normalizado, sku_id, quantidade_encontrada
      ) VALUES (v_emp, v_fech, 'produto_diferente', 'Y', 'Y', 'sku:' || v_sku_manual::text, v_sku_manual, 1);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 29, 'ok', v_ok AND v_msg IS NULL, 'colisao', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 29, 'ok', false, 'erro', SQLERRM));
  END;

  -- 30 manual desconhecido com termo, sem de-para novo
  BEGIN
    SELECT count(*) INTO v_n_depara FROM public.cad_sku_depara WHERE empresa_id = v_emp;
    UPDATE public.com_caixas SET status = 'aberta' WHERE id = v_caixa;
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_registrar_produto_fora_caixa(v_caixa, v_sku_manual, 'ETIQUETA-DESCONHECIDA', 1, gen_random_uuid(), 'manual', 'Arruela lisa');
    v_msg := NULL;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'OUTRA-ETIQUETA', 1, gen_random_uuid(), 'manual', 'produto que nao existe no cadastro');
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 30, 'ok',
      v_res->>'origem' = 'manual' AND v_res->>'codigo_lido' = 'ETIQUETA-DESCONHECIDA'
      AND (SELECT count(*) FROM public.cad_sku_depara WHERE empresa_id = v_emp) = v_n_depara
      AND v_msg LIKE '%não autoriza%',
      'recusa', v_msg));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 30, 'ok', false, 'erro', SQLERRM));
  END;

  -- 31 origem sku/ocr/alternativo nao aceita codigo desconhecido
  BEGIN
    v_ok := true;
    EXECUTE 'SET LOCAL ROLE authenticated';
    FOREACH v_sig IN ARRAY ARRAY['sku', 'alternativo', 'ocr'] LOOP
      BEGIN
        PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'TOTALMENTE-DESCONHECIDO', 1, gen_random_uuid(), v_sig, NULL);
        v_ok := false;
      EXCEPTION WHEN OTHERS THEN
        v_ok := v_ok AND SQLERRM LIKE '%não corresponde%';
      END;
    END LOOP;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 31, 'ok', v_ok));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 31, 'ok', false, 'erro', SQLERRM));
  END;

  -- 33 manual cujo codigo resolve o mesmo SKU
  BEGIN
    SELECT count(*) INTO v_n_depara FROM public.cad_sku_depara WHERE empresa_id = v_emp;
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'FORN-DIV01B-ALT', 1, gen_random_uuid(), 'manual', 'Parafuso');
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 33, 'ok',
      v_res->>'ok' = 'true' AND v_res->>'origem' = 'manual' AND v_res->>'codigo_lido' = 'FORN-DIV01B-ALT'
      AND (SELECT count(*) FROM public.cad_sku_depara WHERE empresa_id = v_emp) = v_n_depara));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 33, 'ok', false, 'erro', SQLERRM));
  END;

  -- 34 substituicao de codigo conhecido
  BEGIN
    v_ok := true;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku_manual, 'SKU-DIV01B', 1, gen_random_uuid(), 'manual', 'Arruela');
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%não corresponde%'; END;
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B-OFF', 1, gen_random_uuid(), 'manual', 'Parafuso');
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%inativo%'; END;
    EXECUTE 'RESET ROLE';
    UPDATE public.cad_skus SET codigo_barras = 'SKU-DIV01B' WHERE id = v_sku_manual AND empresa_id = v_emp;
    EXECUTE 'SET LOCAL ROLE authenticated';
    BEGIN
      PERFORM public.com_registrar_produto_fora_caixa(v_caixa, v_sku, 'SKU-DIV01B', 1, gen_random_uuid(), 'manual', 'Parafuso');
      v_ok := false;
    EXCEPTION WHEN OTHERS THEN v_ok := v_ok AND SQLERRM LIKE '%mais de um SKU%'; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 34, 'ok', v_ok));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 34, 'ok', false, 'erro', SQLERRM));
  END;

  -- 32 funcao de leitura de caixa nao mudou
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 32, 'ok', v_confirmar_md5 = 'add6de8e1132aa733c97068e988c515e', 'md5', v_confirmar_md5));

  -- 21 e 22 nao cabem numa unica sessao
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 21, 'ok', false, 'estado', 'nao_executado_nesta_sessao'));
  v_report := v_report || jsonb_build_array(jsonb_build_object('c', 22, 'ok', false, 'estado', 'nao_executado_nesta_sessao'));

  SELECT jsonb_build_object(
    'mov', (SELECT count(*) FROM public.est_movimentos WHERE empresa_id IN (v_emp, v_emp_b)),
    'saldo', (SELECT count(*) FROM public.est_saldos WHERE empresa_id IN (v_emp, v_emp_b)),
    'rec', (SELECT count(*) FROM public.com_recebimentos WHERE empresa_id IN (v_emp, v_emp_b)),
    'leit', (SELECT count(*) FROM public.com_importado_leituras WHERE empresa_id IN (v_emp, v_emp_b)),
    'fora', (SELECT count(*) FROM public.com_caixa_produtos_fora WHERE empresa_id IN (v_emp, v_emp_b))
  ) INTO v_depois;

  RAISE EXCEPTION 'DIV01B_FIM % ANTES % DEPOIS %', v_report::text, v_antes::text, v_depois::text;
END
$div01b$;
