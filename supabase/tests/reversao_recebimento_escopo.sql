-- Prova de escopo. Roda em transação e desfaz com exceção controlada.
-- Não apaga movimentações. Identificadores exclusivos por execução.
-- Uso: executar o arquivo inteiro. O erro RESULTADO carrega o log e o ROLLBACK é da transação abortada.

DO $escopo$
DECLARE
  v_auth uuid := '1dd9bf08-510d-49c6-accc-65474709b9cc';
  v_sfx text := to_char(clock_timestamp(), 'HH24MISSMS');
  v_emp uuid;
  v_user uuid;
  v_sku uuid;
  v_local uuid;
  v_local2 uuid;
  v_ped uuid;
  v_item uuid;
  v_item2 uuid;
  v_rec uuid;
  v_ri uuid;
  v_cx1 uuid;
  v_cx2 uuid;
  v_l1 uuid;
  v_l2 uuid;
  v_mov uuid;
  v_mov2 uuid;
  v_out jsonb;
  v_log jsonb := '[]'::jsonb;
  v_antes numeric;
  v_depois numeric;
  v_n int;
BEGIN
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_auth::text, true);
  SELECT u.empresa_id, u.id INTO v_emp, v_user FROM public.usuarios u WHERE u.auth_user_id = v_auth;
  IF v_emp IS NULL THEN RAISE EXCEPTION 'sessao de teste ausente'; END IF;

  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome)
  VALUES (v_emp, 'RX' || v_sfx, 'RX local') RETURNING id INTO v_local;
  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome)
  VALUES (v_emp, 'RY' || v_sfx, 'RY local') RETURNING id INTO v_local2;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque)
  VALUES (v_emp, 'RS' || v_sfx, 'RX sku', 'UN') RETURNING id INTO v_sku;

  -- 1 e 3. Mesmo SKU, duas caixas, mesmo item comercial agregado em dois recebimentos.
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'RX' || v_sfx, 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'A', 25, v_sku, 'UN') RETURNING id INTO v_item;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 6, p_documento => 'RX' || v_sfx, p_origem => 'lote_tela', p_motivo => 'cx98a', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov := (v_out->>'movimento_id')::uuid;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 4, p_documento => 'RX' || v_sfx, p_origem => 'lote_tela', p_motivo => 'cx98b', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov2 := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 10) RETURNING id INTO v_ri;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status, recebimento_id)
  VALUES (v_emp, v_ped, (100000000 + (random()*1000000)::int), 'VRQ98-' || v_sfx, 'lida', v_rec) RETURNING id INTO v_cx1;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'A1', 'A1', 6, 6, 0, v_local, v_cx1, v_mov) RETURNING id INTO v_l1;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'A2', 'A2', 4, 4, 0, v_local, v_cx1, v_mov2) RETURNING id INTO v_l2;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 15, p_documento => 'RX' || v_sfx, p_origem => 'lote_tela', p_motivo => 'cx99', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov2 := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 15);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status, recebimento_id)
  VALUES (v_emp, v_ped, (200000000 + (random()*1000000)::int), 'VRQ99-' || v_sfx, 'lida', v_rec) RETURNING id INTO v_cx2;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'B', 'B', 15, 15, 0, v_local, v_cx2, v_mov2);

  SELECT quantidade INTO v_antes FROM public.est_saldos
  WHERE empresa_id = v_emp AND sku_id = v_sku AND local_id = v_local AND lote_produto_id IS NULL AND serie_id IS NULL;

  -- 6 acima da líquida
  v_out := public.com_resolver_reversao_recebimento(v_emp, 'sku', v_ped, v_ri, v_cx1, 11, NULL);
  IF (v_out->>'ok')::boolean IS DISTINCT FROM false OR v_out->'impedimentos'->>0 NOT LIKE '%maior que a quantidade%' THEN
    RAISE EXCEPTION '6 %', v_out->'impedimentos';
  END IF;

  -- 7 fração em UN inteira
  v_out := public.com_resolver_reversao_recebimento(v_emp, 'sku', v_ped, v_ri, v_cx1, 1.5, NULL);
  IF v_out->'impedimentos'->>0 NOT LIKE '%precisão%' THEN
    RAISE EXCEPTION '7 %', v_out->'impedimentos';
  END IF;

  -- 2 e 4. 4 unidades na caixa 98, duas leituras 6 e 4, aloca a primeira inteira? ordem por id: 6 depois 4, então 4 sai da primeira leitura.
  v_out := public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'parcial caixa 98', v_ri, v_cx1, 4, NULL, NULL);
  IF (SELECT COALESCE(quantidade_recebida,0) - quantidade_revertida FROM public.com_importado_leituras WHERE id = v_l1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '4 leitura 1 %', (SELECT quantidade_revertida FROM public.com_importado_leituras WHERE id = v_l1);
  END IF;
  IF (SELECT quantidade_revertida FROM public.com_importado_leituras WHERE id = v_l2) IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION '4 leitura 2 alterada';
  END IF;
  IF (SELECT COALESCE(quantidade_recebida,0) - quantidade_revertida FROM public.com_importado_leituras WHERE caixa_id = v_cx2) IS DISTINCT FROM 15 THEN
    RAISE EXCEPTION '1 outra caixa alterada';
  END IF;
  SELECT quantidade INTO v_depois FROM public.est_saldos
  WHERE empresa_id = v_emp AND sku_id = v_sku AND local_id = v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  IF v_antes - v_depois IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION '9 saldo % -> %', v_antes, v_depois;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.est_movimentos WHERE id = v_mov AND quantidade = 6 AND tipo = 'entrada') THEN
    RAISE EXCEPTION '16 entrada original alterada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.com_recebimento_reversao_itens i
    JOIN public.est_movimentos m ON m.id = i.movimento_compensatorio_id
    WHERE i.movimento_original_id = v_mov AND m.tipo = 'saida' AND m.motivo_codigo = 'reversao_recebimento' AND i.quantidade_estoque = 4
  ) THEN
    RAISE EXCEPTION '17 sem vinculo compensatorio';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', '1-4-9-16-17', 'ok', true, 'antes', v_antes, 'depois', v_depois));

  -- 5 sucessiva
  PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'segunda parcial', v_ri, v_cx1, 2, NULL, NULL);
  IF (SELECT quantidade - quantidade_revertida FROM public.com_recebimento_itens WHERE id = v_ri) IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION '5 liquida do item';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 5, 'ok', true, 'liquida', 4));

  -- 24 idempotencia
  DECLARE v_sol uuid := gen_random_uuid(); BEGIN
    v_out := public.com_reverter_recebimento('sku', v_ped, v_sol, 'idem', v_ri, v_cx1, 1, NULL, NULL);
    IF (v_out->>'idempotente')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION '24 primeira'; END IF;
    v_out := public.com_reverter_recebimento('sku', v_ped, v_sol, 'idem', v_ri, v_cx1, 1, NULL, NULL);
    IF (v_out->>'idempotente')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION '24 segunda %', v_out->>'idempotente'; END IF;
  END;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 24, 'ok', true));

  -- 26 assinatura divergente
  v_out := public.com_resolver_reversao_recebimento(v_emp, 'sku', v_ped, v_ri, v_cx1, 1, NULL);
  BEGIN
    PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'assinatura', v_ri, v_cx1, 1, NULL, 'diferente');
    RAISE EXCEPTION '26 nao bloqueou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%mudaram desde a simulação%' THEN RAISE; END IF;
  END;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 26, 'ok', true));

  -- 12 origens distintas
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'RO' || v_sfx, 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'origens', 5, v_sku, 'UN') RETURNING id INTO v_item2;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item2, 5) RETURNING id INTO v_ri;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 2, p_documento => 'RO' || v_sfx, p_origem => 'lote_tela', p_motivo => 'o1', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, (300000000 + (random()*1000000)::int), 'RO-' || v_sfx, 'lida') RETURNING id INTO v_cx1;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item2, v_rec, 'O1', 'O1', 2, 2, 0, v_local, v_cx1, (v_out->>'movimento_id')::uuid) RETURNING id INTO v_l1;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local2, p_quantidade => 3, p_documento => 'RO' || v_sfx, p_origem => 'lote_tela', p_motivo => 'o2', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item2, v_rec, 'O2', 'O2', 3, 3, 0, v_local2, v_cx1, (v_out->>'movimento_id')::uuid) RETURNING id INTO v_l2;
  v_out := public.com_resolver_reversao_recebimento(v_emp, 'sku', v_ped, v_ri, v_cx1, 2, NULL);
  IF v_out->'impedimentos'->>0 NOT LIKE '%Selecione a origem%' THEN
    RAISE EXCEPTION '12 %', v_out->'impedimentos';
  END IF;
  v_out := public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'so local 2', v_ri, v_cx1, 2, ARRAY[v_l2], NULL);
  IF (SELECT quantidade_revertida FROM public.com_importado_leituras WHERE id = v_l1) <> 0 THEN
    RAISE EXCEPTION '12 mexeu na outra origem';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 12, 'ok', true));

  -- 8 manual sem estoque
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'RM' || v_sfx, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'manual', 5, v_sku, 'UN') RETURNING id INTO v_item;
  PERFORM public.com_registrar_recebimento_manual(v_ped, 'manual', jsonb_build_array(jsonb_build_object('pedido_item_id', v_item, 'quantidade', 5)), gen_random_uuid());
  SELECT ri.id INTO v_ri FROM public.com_recebimento_itens ri
  JOIN public.com_recebimentos r ON r.id = ri.recebimento_id WHERE r.pedido_id = v_ped;
  v_out := public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'manual parcial', v_ri, NULL, 2, NULL, NULL);
  IF (v_out->'linhas'->0->>'cenario') IS DISTINCT FROM 'sem_estoque' THEN RAISE EXCEPTION '8 %', v_out->'linhas'->0; END IF;
  IF (SELECT quantidade - quantidade_revertida FROM public.com_recebimento_itens WHERE id = v_ri) IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION '8 liquida';
  END IF;
  v_n := (SELECT count(*) FROM public.est_movimentos m WHERE m.empresa_id = v_emp AND m.documento = 'RM' || v_sfx AND m.motivo_codigo = 'reversao_recebimento');
  IF v_n <> 0 THEN RAISE EXCEPTION '8 gerou estoque'; END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', '8-30', 'ok', true));

  -- 13 saldo insuficiente
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'RB' || v_sfx, 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'bloqueio', 5, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 5) RETURNING id INTO v_ri;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local2, p_quantidade => 5, p_documento => 'RB' || v_sfx, p_origem => 'lote_tela', p_motivo => 'b', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, (400000000 + (random()*1000000)::int), 'RB-' || v_sfx, 'lida') RETURNING id INTO v_cx1;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'BL', 'BL', 5, 5, 0, v_local2, v_cx1, (v_out->>'movimento_id')::uuid);
  UPDATE public.est_saldos SET quantidade = 1
  WHERE empresa_id = v_emp AND sku_id = v_sku AND local_id = v_local2 AND lote_produto_id IS NULL AND serie_id IS NULL;
  BEGIN
    PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'saldo', v_ri, v_cx1, 5, NULL, NULL);
    RAISE EXCEPTION '13 nao bloqueou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Saldo insuficiente%' THEN RAISE; END IF;
  END;
  IF (SELECT quantidade_revertida FROM public.com_recebimento_itens WHERE id = v_ri) <> 0 THEN
    RAISE EXCEPTION '13 persistiu';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', '13-25', 'ok', true));

  -- 14 sem movimento
  UPDATE public.com_importado_leituras SET movimento_id = NULL WHERE caixa_id = v_cx1;
  v_out := public.com_resolver_reversao_recebimento(v_emp, 'sku', v_ped, v_ri, v_cx1, 1, NULL);
  IF v_out->'impedimentos'->>0 NOT LIKE '%Rastreabilidade insuficiente%' THEN
    RAISE EXCEPTION '14 %', v_out->'impedimentos';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 14, 'ok', true));

  RAISE EXCEPTION 'RESULTADO %', v_log;
END;
$escopo$;
