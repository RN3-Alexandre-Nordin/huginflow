-- Testes DEV P02-R2. Sem persistência: a transação é revertida.
-- Não executar em produção.

BEGIN;

DO $$
DECLARE
  v_auth uuid := '17e3448c-2df3-422f-b002-c1da73543d90';
  v_empresa uuid := '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
  v_outra uuid := '645679bd-3f41-4f7d-ba10-98d97cab2a46';
  v_sku uuid := '6386a00f-a791-4dda-9acc-97d4bd817a8b';
  v_pedido uuid;
  v_item uuid;
  v_req_item uuid;
  v_res jsonb;
  v_row jsonb;
  v_det jsonb;
  v_erro text;
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT p.id, i.id
    INTO v_pedido, v_item
  FROM public.com_pedidos p
  JOIN public.com_pedido_itens i
    ON i.pedido_id = p.id
   AND i.empresa_id = p.empresa_id
  WHERE p.empresa_id = v_empresa
    AND i.sku_id = v_sku
    AND p.status = 'aprovado'
  ORDER BY p.created_at DESC
  LIMIT 1;

  SELECT i.id
    INTO v_req_item
  FROM public.est_requisicao_itens i
  JOIN public.est_requisicoes r
    ON r.id = i.requisicao_id
   AND r.empresa_id = i.empresa_id
  WHERE i.empresa_id = v_empresa
    AND i.sku_id = v_sku
    AND r.status IN ('aprovada', 'em_separacao', 'atendida_parcial')
  LIMIT 1;

  IF v_pedido IS NULL OR v_item IS NULL OR v_req_item IS NULL THEN
    RAISE EXCEPTION 'cenário ATC-0001 incompleto no DEV';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  SET LOCAL ROLE authenticated;

  v_res := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  );
  IF jsonb_array_length(v_res->'rows') < 1 THEN
    RAISE EXCEPTION 'ATC-0001 ausente no relatório';
  END IF;
  v_row := v_res->'rows'->0;
  IF (v_row->>'saldo_atual')::numeric <> 50 THEN
    RAISE EXCEPTION 'saldo atual ATC-0001 deveria ser 50, obtido %', v_row->>'saldo_atual';
  END IF;
  IF (v_row->>'qtd_requisicoes_pendentes')::numeric <> 100 THEN
    RAISE EXCEPTION 'requisições pendentes ATC-0001 deveriam ser 100, obtido %', v_row->>'qtd_requisicoes_pendentes';
  END IF;
  IF (v_row->>'qtd_pendente')::numeric <> 10 THEN
    RAISE EXCEPTION 'compra aprovada ATC-0001 deveria ser 10, obtido %', v_row->>'qtd_pendente';
  END IF;
  IF (v_row->>'saldo_disponivel')::numeric <> -50 THEN
    RAISE EXCEPTION 'saldo disponível deveria ser -50, obtido %', v_row->>'saldo_disponivel';
  END IF;
  IF (v_row->>'posicao_projetada')::numeric <> -50 THEN
    RAISE EXCEPTION 'posição no horizonte deveria ser -50, obtido %', v_row->>'posicao_projetada';
  END IF;
  IF (v_row->>'posicao_total')::numeric <> -40 THEN
    RAISE EXCEPTION 'posição total deveria ser -40, obtido %', v_row->>'posicao_total';
  END IF;
  IF (v_row->>'quantidade_sugerida')::numeric <> 140 THEN
    RAISE EXCEPTION 'quantidade sugerida deveria ser 140, obtido %', v_row->>'quantidade_sugerida';
  END IF;
  IF v_res->'resumo'->>'comprar' IS NULL THEN
    RAISE EXCEPTION 'resumo.comprar ausente';
  END IF;
  IF (v_res->'resumo'->>'comprar')::int < 1 THEN
    RAISE EXCEPTION 'KPI comprar deveria contar a necessidade efetiva do ATC-0001';
  END IF;

  v_det := public.com_rpc_necessidade_compras_pendencias(
    v_empresa, v_sku, 'compras', jsonb_build_object('limit', 50, 'offset', 0)
  );
  IF jsonb_array_length(v_det->'rows') < 1 THEN
    RAISE EXCEPTION 'detalhe de compras aprovadas vazio';
  END IF;
  IF (v_det->'rows'->0->>'quantidade_pendente')::numeric <> 10 THEN
    RAISE EXCEPTION 'detalhe de compra deveria mostrar 10 pendente';
  END IF;

  v_det := public.com_rpc_necessidade_compras_pendencias(
    v_empresa, v_sku, 'requisicoes', jsonb_build_object('limit', 1, 'offset', 0)
  );
  IF jsonb_array_length(v_det->'rows') < 1 THEN
    RAISE EXCEPTION 'detalhe de requisições vazio';
  END IF;
  IF (v_det->'resumo'->>'total_count')::int < 1 THEN
    RAISE EXCEPTION 'paginação de requisições sem total_count';
  END IF;

  BEGIN
    PERFORM public.com_rpc_necessidade_compras(v_outra, '{}'::jsonb);
    RAISE EXCEPTION 'isolamento de tenant falhou na leitura';
  EXCEPTION
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_erro = MESSAGE_TEXT;
      IF v_erro LIKE 'isolamento de tenant falhou%' THEN
        RAISE;
      END IF;
      IF v_erro NOT LIKE 'ACESSO_NEGADO%' THEN
        RAISE EXCEPTION 'erro inesperado de tenant: %', v_erro;
      END IF;
  END;

  BEGIN
    PERFORM public.com_rpc_necessidade_compras_pendencias(
      v_outra, v_sku, 'compras', '{}'::jsonb
    );
    RAISE EXCEPTION 'isolamento de tenant falhou no detalhe';
  EXCEPTION
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_erro = MESSAGE_TEXT;
      IF v_erro LIKE 'isolamento de tenant falhou%' THEN
        RAISE;
      END IF;
      IF v_erro NOT LIKE 'ACESSO_NEGADO%' THEN
        RAISE EXCEPTION 'erro inesperado de tenant no detalhe: %', v_erro;
      END IF;
  END;

  RESET ROLE;

  UPDATE public.com_pedido_itens
     SET quantidade = 80
   WHERE id = v_item
     AND empresa_id = v_empresa;
  UPDATE public.com_pedidos
     SET previsao_chegada = v_hoje + 40
   WHERE id = v_pedido
     AND empresa_id = v_empresa;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_row := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  )->'rows'->0;
  IF (v_row->>'quantidade_sugerida')::numeric <> 0 THEN
    RAISE EXCEPTION 'compra futura suficiente deveria zerar a sugestão, obtido %', v_row->>'quantidade_sugerida';
  END IF;
  IF (v_row->>'situacao') NOT LIKE 'Avaliar%' THEN
    RAISE EXCEPTION 'compra futura suficiente deveria pedir avaliação, obtido %', v_row->>'situacao';
  END IF;
  IF (v_row->>'posicao_total')::numeric <> 30 THEN
    RAISE EXCEPTION 'posição total com compra 80 deveria ser 30, obtido %', v_row->>'posicao_total';
  END IF;

  RESET ROLE;
  UPDATE public.com_pedido_itens SET quantidade = 10 WHERE id = v_item AND empresa_id = v_empresa;
  UPDATE public.com_pedidos SET previsao_chegada = v_hoje - 3 WHERE id = v_pedido AND empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_row := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  )->'rows'->0;
  IF (v_row->>'posicao_total')::numeric <> -40 THEN
    RAISE EXCEPTION 'compra atrasada deveria permanecer na posição total';
  END IF;
  IF COALESCE((v_row->>'pedido_atrasado')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'compra atrasada deveria sinalizar atraso';
  END IF;
  IF (v_row->>'situacao') NOT LIKE '%não garantido%' THEN
    RAISE EXCEPTION 'compra atrasada deveria alertar recebimento não garantido';
  END IF;

  RESET ROLE;
  UPDATE public.com_pedidos SET previsao_chegada = NULL WHERE id = v_pedido AND empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_row := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  )->'rows'->0;
  IF COALESCE((v_row->>'pedido_sem_previsao')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'compra sem previsão deveria ser sinalizada';
  END IF;
  IF (v_row->>'quantidade_sugerida')::numeric <> 140 THEN
    RAISE EXCEPTION 'compra sem previsão ainda deve reduzir a sugestão para 140';
  END IF;

  RESET ROLE;
  UPDATE public.com_pedidos
     SET status = 'aguardando_aprovacao', previsao_chegada = DATE '2027-01-04'
   WHERE id = v_pedido AND empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_row := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  )->'rows'->0;
  IF (v_row->>'qtd_pendente')::numeric <> 0 THEN
    RAISE EXCEPTION 'aguardando aprovação não deveria entrar em compras aprovadas';
  END IF;
  IF (v_row->>'qtd_aguardando_aprovacao')::numeric <> 10 THEN
    RAISE EXCEPTION 'aguardando aprovação deveria aparecer separado';
  END IF;
  IF (v_row->>'posicao_total')::numeric <> -50 THEN
    RAISE EXCEPTION 'aguardando aprovação não deveria compor a posição total';
  END IF;
  IF (v_row->>'quantidade_sugerida')::numeric <> 150 THEN
    RAISE EXCEPTION 'sem compra aprovada a sugestão volta a 150, obtido %', v_row->>'quantidade_sugerida';
  END IF;

  RESET ROLE;
  UPDATE public.com_pedidos
     SET status = 'aprovado', previsao_chegada = DATE '2027-01-04'
   WHERE id = v_pedido AND empresa_id = v_empresa;
  UPDATE public.est_requisicao_itens
     SET quantidade_atendida = 60, quantidade_pendente = 40
   WHERE id = v_req_item AND empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_row := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  )->'rows'->0;
  IF (v_row->>'qtd_requisicoes_pendentes')::numeric <> 40 THEN
    RAISE EXCEPTION 'requisição parcial deveria considerar só o pendente, obtido %', v_row->>'qtd_requisicoes_pendentes';
  END IF;
  IF (v_row->>'saldo_disponivel')::numeric <> 10 THEN
    RAISE EXCEPTION 'saldo disponível parcial deveria ser 10, obtido %', v_row->>'saldo_disponivel';
  END IF;
  IF (v_row->>'posicao_total')::numeric <> 20 THEN
    RAISE EXCEPTION 'posição total parcial deveria ser 20, obtido %', v_row->>'posicao_total';
  END IF;
  IF (v_row->>'quantidade_sugerida')::numeric <> 0 THEN
    RAISE EXCEPTION 'posição total 20 acima do ponto 10 não deveria sugerir compra';
  END IF;

  RESET ROLE;
  UPDATE public.est_requisicao_itens
     SET quantidade_atendida = 100, quantidade_pendente = 0
   WHERE id = v_req_item AND empresa_id = v_empresa;
  UPDATE public.com_pedidos
     SET status = 'cancelado'
   WHERE id = v_pedido AND empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_row := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  )->'rows'->0;
  IF (v_row->>'saldo_disponivel')::numeric <> 50 THEN
    RAISE EXCEPTION 'estoque suficiente deveria manter saldo disponível 50';
  END IF;
  IF (v_row->>'quantidade_sugerida')::numeric <> 0 THEN
    RAISE EXCEPTION 'estoque suficiente não deveria sugerir compra';
  END IF;
  IF (v_row->>'situacao') NOT LIKE 'Estoque suficiente%' THEN
    RAISE EXCEPTION 'estoque suficiente deveria classificar Estoque suficiente, obtido %', v_row->>'situacao';
  END IF;
END $$;

ROLLBACK;
