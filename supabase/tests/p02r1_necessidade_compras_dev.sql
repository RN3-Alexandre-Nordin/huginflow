-- Testes DEV P02-R1. Sem persistência: a transação é revertida.
-- Não executar em produção.

BEGIN;

DO $$
DECLARE
  v_auth uuid := '17e3448c-2df3-422f-b002-c1da73543d90';
  v_auth_op uuid := '486476fe-c87d-4686-b827-41894fd75bbc';
  v_empresa uuid := '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
  v_outra uuid := '645679bd-3f41-4f7d-ba10-98d97cab2a46';
  v_sku uuid := '6386a00f-a791-4dda-9acc-97d4bd817a8b';
  v_sku2 uuid := '98bd48c5-cc3c-4252-9c91-c8a1d6081c4f';
  v_forn uuid := '129a9d9c-918d-4cbd-9a4c-88a91e4a2d0c';
  v_comp uuid := '584c64c7-c1d1-498b-88b0-ad3e2a234f24';
  v_res jsonb;
  v_row jsonb;
  v_chave uuid := 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee1';
  v_chave2 uuid := 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee2';
  v_chave3 uuid := 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee3';
  v_pedidos_antes int;
  v_pedidos_depois int;
  v_erro text;
  v_niveis int;
BEGIN
  SELECT count(*) INTO v_pedidos_antes FROM public.com_pedidos WHERE empresa_id = v_empresa;

  v_niveis := public.com_niveis_aprovacao_pedido(false, NULL, NULL, NULL, 1000);
  IF v_niveis <> 0 THEN
    RAISE EXCEPTION 'aprovação automática deveria exigir 0 níveis';
  END IF;
  v_niveis := public.com_niveis_aprovacao_pedido(true, NULL, NULL, NULL, 1000);
  IF v_niveis <> 1 THEN
    RAISE EXCEPTION 'alçada sem teto deveria exigir 1 nível';
  END IF;
  v_niveis := public.com_niveis_aprovacao_pedido(true, 500, '11111111-1111-1111-1111-111111111111', 5000, 6000);
  IF v_niveis <> 2 THEN
    RAISE EXCEPTION 'segunda alçada deveria exigir 2 níveis';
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
  IF (v_row->>'qtd_pendente')::numeric <> 0 THEN
    RAISE EXCEPTION 'ATC-0001 não deveria contar pedido aguardando aprovação como pendente aprovado';
  END IF;
  IF (v_row->>'qtd_aguardando_aprovacao')::numeric <> 10 THEN
    RAISE EXCEPTION 'ATC-0001 deveria exibir 10 em compras aguardando aprovação, obtido %', v_row->>'qtd_aguardando_aprovacao';
  END IF;
  IF v_res->'resumo'->>'comprar' IS NULL THEN
    RAISE EXCEPTION 'resumo.comprar ausente';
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
  UPDATE public.com_config
     SET aprovacao_ativa = false
   WHERE empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);

  v_res := public.com_rpc_gerar_pedido_reposicao(
    v_empresa,
    v_chave,
    v_forn,
    v_comp,
    'produtivo',
    DATE '2027-01-04',
    jsonb_build_array(
      jsonb_build_object('sku_id', v_sku, 'quantidade', 2, 'unidade', 'UN', 'preco_unitario', 10.5),
      jsonb_build_object('sku_id', v_sku2, 'quantidade', 3, 'unidade', 'UN', 'preco_unitario', 4)
    )
  );
  IF v_res->>'status' <> 'aprovado' THEN
    RAISE EXCEPTION 'aprovação automática deveria gerar status aprovado, obtido %', v_res->>'status';
  END IF;
  IF (SELECT count(*) FROM public.com_pedido_itens WHERE pedido_id = (v_res->>'id')::uuid) <> 2 THEN
    RAISE EXCEPTION 'pedido deveria ter duas linhas';
  END IF;
  IF (SELECT valor_total FROM public.com_pedidos WHERE id = (v_res->>'id')::uuid) <> 33 THEN
    RAISE EXCEPTION 'total deveria ser calculado no Postgres';
  END IF;

  v_res := public.com_rpc_gerar_pedido_reposicao(
    v_empresa,
    v_chave,
    v_forn,
    v_comp,
    'produtivo',
    DATE '2027-01-04',
    jsonb_build_array(
      jsonb_build_object('sku_id', v_sku, 'quantidade', 9, 'unidade', 'UN', 'preco_unitario', 1)
    )
  );
  IF COALESCE((v_res->>'idempotente')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'reenvio da mesma chave deveria ser idempotente';
  END IF;

  RESET ROLE;
  UPDATE public.com_config
     SET aprovacao_ativa = true
   WHERE empresa_id = v_empresa;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth::text, true);

  v_res := public.com_rpc_gerar_pedido_reposicao(
    v_empresa,
    v_chave2,
    v_forn,
    v_comp,
    'consumo',
    DATE '2027-01-10',
    jsonb_build_array(
      jsonb_build_object('sku_id', v_sku, 'quantidade', 1, 'unidade', 'UN', 'preco_unitario', 179.32)
    )
  );
  IF v_res->>'status' <> 'aguardando_aprovacao' THEN
    RAISE EXCEPTION 'alçada deveria gerar aguardando_aprovacao, obtido %', v_res->>'status';
  END IF;

  BEGIN
    PERFORM public.com_rpc_gerar_pedido_reposicao(
      v_empresa,
      v_chave3,
      v_forn,
      v_comp,
      'produtivo',
      DATE '2027-01-10',
      jsonb_build_array(
        jsonb_build_object('sku_id', v_sku, 'quantidade', 1, 'unidade', 'UN', 'preco_unitario', 10),
        jsonb_build_object('sku_id', '00000000-0000-0000-0000-000000000099', 'quantidade', 1, 'unidade', 'UN', 'preco_unitario', 10)
      )
    );
    RAISE EXCEPTION 'falha de item deveria abortar a geração';
  EXCEPTION
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_erro = MESSAGE_TEXT;
      IF v_erro LIKE 'falha de item deveria abortar%' THEN
        RAISE;
      END IF;
  END;

  RESET ROLE;
  SELECT count(*) INTO v_pedidos_depois FROM public.com_pedidos WHERE empresa_id = v_empresa;
  IF v_pedidos_depois <> v_pedidos_antes + 2 THEN
    RAISE EXCEPTION 'rollback/idempotência inesperados: antes %, depois %', v_pedidos_antes, v_pedidos_depois;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.com_pedido_reposicao_idempotencia WHERE chave = v_chave3
  ) THEN
    RAISE EXCEPTION 'chave da geração falha não deveria persistir';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_op, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_auth_op::text, true);
  BEGIN
    PERFORM public.com_rpc_gerar_pedido_reposicao(
      v_empresa,
      'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeee4',
      v_forn,
      v_comp,
      'produtivo',
      DATE '2027-01-10',
      jsonb_build_array(
        jsonb_build_object('sku_id', v_sku, 'quantidade', 1, 'unidade', 'UN', 'preco_unitario', 10)
      )
    );
    RAISE EXCEPTION 'operador sem create não deveria gerar pedido';
  EXCEPTION
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_erro = MESSAGE_TEXT;
      IF v_erro LIKE 'operador sem create%' THEN
        RAISE;
      END IF;
      IF v_erro NOT LIKE 'ACESSO_NEGADO%' THEN
        RAISE EXCEPTION 'bloqueio de não autorizado inesperado: %', v_erro;
      END IF;
  END;
END $$;

ROLLBACK;
