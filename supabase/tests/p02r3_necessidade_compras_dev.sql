-- Testes DEV P02-R3. Sem persistência: a transação é revertida.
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
  v_res jsonb;
  v_row jsonb;
  v_elem jsonb;
  v_classes text[];
  v_erro text;
  v_def text;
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
    AND i.quantidade = 10
  ORDER BY p.created_at DESC
  LIMIT 1;

  IF v_pedido IS NULL OR v_item IS NULL THEN
    RAISE EXCEPTION 'cenário ATC-0001 incompleto no DEV';
  END IF;

  SELECT COALESCE(cfg.classes_abc_reposicao, '{}'::text[])
    INTO v_classes
  FROM public.com_config cfg
  WHERE cfg.empresa_id = v_empresa;

  v_def := pg_get_functiondef('public.com_rpc_gerar_pedido_reposicao(uuid,uuid,uuid,uuid,text,date,jsonb)'::regprocedure);
  IF v_def NOT LIKE '%check_permission(''compras_pedidos'', ''create'')%' THEN
    RAISE EXCEPTION 'RPC de geração sem validação compras_pedidos.create';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  SET LOCAL ROLE authenticated;

  v_res := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('limit', 200, 'offset', 0)
  );
  IF v_res->'resumo'->>'comprar' IS NULL THEN
    RAISE EXCEPTION 'resumo.comprar ausente';
  END IF;
  IF (v_res->'resumo'->>'total_count')::int <> jsonb_array_length(v_res->'rows')
     AND (v_res->'resumo'->>'total_count')::int <= 200 THEN
    RAISE EXCEPTION 'total_count deveria coincidir com as linhas filtradas da página única';
  END IF;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(v_res->'rows')
  LOOP
    IF v_elem->>'quantidade_sugerida' IS NULL
       OR (v_elem->>'quantidade_sugerida')::numeric <= 0 THEN
      RAISE EXCEPTION 'listagem contém sugestão zero ou nula: %', v_elem->>'sku';
    END IF;
    IF COALESCE(v_elem->>'cadastro_incompleto', 'false') = 'true' THEN
      RAISE EXCEPTION 'cadastro incompleto não deveria aparecer: %', v_elem->>'sku';
    END IF;
    IF NOT (v_elem->>'classe_abc' = ANY (v_classes)) THEN
      RAISE EXCEPTION 'SKU fora das classes ABC habilitadas: %', v_elem->>'sku';
    END IF;
  END LOOP;

  RESET ROLE;
  UPDATE public.com_pedidos p
     SET status = 'cancelado'
   WHERE p.empresa_id = v_empresa
     AND p.status = 'aprovado'
     AND p.id IS DISTINCT FROM v_pedido
     AND EXISTS (
       SELECT 1
       FROM public.com_pedido_itens i
       WHERE i.pedido_id = p.id
         AND i.empresa_id = p.empresa_id
         AND i.sku_id = v_sku
     );
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);

  v_res := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  );
  IF jsonb_array_length(v_res->'rows') < 1 THEN
    RAISE EXCEPTION 'ATC-0001 com necessidade efetiva ausente no relatório';
  END IF;
  v_row := v_res->'rows'->0;
  IF (v_row->>'quantidade_sugerida')::numeric <> 140 THEN
    RAISE EXCEPTION 'quantidade sugerida ATC-0001 deveria ser 140, obtido %', v_row->>'quantidade_sugerida';
  END IF;
  IF (v_row->>'posicao_total')::numeric <> -40 THEN
    RAISE EXCEPTION 'posição total deveria permanecer -40, obtido %', v_row->>'posicao_total';
  END IF;
  IF (v_res->'resumo'->>'comprar')::int < 1 THEN
    RAISE EXCEPTION 'KPI comprar deveria contar a necessidade efetiva do ATC-0001';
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

  RESET ROLE;

  UPDATE public.com_pedido_itens
     SET quantidade = 80
   WHERE id = v_item
     AND empresa_id = v_empresa;
  UPDATE public.com_pedidos
     SET previsao_chegada = (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date + 40
   WHERE id = v_pedido
     AND empresa_id = v_empresa;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_res := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  );
  IF jsonb_array_length(v_res->'rows') <> 0 THEN
    RAISE EXCEPTION 'ATC-0001 com sugestão zero deveria sair da listagem';
  END IF;
  IF (v_res->'resumo'->>'total_count')::int <> 0 THEN
    RAISE EXCEPTION 'total_count deveria zerar quando a sugestão filtrada é zero';
  END IF;

  RESET ROLE;
  UPDATE public.com_pedido_itens SET quantidade = 10 WHERE id = v_item AND empresa_id = v_empresa;
  UPDATE public.com_pedidos SET previsao_chegada = DATE '2027-01-04' WHERE id = v_pedido AND empresa_id = v_empresa;
  UPDATE public.cad_skus
     SET ponto_reposicao = NULL
   WHERE id = v_sku
     AND empresa_id = v_empresa;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_res := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  );
  IF jsonb_array_length(v_res->'rows') <> 0 THEN
    RAISE EXCEPTION 'cadastro incompleto sem sugestão calculável deveria sair da listagem';
  END IF;

  RESET ROLE;
  UPDATE public.cad_skus
     SET ponto_reposicao = 10, classe_abc = 'C'
   WHERE id = v_sku
     AND empresa_id = v_empresa;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);
  v_res := public.com_rpc_necessidade_compras(
    v_empresa,
    jsonb_build_object('sku_codigo', 'ATC-0001', 'limit', 50, 'offset', 0)
  );
  IF jsonb_array_length(v_res->'rows') <> 0 THEN
    RAISE EXCEPTION 'SKU de classe ABC desabilitada deveria sair da listagem';
  END IF;
END $$;

ROLLBACK;
