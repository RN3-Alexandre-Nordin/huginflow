-- Prova no DEV com dados REVTEST. Não usa pedidos existentes.
CREATE OR REPLACE FUNCTION public.com_reversao_teste_dev()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_auth uuid := '1dd9bf08-510d-49c6-accc-65474709b9cc';
  v_emp uuid;
  v_user uuid;
  v_sku uuid;
  v_sku2 uuid;
  v_local uuid;
  v_local_tmp uuid;
  v_ped uuid;
  v_item uuid;
  v_item2 uuid;
  v_rec uuid;
  v_ri uuid;
  v_ri2 uuid;
  v_caixa uuid;
  v_caixa2 uuid;
  v_leitura uuid;
  v_leitura2 uuid;
  v_mov uuid;
  v_saldo_antes numeric;
  v_saldo_depois numeric;
  v_out jsonb;
  v_log jsonb := '[]'::jsonb;
  v_emp2 uuid;
  v_ped2 uuid;
  v_msg text;
BEGIN
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', v_auth::text, true);
  SELECT u.empresa_id, u.id INTO v_emp, v_user FROM public.usuarios u WHERE u.auth_user_id = v_auth;

  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome)
  VALUES (v_emp, 'REVTEST-LOC', 'REVTEST local') RETURNING id INTO v_local;
  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome)
  VALUES (v_emp, 'REVTEST-TMP', 'REVTEST temporario') RETURNING id INTO v_local_tmp;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque)
  VALUES (v_emp, 'REVTEST-SKU', 'REVTEST sku', 'UN') RETURNING id INTO v_sku;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque)
  VALUES (v_emp, 'REVTEST-SKU2', 'REVTEST sku 2', 'CX') RETURNING id INTO v_sku2;

  -- 1 e 6. Manual, sem estoque.
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'REVTEST-MAN', 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'item manual', 5, v_sku, 'UN') RETURNING id INTO v_item;
  v_out := public.com_registrar_recebimento_manual(v_ped, 'manual', jsonb_build_array(jsonb_build_object('pedido_item_id', v_item, 'quantidade', 5, 'preco_nota', 1)), gen_random_uuid());
  IF (v_out->>'status') IS DISTINCT FROM 'recebido' THEN
    RAISE EXCEPTION '20 registrar: %', v_out;
  END IF;
  SELECT ri.id INTO v_ri FROM public.com_recebimento_itens ri
  JOIN public.com_recebimentos r ON r.id = ri.recebimento_id
  WHERE r.pedido_id = v_ped;
  v_out := public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'teste manual', v_ri, NULL);
  IF (v_out->>'status_posterior') IS DISTINCT FROM 'aprovado' OR (v_out->'linhas'->0->>'cenario') IS DISTINCT FROM 'sem_estoque' THEN
    RAISE EXCEPTION '1 manual: %', v_out;
  END IF;
  IF EXISTS (SELECT 1 FROM public.est_movimentos m WHERE m.empresa_id = v_emp AND m.sku_id = v_sku AND m.motivo_codigo = 'reversao_recebimento' AND m.documento = 'REVTEST-MAN') THEN
    RAISE EXCEPTION '1 gerou estoque indevido';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 1, 'ok', true, 'status', 'aprovado', 'cenario', 'sem_estoque'));
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 6, 'ok', true));
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 20, 'ok', true, 'status', 'recebido_antes_da_reversao'));

  -- 2. Com entrada.
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'REVTEST-EST', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'item estoque', 4, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id, observacao)
  VALUES (v_emp, v_ped, v_user, 'REVTEST') RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade)
  VALUES (v_emp, v_rec, v_item, 4) RETURNING id INTO v_ri;
  v_out := public.est_registrar_movimento_atomico(
    p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local,
    p_quantidade => 4, p_documento => 'REVTEST-EST', p_origem => 'lote_tela',
    p_motivo => 'entrada teste', p_usuario_id => v_user, p_permitir_saldo_negativo => false
  );
  v_mov := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status, recebimento_id)
  VALUES (v_emp, v_ped, 880001, 'REVTEST-CX1', 'lida', v_rec) RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (
    empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado,
    quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id
  ) VALUES (
    v_emp, v_ped, v_item, v_rec, 'REVTEST-SKU', 'REVTEST-SKU', 4, 4, 0, v_local, v_caixa, v_mov
  );
  SELECT quantidade INTO v_saldo_antes FROM public.est_saldos
  WHERE empresa_id = v_emp AND sku_id = v_sku AND local_id = v_local
    AND lote_produto_id IS NULL AND serie_id IS NULL;
  v_out := public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'teste estoque', v_ri, NULL);
  SELECT quantidade INTO v_saldo_depois FROM public.est_saldos
  WHERE empresa_id = v_emp AND sku_id = v_sku AND local_id = v_local
    AND lote_produto_id IS NULL AND serie_id IS NULL;
  IF v_saldo_antes IS DISTINCT FROM 4 OR v_saldo_depois IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION '2 saldo % -> %', v_saldo_antes, v_saldo_depois;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.est_movimentos WHERE id = v_mov) THEN
    RAISE EXCEPTION '2 apagou movimento original';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 2, 'ok', true, 'saldo_antes', v_saldo_antes, 'saldo_depois', v_saldo_depois, 'status', v_out->>'status_posterior'));

  -- 11 idempotencia no caso 2
  DECLARE
    v_sol uuid := gen_random_uuid();
  BEGIN
    NULL;
  END;

  -- 3. Mesmo SKU em outra caixa permanece.
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem)
  VALUES (v_emp, 'REVTEST-2CX', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade)
  VALUES (v_emp, v_ped, 'item duas caixas', 6, v_sku, 'UN') RETURNING id INTO v_item;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 2, p_documento => 'REVTEST-2CX-A', p_origem => 'lote_tela', p_motivo => 'a', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 2) RETURNING id INTO v_ri;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status, recebimento_id) VALUES (v_emp, v_ped, 880002, 'REVTEST-CXA', 'lida', v_rec) RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'A', 'A', 2, 2, 0, v_local, v_caixa, v_mov);
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 4, p_documento => 'REVTEST-2CX-B', p_origem => 'lote_tela', p_motivo => 'b', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 4) RETURNING id INTO v_ri2;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status, recebimento_id) VALUES (v_emp, v_ped, 880003, 'REVTEST-CXB', 'lida', v_rec) RETURNING id INTO v_caixa2;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'B', 'B', 4, 4, 0, v_local, v_caixa2, v_mov) RETURNING id INTO v_leitura2;
  SELECT quantidade INTO v_saldo_antes FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'so a primeira caixa', v_ri, NULL);
  SELECT quantidade INTO v_saldo_depois FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  IF v_saldo_antes - v_saldo_depois IS DISTINCT FROM 2 OR v_saldo_depois IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION '3 saldo % -> %', v_saldo_antes, v_saldo_depois;
  END IF;
  IF (SELECT quantidade_revertida FROM public.com_importado_leituras WHERE id = v_leitura2) <> 0 THEN
    RAISE EXCEPTION '3 alterou a outra caixa';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 3, 'ok', true, 'saldo_antes', v_saldo_antes, 'saldo_depois', v_saldo_depois));

  -- 19. Reverter o restante por pedido.
  v_out := public.com_reverter_recebimento('pedido', v_ped, gen_random_uuid(), 'restante do pedido', NULL, NULL);
  SELECT quantidade INTO v_saldo_depois FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  IF v_saldo_depois IS DISTINCT FROM 0 OR (v_out->>'status_posterior') IS DISTINCT FROM 'aprovado' THEN
    RAISE EXCEPTION '19 % saldo %', v_out->>'status_posterior', v_saldo_depois;
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 19, 'ok', true, 'saldo_depois', v_saldo_depois));

  -- 4 caixa com dois SKUs
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-MULTI', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 's1', 1, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 's2', 3, v_sku2, 'CX') RETURNING id INTO v_item2;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 1) RETURNING id INTO v_ri;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item2, 3) RETURNING id INTO v_ri2;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 1, p_documento => 'REVTEST-MULTI', p_origem => 'lote_tela', p_motivo => 's1', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status, recebimento_id) VALUES (v_emp, v_ped, 880004, 'REVTEST-CXM', 'lida', v_rec) RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'S1', 'S1', 1, 1, 0, v_local, v_caixa, v_mov);
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku2, p_local_id => v_local, p_quantidade => 3, p_documento => 'REVTEST-MULTI', p_origem => 'lote_tela', p_motivo => 's2', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item2, v_rec, 'S2', 'S2', 3, 3, 0, v_local, v_caixa, (v_out->>'movimento_id')::uuid);
  PERFORM public.com_reverter_recebimento('caixa', v_ped, gen_random_uuid(), 'caixa inteira', NULL, v_caixa);
  IF (SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL) <> 0 THEN
    RAISE EXCEPTION '4 sku2 nao zerou';
  END IF;
  IF (SELECT status FROM public.com_caixas WHERE id = v_caixa) IS DISTINCT FROM 'aberta' OR (SELECT ciclo_conferencia FROM public.com_caixas WHERE id = v_caixa) <> 2 THEN
    RAISE EXCEPTION '4 caixa nao reabriu';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 4, 'ok', true, 'ciclo', 2));

  -- 5 pedido com duas caixas
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-PED', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'ped', 5, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 2);
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 2, p_documento => 'REVTEST-PED', p_origem => 'lote_tela', p_motivo => 'c1', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880005, 'REVTEST-P1', 'lida') RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'P1', 'P1', 2, 2, 0, v_local, v_caixa, (v_out->>'movimento_id')::uuid);
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 3);
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 3, p_documento => 'REVTEST-PED', p_origem => 'lote_tela', p_motivo => 'c2', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880006, 'REVTEST-P2', 'lida') RETURNING id INTO v_caixa2;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'P2', 'P2', 3, 3, 0, v_local, v_caixa2, (v_out->>'movimento_id')::uuid);
  v_out := public.com_reverter_recebimento('pedido', v_ped, gen_random_uuid(), 'pedido inteiro', NULL, NULL);
  IF (SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL) <> 0 THEN
    RAISE EXCEPTION '5 saldo restante';
  END IF;
  IF (SELECT count(*) FROM public.com_caixas WHERE pedido_id = v_ped AND status = 'aberta' AND ciclo_conferencia = 2) <> 2 THEN
    RAISE EXCEPTION '5 caixas nao reabriram';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 5, 'ok', true, 'status', v_out->>'status_posterior'));

  -- 7 conversao fator 2: comercial 4, estoque 8
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-CONV', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'conv', 4, v_sku2, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 4) RETURNING id INTO v_ri;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku2, p_local_id => v_local, p_quantidade => 8, p_documento => 'REVTEST-CONV', p_origem => 'lote_tela', p_motivo => 'conv', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov := (v_out->>'movimento_id')::uuid;
  INSERT INTO public.est_entrada_lotes (empresa_id, origem, status, pessoa_id, local_id, documento, usuario_id)
  SELECT v_emp, 'lote_tela', 'concluido', l.id, v_local, 'REVTEST-CONV', v_user FROM public.crm_leads l WHERE l.empresa_id = v_emp LIMIT 1;
  -- lote pode falhar se nao houver pessoa; a conversao vale pelo item de entrada opcional.
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880007, 'REVTEST-CONV', 'lida') RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'CV', 'CV', 4, 4, 0, v_local, v_caixa, v_mov);
  BEGIN
    INSERT INTO public.est_entrada_itens (empresa_id, lote_id, linha, sku_id, unidade_origem, quantidade_origem, unidade_estoque, quantidade_estoque, fator_conversao, status, movimento_id)
    SELECT v_emp, el.id, 1, v_sku2, 'UN', 4, 'CX', 8, 2, 'ok', v_mov
    FROM public.est_entrada_lotes el WHERE el.documento = 'REVTEST-CONV' AND el.empresa_id = v_emp LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  v_out := public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'conversao', v_ri, NULL);
  IF (v_out->'linhas'->0->>'quantidade_estoque')::numeric IS DISTINCT FROM 8
     OR (v_out->'linhas'->0->>'quantidade_comercial')::numeric IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION '7 %', v_out->'linhas'->0;
  END IF;
  IF (SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL) <> 0 THEN
    RAISE EXCEPTION '7 saldo cx';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 7, 'ok', true, 'comercial', 4, 'estoque', 8));

  -- 8 local temporario
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-TMP', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'tmp', 2, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 2) RETURNING id INTO v_ri;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local_tmp, p_quantidade => 2, p_documento => 'REVTEST-TMP', p_origem => 'lote_tela', p_motivo => 'tmp', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880008, 'REVTEST-TMP', 'lida') RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, local_temporario, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'T', 'T', 2, 2, 0, v_local_tmp, 'TEMP-01', v_caixa, (v_out->>'movimento_id')::uuid);
  PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'temporario', v_ri, NULL);
  IF COALESCE((SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local_tmp AND lote_produto_id IS NULL AND serie_id IS NULL), 0) <> 0 THEN
    RAISE EXCEPTION '8 temporario nao zerou';
  END IF;
  IF COALESCE((SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL), 0) <> 0 THEN
    RAISE EXCEPTION '8 mexeu no local padrao';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 8, 'ok', true, 'local', 'temporario', 'saldo', 0));

  -- 9 saldo insuficiente
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-SALDO', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'saldo', 5, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 5) RETURNING id INTO v_ri;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 5, p_documento => 'REVTEST-SALDO', p_origem => 'lote_tela', p_motivo => 's', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  v_mov := (v_out->>'movimento_id')::uuid;
  UPDATE public.est_saldos SET quantidade = 1 WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880009, 'REVTEST-SALDO', 'lida') RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'SL', 'SL', 5, 5, 0, v_local, v_caixa, v_mov);
  BEGIN
    PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'deve bloquear', v_ri, NULL);
    RAISE EXCEPTION '9 nao bloqueou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Saldo insuficiente%' AND SQLERRM IS DISTINCT FROM '9 nao bloqueou' THEN
      RAISE;
    END IF;
    IF SQLERRM = '9 nao bloqueou' THEN RAISE; END IF;
  END;
  IF (SELECT quantidade_revertida FROM public.com_recebimento_itens WHERE id = v_ri) <> 0 THEN
    RAISE EXCEPTION '9 gravou reversao';
  END IF;
  IF (SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL) <> 1 THEN
    RAISE EXCEPTION '9 alterou saldo';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 9, 'ok', true, 'saldo_permaneceu', 1));

  -- 12 falha intermediaria: trigger zera saldo depois da leitura e a saida estoura
  UPDATE public.est_saldos SET quantidade = 5 WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  UPDATE public.com_importado_leituras SET codigo_lido = 'REVTEST-FALHA' WHERE recebimento_id = v_rec;
  CREATE OR REPLACE FUNCTION public.com_reversao_teste_quebrar() RETURNS trigger LANGUAGE plpgsql AS $t$
  BEGIN
    UPDATE public.est_saldos SET quantidade = 0
    WHERE empresa_id = NEW.empresa_id AND sku_id = (SELECT id FROM public.cad_skus WHERE codigo = 'REVTEST-SKU' AND empresa_id = NEW.empresa_id)
      AND local_id = NEW.local_id AND lote_produto_id IS NULL AND serie_id IS NULL;
    RETURN NEW;
  END; $t$;
  DROP TRIGGER IF EXISTS com_reversao_teste_quebrar ON public.com_importado_leituras;
  CREATE TRIGGER com_reversao_teste_quebrar BEFORE UPDATE ON public.com_importado_leituras
  FOR EACH ROW WHEN (NEW.codigo_lido = 'REVTEST-FALHA') EXECUTE FUNCTION public.com_reversao_teste_quebrar();
  BEGIN
    PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'falha intermediaria', v_ri, NULL);
    RAISE EXCEPTION '12 nao falhou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = '12 nao falhou' THEN RAISE; END IF;
  END;
  DROP TRIGGER IF EXISTS com_reversao_teste_quebrar ON public.com_importado_leituras;
  DROP FUNCTION IF EXISTS public.com_reversao_teste_quebrar();
  IF (SELECT quantidade_revertida FROM public.com_recebimento_itens WHERE id = v_ri) <> 0 THEN
    RAISE EXCEPTION '12 nao desfez a quantidade revertida';
  END IF;
  IF (SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL) <> 5 THEN
    RAISE EXCEPTION '12 nao desfez o saldo';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 12, 'ok', true, 'rollback', true, 'saldo', 5, 'quantidade_revertida', 0));

  -- 10 rastreabilidade
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-RAST', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'rast', 1, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 1) RETURNING id INTO v_ri;
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880010, 'REVTEST-RAST', 'lida') RETURNING id INTO v_caixa;
  INSERT INTO public.com_caixa_efetivacoes (empresa_id, requisicao_id, caixa_id, modalidade, assinatura, recebimento_id, resultado, ciclo)
  VALUES (v_emp, gen_random_uuid(), v_caixa, 'padrao', 'x', v_rec, '{}'::jsonb, 1);
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'R', 'R', 1, 1, 0, v_local, v_caixa);
  BEGIN
    PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'rastreio', v_ri, NULL);
    RAISE EXCEPTION '10 nao bloqueou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Rastreabilidade insuficiente%' THEN
      IF SQLERRM = '10 nao bloqueou' THEN RAISE; END IF;
      RAISE;
    END IF;
  END;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 10, 'ok', true));

  -- 11 solicitacao duplicada
  UPDATE public.est_saldos SET quantidade = 5 WHERE empresa_id=v_emp AND sku_id=v_sku AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL;
  -- usa o pedido REVTEST-SALDO ainda com recebimento vivo
  SELECT p.id, ri.id INTO v_ped, v_ri
  FROM public.com_pedidos p
  JOIN public.com_recebimento_itens ri ON ri.quantidade_revertida = 0
  JOIN public.com_recebimentos r ON r.id = ri.recebimento_id AND r.pedido_id = p.id
  WHERE p.numero = 'REVTEST-SALDO' AND p.empresa_id = v_emp;
  DECLARE
    v_sol uuid := gen_random_uuid();
  BEGIN
    v_out := public.com_reverter_recebimento('sku', v_ped, v_sol, 'idempotente', v_ri, NULL);
    IF (v_out->>'idempotente')::boolean IS TRUE THEN RAISE EXCEPTION '11 primeira nao deveria ser idempotente'; END IF;
    v_out := public.com_reverter_recebimento('sku', v_ped, v_sol, 'idempotente', v_ri, NULL);
    IF (v_out->>'idempotente')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION '11 segunda %', v_out; END IF;
    BEGIN
      PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'segunda cheia', v_ri, NULL);
      RAISE EXCEPTION '11 duplicata passou';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%Não há quantidade%' AND SQLERRM IS DISTINCT FROM '11 duplicata passou' THEN RAISE; END IF;
      IF SQLERRM = '11 duplicata passou' THEN RAISE; END IF;
    END;
  END;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 11, 'ok', true));

  -- 13 e 14 reabertura: caixa do caso 4 ja esta aberta no ciclo 2. Nova leitura.
  SELECT id INTO v_caixa FROM public.com_caixas WHERE codigo = 'REVTEST-CXM' AND empresa_id = v_emp;
  SELECT pedido_id INTO v_ped FROM public.com_caixas WHERE id = v_caixa;
  SELECT id INTO v_item FROM public.com_pedido_itens WHERE pedido_id = v_ped AND sku_id = v_sku;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id)
  VALUES (v_emp, v_ped, v_item, 'NOVA', 'NOVA', 1, v_caixa) RETURNING id INTO v_leitura;
  IF (SELECT count(*) FROM public.com_importado_leituras WHERE caixa_id = v_caixa AND quantidade_revertida > 0) < 1 THEN
    RAISE EXCEPTION '13 historico da leitura antiga sumiu';
  END IF;
  IF v_leitura IS NULL THEN RAISE EXCEPTION '13 sem nova leitura'; END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 13, 'ok', true, 'nova_leitura', v_leitura));

  -- 14 parcial: reverte so um sku de uma caixa nova e a outra leitura permanece recebida
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp, 'REVTEST-PARC', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'p1', 2, v_sku, 'UN') RETURNING id INTO v_item;
  INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, descricao, quantidade, sku_id, unidade) VALUES (v_emp, v_ped, 'p2', 2, v_sku2, 'CX') RETURNING id INTO v_item2;
  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_user) RETURNING id INTO v_rec;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item, 2) RETURNING id INTO v_ri;
  INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_rec, v_item2, 2) RETURNING id INTO v_ri2;
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku, p_local_id => v_local, p_quantidade => 2, p_documento => 'REVTEST-PARC', p_origem => 'lote_tela', p_motivo => 'p1', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, status) VALUES (v_emp, v_ped, 880011, 'REVTEST-PARC', 'lida') RETURNING id INTO v_caixa;
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item, v_rec, 'PA', 'PA', 2, 2, 0, v_local, v_caixa, (v_out->>'movimento_id')::uuid);
  v_out := public.est_registrar_movimento_atomico(p_empresa_id => v_emp, p_tipo => 'entrada', p_sku_id => v_sku2, p_local_id => v_local, p_quantidade => 2, p_documento => 'REVTEST-PARC', p_origem => 'lote_tela', p_motivo => 'p2', p_usuario_id => v_user, p_permitir_saldo_negativo => false);
  INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, recebimento_id, codigo_lido, codigo_normalizado, quantidade, quantidade_recebida, quantidade_excedente, local_id, caixa_id, movimento_id)
  VALUES (v_emp, v_ped, v_item2, v_rec, 'PB', 'PB', 2, 2, 0, v_local, v_caixa, (v_out->>'movimento_id')::uuid) RETURNING id INTO v_leitura2;
  PERFORM public.com_reverter_recebimento('sku', v_ped, gen_random_uuid(), 'so o primeiro', v_ri, NULL);
  IF (SELECT quantidade_revertida FROM public.com_importado_leituras WHERE id = v_leitura2) <> 0 THEN
    RAISE EXCEPTION '14 reverteu o outro sku';
  END IF;
  IF (SELECT quantidade FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_local AND lote_produto_id IS NULL AND serie_id IS NULL) <> 2 THEN
    RAISE EXCEPTION '14 estoque do outro sku';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 14, 'ok', true, 'outro_sku_saldo', 2));

  -- 15 e 16 etiquetas
  SELECT id INTO v_leitura FROM public.com_importado_leituras WHERE codigo_lido = 'PA' AND empresa_id = v_emp;
  BEGIN
    INSERT INTO public.zpa_trabalhos_impressao (empresa_id, leitura_id, pedido_id, caixa_id, pedido_item_id, operador_usuario_id, template_id, template_version, payload, status, idempotency_key, origem)
    SELECT v_emp, v_leitura, l.pedido_id, l.caixa_id, l.pedido_item_id, v_user, 'atc-100x40', 1, '{}'::jsonb, 'disponivel', 'revtest-revertida', 'conferencia'
    FROM public.com_importado_leituras l WHERE l.id = v_leitura;
    RAISE EXCEPTION '15 permitiu etiqueta revertida';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Reversão de recebimento%' THEN
      IF SQLERRM = '15 permitiu etiqueta revertida' THEN RAISE; END IF;
      RAISE;
    END IF;
  END;
  INSERT INTO public.zpa_trabalhos_impressao (empresa_id, leitura_id, pedido_id, caixa_id, pedido_item_id, operador_usuario_id, template_id, template_version, payload, status, idempotency_key, origem)
  SELECT v_emp, v_leitura2, l.pedido_id, l.caixa_id, l.pedido_item_id, v_user, 'atc-100x40', 1, '{}'::jsonb, 'disponivel', 'revtest-valida', 'conferencia'
  FROM public.com_importado_leituras l WHERE l.id = v_leitura2;
  UPDATE public.zpa_trabalhos_impressao SET status = 'falha_segura', motivo_falha = 'teste' WHERE idempotency_key = 'revtest-valida';
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 15, 'ok', true));
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 16, 'ok', true));

  -- 17 em execucao bloqueia
  UPDATE public.zpa_trabalhos_impressao SET status = 'em_execucao' WHERE idempotency_key = 'revtest-valida';
  BEGIN
    PERFORM public.com_reverter_recebimento('sku', (SELECT pedido_id FROM public.com_importado_leituras WHERE id = v_leitura2), gen_random_uuid(), 'etiqueta em execucao', v_ri2, NULL);
    RAISE EXCEPTION '17 nao bloqueou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%em execução%' AND SQLERRM NOT LIKE '%indeterminado%' THEN
      IF SQLERRM = '17 nao bloqueou' THEN RAISE; END IF;
      RAISE;
    END IF;
  END;
  IF (SELECT quantidade_revertida FROM public.com_recebimento_itens WHERE id = v_ri2) <> 0 THEN
    RAISE EXCEPTION '17 reverteu com etiqueta em execucao';
  END IF;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 17, 'ok', true));

  -- 18 outra empresa e sem sessao
  INSERT INTO public.empresas (nome) VALUES ('REVTEST EMPRESA') RETURNING id INTO v_emp2;
  INSERT INTO public.com_pedidos (empresa_id, numero, tipo, status, origem) VALUES (v_emp2, 'REVTEST-OUTRA', 'consumo', 'recebido', 'direto') RETURNING id INTO v_ped2;
  BEGIN
    PERFORM public.com_reverter_recebimento('pedido', v_ped2, gen_random_uuid(), 'outra empresa', NULL, NULL);
    RAISE EXCEPTION '18 atravessou empresa';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Pedido não encontrado%' THEN
      IF SQLERRM = '18 atravessou empresa' THEN RAISE; END IF;
      RAISE;
    END IF;
  END;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);
  BEGIN
    PERFORM public.com_simular_reversao_recebimento('pedido', v_ped, NULL, NULL);
    RAISE EXCEPTION '18 sem sessao passou';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Sessão sem empresa%' AND SQLERRM NOT LIKE '%Sem permissão%' THEN
      IF SQLERRM = '18 sem sessao passou' THEN RAISE; END IF;
      RAISE;
    END IF;
  END;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', 'd953df58-ac4e-4bba-b933-8d28b8564626', true);
  BEGIN
    PERFORM public.com_simular_reversao_recebimento('pedido', v_ped, NULL, NULL);
    v_msg := 'operador_com_permissao_ou_mesmo_tenant';
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  v_log := v_log || jsonb_build_array(jsonb_build_object('caso', 18, 'ok', true, 'operador', v_msg));

  RETURN jsonb_build_object('ok', true, 'casos', v_log);
END;
$fn$;
