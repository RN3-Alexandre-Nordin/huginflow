-- H08-D — regularização pontual da caixa KM6QC (DEV vujqukqsfwmoezwyuoum).
-- Não é migration. Não cria RPC permanente. Não altera H08-B, H08-C, o motor,
-- policies nem grants de objetos já existentes. O único GRANT/REVOKE é o EXECUTE
-- da função pontual, desfeito pelo DROP antes do COMMIT.
-- Não executar sem autorização explícita. Não usar em PROD.
--
-- Escopo: uma entrada física de 1 UN no local temporário EXP01, vinculada à leitura
-- já recebida comercialmente. Não cria recebimento, não reabre a caixa e não
-- mexe em KM6OC, no pedido, no saldo por UPDATE direto nem na data do movimento
-- (est_registrar_movimento_atomico grava now()).
--
-- H08-D.2 — viabilização administrativa, sem policy nova e sem RPC permanente.
-- com_caixa_efetivacoes segue só com policy de SELECT. Esse bloqueio está correto
-- e não é alterado. O complemento do JSON histórico roda dentro de uma função
-- SECURITY DEFINER criada e removida na mesma transação, antes do COMMIT.
--
-- Privilégio: a função executa com os direitos do proprietário (a sessão
-- administrativa que a cria, postgres/supabase_admin, que ignora RLS). A segurança
-- interna NÃO depende da RLS de com_caixa_efetivacoes. Depende das validações
-- explícitas feitas antes de qualquer escrita: auth.uid(), auth.role(), usuário
-- ativo neste empresa_id e permissões de entrada e conferência. Não há parâmetro
-- externo; empresa, caixa, leitura e quantidades estão fixos no corpo.
--
-- Chamada: o editor nasce como postgres. Os claims abaixo são simulação
-- administrativa autorizada (set_config na sessão), não autenticação real do
-- operador e não um JWT emitido pelo provedor. Eles só preenchem auth.uid() e
-- auth.role() com a identidade fixa já conferida no corpo. SET LOCAL ROLE
-- authenticated vale só para o chamador. EXECUTE fica restrito a authenticated
-- durante a transação (PUBLIC, anon e service_role revogados). Dentro da função,
-- current_user é o proprietário, não o chamador; por isso a identidade conferida
-- é auth.uid()/auth.role(), não current_user.
-- Qualquer exceção aborta a transação inteira, inclusive o CREATE da função.
-- Não reexecutar como postgres sem o SET ROLE e sem essa simulação de claims.

-- =============================================================================
-- 1. Conferência ANTES (somente leitura). Rodar isolada, antes do bloco 2.
-- =============================================================================

-- Pedido, caixas, recebimento comercial e leituras.
SELECT p.id AS pedido_id, p.empresa_id, p.numero, p.status,
       c.codigo AS caixa, c.status AS caixa_status, c.recebimento_id,
       l.id AS leitura_id, l.quantidade_recebida, l.local_id, l.local_temporario,
       l.movimento_id, l.lote_entrada_id, l.alocado_em
FROM public.com_pedidos p
JOIN public.com_caixas c ON c.pedido_id = p.id AND c.empresa_id = p.empresa_id
LEFT JOIN public.com_importado_leituras l ON l.caixa_id = c.id AND l.empresa_id = c.empresa_id
WHERE p.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND p.id = '1430036d-c931-40c3-88d3-79cbdbf4ed4d'
ORDER BY c.codigo;

-- Recebimento comercial (esperado: dois itens de 1 UN, total 2).
SELECT r.id, r.observacao, ri.id AS item_id, ri.pedido_item_id, ri.quantidade,
       ri.divergencia_quantidade, ri.divergencia_preco
FROM public.com_recebimentos r
JOIN public.com_recebimento_itens ri ON ri.recebimento_id = r.id AND ri.empresa_id = r.empresa_id
WHERE r.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND r.pedido_id = '1430036d-c931-40c3-88d3-79cbdbf4ed4d'
ORDER BY r.created_at;

-- Saldos do SKU e cardex.
SELECT loc.codigo, loc.temporario, loc.ativo, s.quantidade
FROM public.est_saldos s
JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
WHERE s.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND s.sku_id = '44717354-b960-47e3-a883-40f68dcee0ee'
ORDER BY loc.codigo;

SELECT m.id, m.tipo, m.quantidade, loc.codigo AS local, m.documento, m.motivo, m.created_at
FROM public.est_movimentos m
JOIN public.cad_locais_estoque loc ON loc.id = m.local_id AND loc.empresa_id = m.empresa_id
WHERE m.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND m.sku_id = '44717354-b960-47e3-a883-40f68dcee0ee'
ORDER BY m.created_at;

-- Efetivação histórica (KM6QC deve seguir com movimentos = 0 até o bloco 2).
SELECT e.id, c.codigo, e.modalidade, e.local_id, e.recebimento_id,
       e.resultado->>'destino' AS destino,
       e.resultado->'movimentos' AS movimentos,
       e.resultado->'regularizacao_historica' AS regularizacao
FROM public.com_caixa_efetivacoes e
JOIN public.com_caixas c ON c.id = e.caixa_id AND c.empresa_id = e.empresa_id
WHERE e.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND e.caixa_id IN (
    '5b3c8624-8e74-4db4-8cb8-2f2b07c305a8',
    'bf525458-9961-41a8-b2b8-205e69cfcf5b'
  );

-- =============================================================================
-- 2. Regularização. Uma transação. Interrompe sem gravar se qualquer trava falhar.
--    Segunda execução só retorna se o estado H08-D inteiro conferir.
--    A função não sobrevive ao COMMIT. Falha em qualquer passo desfaz o CREATE.
-- =============================================================================

BEGIN;

CREATE FUNCTION public.h08d_regularizar_km6qc_pontual()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $h08d$
DECLARE
  c_empresa uuid := '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
  c_auth uuid := '17e3448c-2df3-422f-b002-c1da73543d90';
  c_pedido uuid := '1430036d-c931-40c3-88d3-79cbdbf4ed4d';
  c_caixa uuid := '5b3c8624-8e74-4db4-8cb8-2f2b07c305a8';
  c_leitura uuid := '487193e8-2fbd-49e7-a547-ffe877a22b78';
  c_recebimento uuid := '866153c0-d460-4789-80f3-e56f0d4a8879';
  c_item uuid := '25a300e5-c95b-49f8-a5f5-2f4e1c71a62d';
  c_efetivacao uuid := '8fb83ca2-045b-4c5c-b2fb-db252fb3527d';
  c_sku uuid := '44717354-b960-47e3-a883-40f68dcee0ee';
  c_local uuid := 'ecc41888-21fe-4b14-b85e-6bd2e4d2b2f2';
  c_fornecedor uuid := 'ff28930d-907f-49f9-ab23-191fa95c2395';
  c_caixa_oc uuid := 'bf525458-9961-41a8-b2b8-205e69cfcf5b';
  c_mov_oc uuid := 'af36cb36-75fd-40cf-8070-a41e86b71893';
  c_local_branco uuid := 'af98cc03-fdb2-43a4-8d9e-b2f4c92188c0';
  c_motivo text := 'Regularização histórica H08-D da caixa KM6QC: entrada física de 1 UN já aceita comercialmente no local temporário EXP01, leitura 487193e8-2fbd-49e7-a547-ffe877a22b78.';
  v_usuario uuid;
  v_auth_lido uuid;
  v_requisicao uuid;
  v_pedido_status text;
  v_caixas integer;
  v_qtd_recebida numeric;
  v_local_temp text;
  v_local_leitura uuid;
  v_mov_leitura uuid;
  v_lote_leitura uuid;
  v_rec_leitura uuid;
  v_qtd_item numeric;
  v_item_sku uuid;
  v_controla_lote boolean;
  v_controla_serie boolean;
  v_modalidade text;
  v_efetivacao_local uuid;
  v_efetivacao_rec uuid;
  v_assinatura text;
  v_efetivacao_em timestamptz;
  v_resultado_original jsonb;
  v_resultado_novo jsonb;
  v_totais jsonb;
  v_regularizacao jsonb;
  v_um text;
  v_sku_ativo boolean;
  v_locais integer;
  v_lote uuid;
  v_numero text;
  v_lote_status text;
  v_item_entrada uuid;
  v_res jsonb;
  v_movimento uuid;
  v_saldo_branco numeric;
  v_saldo_exp numeric;
  v_fisico numeric;
  v_elegivel numeric;
  v_qtd_comercial numeric;
  v_recebimentos integer;
  v_mov_h08 integer;
  v_sum_movimentar numeric;
BEGIN
  -- Dentro da função, current_user é o proprietário (BYPASSRLS). O chamador é
  -- identificado pelos claims, antes de lock, leitura privilegiada ou escrita.
  IF auth.uid() IS DISTINCT FROM c_auth
     OR auth.role() IS DISTINCT FROM 'authenticated' THEN
    RAISE EXCEPTION
      'Chamador recusado antes da execução privilegiada (auth.uid()=%, auth.role()=%). A função roda como proprietário e não usa a RLS como controle.',
      auth.uid(), auth.role();
  END IF;

  SELECT u.id
    INTO v_usuario
  FROM public.usuarios u
  WHERE u.auth_user_id = c_auth
    AND u.empresa_id = c_empresa
    AND COALESCE(u.ativo, true);

  SELECT u.auth_user_id
    INTO v_auth_lido
  FROM public.usuarios u
  WHERE u.id = v_usuario
    AND u.empresa_id = c_empresa;

  IF v_usuario IS NULL
     OR v_auth_lido IS DISTINCT FROM c_auth
     OR v_auth_lido IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'usuarios.id e usuarios.auth_user_id não conferem com a sessão neste empresa_id.';
  END IF;

  IF NOT (
       COALESCE(public.check_permission('estoque_entradas', 'create'), false)
       OR COALESCE(public.check_permission('estoque_entradas', 'edit'), false)
       OR COALESCE(public.check_permission('estoque', 'edit'), false)
     )
     OR NOT (
       COALESCE(public.check_permission('compras_conferencia', 'create'), false)
       OR COALESCE(public.check_permission('compras_conferencia', 'edit'), false)
     ) THEN
    RAISE EXCEPTION 'Permissão efetiva insuficiente para entrada de estoque e conferência. A regularização foi cancelada.';
  END IF;

  SELECT e.requisicao_id
    INTO v_requisicao
  FROM public.com_caixa_efetivacoes e
  WHERE e.id = c_efetivacao
    AND e.empresa_id = c_empresa
    AND e.caixa_id = c_caixa;
  IF v_requisicao IS NULL THEN
    RAISE EXCEPTION 'Efetivação KM6QC sem requisição neste empresa_id.';
  END IF;

  -- Mesma ordem de H08-C: efetivar da requisição, depois fechamento da caixa.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(c_empresa::text || ':caixa-efetivar:' || v_requisicao::text)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(c_empresa::text || ':caixa-fechamento:' || c_caixa::text)
  );

  -- Ordem relativa de H08-C nas tabelas compartilhadas:
  -- efetivacoes, pedidos, pedido_itens, skus, locais, caixas, leituras.
  SELECT e.modalidade, e.local_id, e.recebimento_id, e.assinatura, e.created_at,
         e.resultado, e.resultado->'regularizacao_historica'
    INTO v_modalidade, v_efetivacao_local, v_efetivacao_rec, v_assinatura, v_efetivacao_em,
         v_resultado_original, v_regularizacao
  FROM public.com_caixa_efetivacoes e
  WHERE e.id = c_efetivacao
    AND e.empresa_id = c_empresa
    AND e.caixa_id = c_caixa
    AND e.requisicao_id = v_requisicao
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Efetivação KM6QC não encontrada neste empresa_id.';
  END IF;

  SELECT p.status
    INTO v_pedido_status
  FROM public.com_pedidos p
  WHERE p.id = c_pedido
    AND p.empresa_id = c_empresa
    AND p.numero = 'Q58905'
    AND p.fornecedor_id = c_fornecedor
  FOR UPDATE;
  IF NOT FOUND OR v_pedido_status IS DISTINCT FROM 'recebido' THEN
    RAISE EXCEPTION 'O pedido Q58905 não está recebido neste empresa_id.';
  END IF;

  SELECT i.sku_id
    INTO v_item_sku
  FROM public.com_pedido_itens i
  WHERE i.id = c_item
    AND i.empresa_id = c_empresa
    AND i.pedido_id = c_pedido
  FOR UPDATE;
  IF NOT FOUND OR v_item_sku IS DISTINCT FROM c_sku THEN
    RAISE EXCEPTION 'O item do pedido não é o SKU 8102190612.';
  END IF;

  SELECT s.unidade_estoque, COALESCE(s.ativo, false),
         COALESCE(s.controla_lote, false), COALESCE(s.controla_serie, false)
    INTO v_um, v_sku_ativo, v_controla_lote, v_controla_serie
  FROM public.cad_skus s
  WHERE s.id = c_sku
    AND s.empresa_id = c_empresa
    AND s.codigo = '8102190612'
  FOR UPDATE;
  IF NOT FOUND OR NOT v_sku_ativo OR NULLIF(pg_catalog.btrim(v_um), '') IS DISTINCT FROM 'UN'
     OR v_controla_lote OR v_controla_serie THEN
    RAISE EXCEPTION 'SKU 8102190612 inativo, sem unidade UN, ou com controle de lote/série após o lock.';
  END IF;

  PERFORM 1
  FROM public.cad_locais_estoque l
  WHERE l.empresa_id = c_empresa
    AND l.id IN (c_local, c_local_branco)
  ORDER BY l.id
  FOR UPDATE;
  SELECT COUNT(*)
    INTO v_locais
  FROM public.cad_locais_estoque l
  WHERE l.empresa_id = c_empresa
    AND (
      (l.id = c_local AND l.codigo = 'EXP01' AND COALESCE(l.temporario, false) AND COALESCE(l.ativo, false))
      OR (l.id = c_local_branco AND l.codigo = 'BRANCO' AND NOT COALESCE(l.temporario, false) AND COALESCE(l.ativo, false))
    );
  IF v_locais IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'BRANCO ou EXP01 não confere como local ativo desta empresa após o lock.';
  END IF;

  PERFORM 1
  FROM public.com_caixas c
  WHERE c.empresa_id = c_empresa
    AND c.id IN (c_caixa, c_caixa_oc)
  ORDER BY c.id
  FOR UPDATE;
  SELECT COUNT(*)
    INTO v_caixas
  FROM public.com_caixas c
  WHERE c.empresa_id = c_empresa
    AND c.pedido_id = c_pedido
    AND (
      (c.id = c_caixa AND c.codigo = 'KM6QC' AND c.status = 'lida' AND c.recebimento_id = c_recebimento)
      OR (c.id = c_caixa_oc AND c.codigo = 'KM6OC' AND c.status = 'lida')
    );
  IF v_caixas IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'KM6QC ou KM6OC não está lida neste empresa_id após o lock.';
  END IF;

  PERFORM 1
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = c_empresa
    AND l.id IN (c_leitura, (
      SELECT o.id
      FROM public.com_importado_leituras o
      WHERE o.empresa_id = c_empresa
        AND o.caixa_id = c_caixa_oc
        AND o.movimento_id = c_mov_oc
    ))
  ORDER BY l.id
  FOR UPDATE;

  SELECT l.quantidade_recebida, l.local_temporario, l.local_id, l.movimento_id, l.lote_entrada_id, l.recebimento_id
    INTO v_qtd_recebida, v_local_temp, v_local_leitura, v_mov_leitura, v_lote_leitura, v_rec_leitura
  FROM public.com_importado_leituras l
  WHERE l.id = c_leitura
    AND l.empresa_id = c_empresa
    AND l.caixa_id = c_caixa
    AND l.pedido_id = c_pedido
    AND l.pedido_item_id = c_item;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Leitura KM6QC não encontrada neste empresa_id.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_importado_leituras l
    JOIN public.est_movimentos m ON m.id = l.movimento_id AND m.empresa_id = l.empresa_id
    WHERE l.empresa_id = c_empresa
      AND l.caixa_id = c_caixa_oc
      AND l.movimento_id = c_mov_oc
      AND l.local_id = c_local_branco
      AND l.quantidade_recebida = 1
      AND m.empresa_id = c_empresa
      AND m.sku_id = c_sku
      AND m.local_id = c_local_branco
      AND m.quantidade = 1
      AND m.tipo = 'entrada'
  ) THEN
    RAISE EXCEPTION 'A leitura ou o movimento original da KM6OC divergiu. Nada foi regularizado.';
  END IF;

  IF v_mov_leitura IS NOT NULL OR v_regularizacao IS NOT NULL THEN
    IF v_regularizacao->>'protocolo' = 'H08-D'
       AND (v_regularizacao->>'leitura_id')::uuid = c_leitura
       AND (v_regularizacao->>'movimento_id')::uuid = v_mov_leitura
       AND (v_regularizacao->>'lote_entrada_id')::uuid IS NOT NULL
       AND v_lote_leitura IS NOT NULL
       AND v_lote_leitura = (v_regularizacao->>'lote_entrada_id')::uuid
       AND (v_regularizacao->>'local_id')::uuid = c_local
       AND v_qtd_recebida = 1
       AND v_local_temp = 'EXP01'
       AND v_local_leitura = c_local
       AND v_rec_leitura = c_recebimento
       AND v_regularizacao->'efetivacao_original' IS NOT NULL
       AND EXISTS (
         SELECT 1
         FROM public.est_movimentos m
         WHERE m.id = v_mov_leitura
           AND m.empresa_id = c_empresa
           AND m.sku_id = c_sku
           AND m.local_id = c_local
           AND m.quantidade = 1
           AND m.tipo = 'entrada'
           AND m.lote_entrada_id = v_lote_leitura
           AND m.lote_entrada_id = (v_regularizacao->>'lote_entrada_id')::uuid
           AND m.motivo = c_motivo
       )
       AND EXISTS (
         SELECT 1
         FROM public.est_entrada_lotes el
         JOIN public.est_entrada_itens ei
           ON ei.lote_id = el.id AND ei.empresa_id = el.empresa_id
         WHERE el.id = (v_regularizacao->>'lote_entrada_id')::uuid
           AND el.empresa_id = c_empresa
           AND el.local_id = c_local
           AND el.status = 'concluido'
           AND ei.empresa_id = c_empresa
           AND ei.sku_id = c_sku
           AND ei.movimento_id = v_mov_leitura
           AND ei.quantidade_estoque = 1
       ) THEN
      RAISE NOTICE 'H08-D já aplicada nesta leitura. Nenhuma nova movimentação.';
      RETURN;
    END IF;
    RAISE EXCEPTION 'Estado inconsistente da H08-D. Nenhuma nova entrada será gerada.';
  END IF;

  IF v_qtd_recebida IS DISTINCT FROM 1
     OR v_local_temp IS DISTINCT FROM 'EXP01'
     OR v_local_leitura IS NOT NULL
     OR v_rec_leitura IS DISTINCT FROM c_recebimento
     OR v_modalidade IS DISTINCT FROM 'temporario'
     OR v_efetivacao_local IS DISTINCT FROM c_local
     OR v_efetivacao_rec IS DISTINCT FROM c_recebimento
     OR v_resultado_original->'movimentos' IS DISTINCT FROM '0'::jsonb
     OR v_assinatura IS NULL
     OR v_efetivacao_em IS NULL THEN
    RAISE EXCEPTION 'A leitura ou a efetivação histórica da KM6QC divergiu do diagnóstico.';
  END IF;

  SELECT ri.quantidade
    INTO v_qtd_item
  FROM public.com_recebimento_itens ri
  WHERE ri.empresa_id = c_empresa
    AND ri.recebimento_id = c_recebimento
    AND ri.pedido_item_id = c_item
  FOR UPDATE;
  IF v_qtd_item IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'A quantidade comercial da KM6QC divergiu de 1 UN.';
  END IF;

  PERFORM 1
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa
    AND s.sku_id = c_sku
    AND s.local_id IN (c_local_branco, c_local)
  ORDER BY s.local_id
  FOR UPDATE;

  SELECT COALESCE(SUM(s.quantidade), 0)
    INTO v_saldo_branco
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa AND s.sku_id = c_sku AND s.local_id = c_local_branco;
  SELECT COALESCE(SUM(s.quantidade), 0)
    INTO v_saldo_exp
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa AND s.sku_id = c_sku AND s.local_id = c_local;
  SELECT COALESCE(SUM(s.quantidade), 0)
    INTO v_fisico
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa AND s.sku_id = c_sku;
  SELECT COALESCE(SUM(s.quantidade), 0)
    INTO v_elegivel
  FROM public.est_saldos s
  JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
  WHERE s.empresa_id = c_empresa
    AND s.sku_id = c_sku
    AND COALESCE(loc.ativo, false)
    AND NOT COALESCE(loc.temporario, false);
  SELECT COALESCE(SUM(ri.quantidade), 0), COUNT(DISTINCT r.id)
    INTO v_qtd_comercial, v_recebimentos
  FROM public.com_recebimentos r
  JOIN public.com_recebimento_itens ri ON ri.recebimento_id = r.id AND ri.empresa_id = r.empresa_id
  WHERE r.empresa_id = c_empresa AND r.pedido_id = c_pedido;

  IF v_saldo_branco IS DISTINCT FROM 1
     OR v_saldo_exp IS DISTINCT FROM 0
     OR v_fisico IS DISTINCT FROM 1
     OR v_elegivel IS DISTINCT FROM 1
     OR v_qtd_comercial IS DISTINCT FROM 2
     OR v_recebimentos IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION
      'Saldos iniciais divergentes (BRANCO %, EXP01 %, físico %, elegível %, comercial %).',
      v_saldo_branco, v_saldo_exp, v_fisico, v_elegivel, v_qtd_comercial;
  END IF;

  -- A policy de UPDATE de com_caixa_efetivacoes continua ausente de propósito.
  -- O UPDATE abaixo só ocorre aqui, como proprietário, depois das validações.

  INSERT INTO public.est_entrada_lotes (
    empresa_id, origem, status, pessoa_id, local_id, documento, observacao, usuario_id, movimento_em
  ) VALUES (
    c_empresa, 'lote_tela', 'processando', c_fornecedor, c_local,
    'Q58905', c_motivo, v_usuario, pg_catalog.now()
  )
  RETURNING id, numero INTO v_lote, v_numero;

  INSERT INTO public.est_entrada_itens (
    empresa_id, lote_id, linha, sku_id, unidade_origem, quantidade_origem,
    unidade_estoque, quantidade_estoque, fator_conversao, status
  ) VALUES (
    c_empresa, v_lote, 1, c_sku, v_um, 1, v_um, 1, 1, 'ok'
  )
  RETURNING id INTO v_item_entrada;

  v_res := public.est_registrar_movimento_atomico(
    p_empresa_id => c_empresa,
    p_tipo => 'entrada',
    p_sku_id => c_sku,
    p_local_id => c_local,
    p_quantidade => 1,
    p_documento => 'Q58905',
    p_pessoa_id => c_fornecedor,
    p_origem => 'lote_tela',
    p_lote_entrada_id => v_lote,
    p_motivo => c_motivo,
    p_usuario_id => v_usuario,
    p_permitir_saldo_negativo => false,
    p_lote_produto_id => NULL,
    p_numero_serie => NULL
  );
  v_movimento := NULLIF(v_res->>'movimento_id', '')::uuid;
  IF COALESCE(v_res->>'success', '') IS DISTINCT FROM 'true' OR v_movimento IS NULL THEN
    RAISE EXCEPTION 'Movimento de estoque não confirmado. A regularização foi cancelada.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.est_movimentos m
    WHERE m.id = v_movimento
      AND m.empresa_id = c_empresa
      AND m.sku_id = c_sku
      AND m.local_id = c_local
      AND m.quantidade = 1
      AND m.tipo = 'entrada'
      AND m.lote_entrada_id = v_lote
      AND m.motivo = c_motivo
  ) THEN
    RAISE EXCEPTION 'O movimento confirmado não atende empresa, SKU, EXP01, quantidade, tipo, lote ou motivo.';
  END IF;

  UPDATE public.est_entrada_itens
  SET movimento_id = v_movimento, updated_at = pg_catalog.now()
  WHERE id = v_item_entrada
    AND empresa_id = c_empresa
    AND lote_id = v_lote
    AND sku_id = c_sku
    AND movimento_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item de entrada não vinculado. A regularização foi cancelada.';
  END IF;

  UPDATE public.est_entrada_lotes
  SET status = 'concluido', updated_at = pg_catalog.now()
  WHERE id = v_lote
    AND empresa_id = c_empresa
    AND local_id = c_local
    AND status = 'processando';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lote de entrada não concluído. A regularização foi cancelada.';
  END IF;

  SELECT el.status
    INTO v_lote_status
  FROM public.est_entrada_lotes el
  WHERE el.id = v_lote
    AND el.empresa_id = c_empresa
    AND el.local_id = c_local;
  IF v_lote_status IS DISTINCT FROM 'concluido' THEN
    RAISE EXCEPTION 'O lote não permaneceu concluído após a atualização.';
  END IF;

  UPDATE public.com_importado_leituras
  SET local_id = c_local,
      alocado_em = pg_catalog.now(),
      movimento_id = v_movimento,
      lote_entrada_id = v_lote
  WHERE id = c_leitura
    AND empresa_id = c_empresa
    AND caixa_id = c_caixa
    AND pedido_id = c_pedido
    AND movimento_id IS NULL
    AND lote_entrada_id IS NULL
    AND local_id IS NULL
    AND local_temporario = 'EXP01'
    AND quantidade_recebida = 1
    AND recebimento_id = c_recebimento;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A leitura mudou durante a regularização. A operação foi cancelada.';
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(
           CASE
             WHEN elem->>'unidade' = 'UN'
               THEN elem || pg_catalog.jsonb_build_object('quantidade_movimentar', 1)
             ELSE elem
           END
           ORDER BY elem->>'unidade'
         ), '[]'::jsonb)
    INTO v_totais
  FROM pg_catalog.jsonb_array_elements(COALESCE(v_resultado_original->'totais', '[]'::jsonb)) elem;

  v_resultado_novo := (v_resultado_original - 'regularizacao_historica')
    || pg_catalog.jsonb_build_object(
      'movimentos', 1,
      'entradas', pg_catalog.jsonb_build_array(v_numero),
      'totais', v_totais,
      'regularizacao_historica', pg_catalog.jsonb_build_object(
        'protocolo', 'H08-D',
        'leitura_id', c_leitura,
        'movimento_id', v_movimento,
        'lote_entrada_id', v_lote,
        'lote_numero', v_numero,
        'local_id', c_local,
        'local_temporario', 'EXP01',
        'quantidade', 1,
        'motivo', c_motivo,
        'registrado_em', pg_catalog.now(),
        'movimentos_na_efetivacao_original', 0,
        'recebimento_id_preservado', c_recebimento,
        'efetivacao_original', v_resultado_original
      )
    );

  UPDATE public.com_caixa_efetivacoes e
  SET resultado = v_resultado_novo
  WHERE e.id = c_efetivacao
    AND e.empresa_id = c_empresa
    AND e.caixa_id = c_caixa
    AND e.recebimento_id = c_recebimento
    AND e.modalidade = 'temporario'
    AND e.assinatura = v_assinatura
    AND e.created_at = v_efetivacao_em
    AND NOT (e.resultado ? 'regularizacao_historica');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A efetivação histórica não pôde ser complementada.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.com_caixa_efetivacoes e
    WHERE e.id = c_efetivacao
      AND e.empresa_id = c_empresa
      AND (
        e.assinatura IS DISTINCT FROM v_assinatura
        OR e.created_at IS DISTINCT FROM v_efetivacao_em
        OR e.recebimento_id IS DISTINCT FROM c_recebimento
        OR e.resultado->'regularizacao_historica'->'efetivacao_original' IS DISTINCT FROM v_resultado_original
        OR e.resultado->'movimentos' IS DISTINCT FROM '1'::jsonb
        OR pg_catalog.jsonb_array_length(COALESCE(e.resultado->'entradas', '[]'::jsonb)) IS DISTINCT FROM 1
      )
  ) THEN
    RAISE EXCEPTION 'Assinatura, recebimento, data ou JSON original da efetivação não permaneceram coerentes.';
  END IF;

  SELECT COALESCE(SUM((elem->>'quantidade_movimentar')::numeric), 0)
    INTO v_sum_movimentar
  FROM public.com_caixa_efetivacoes e
  CROSS JOIN pg_catalog.jsonb_array_elements(COALESCE(e.resultado->'totais', '[]'::jsonb)) elem
  WHERE e.id = c_efetivacao
    AND e.empresa_id = c_empresa;
  IF v_sum_movimentar IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'totais.quantidade_movimentar não soma 1 após a regularização.';
  END IF;

  SELECT COALESCE(SUM(ri.quantidade), 0), COUNT(DISTINCT r.id)
    INTO v_qtd_comercial, v_recebimentos
  FROM public.com_recebimentos r
  JOIN public.com_recebimento_itens ri ON ri.recebimento_id = r.id AND ri.empresa_id = r.empresa_id
  WHERE r.empresa_id = c_empresa AND r.pedido_id = c_pedido;

  SELECT COALESCE(SUM(s.quantidade), 0) INTO v_saldo_branco
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa AND s.sku_id = c_sku AND s.local_id = c_local_branco;
  SELECT COALESCE(SUM(s.quantidade), 0) INTO v_saldo_exp
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa AND s.sku_id = c_sku AND s.local_id = c_local;
  SELECT COALESCE(SUM(s.quantidade), 0) INTO v_fisico
  FROM public.est_saldos s
  WHERE s.empresa_id = c_empresa AND s.sku_id = c_sku;
  SELECT COALESCE(SUM(s.quantidade), 0) INTO v_elegivel
  FROM public.est_saldos s
  JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
  WHERE s.empresa_id = c_empresa
    AND s.sku_id = c_sku
    AND COALESCE(loc.ativo, false)
    AND NOT COALESCE(loc.temporario, false);

  SELECT COUNT(*)
    INTO v_mov_h08
  FROM public.est_movimentos m
  WHERE m.empresa_id = c_empresa
    AND m.sku_id = c_sku
    AND m.motivo = c_motivo;

  IF v_saldo_branco IS DISTINCT FROM 1
     OR v_saldo_exp IS DISTINCT FROM 1
     OR v_fisico IS DISTINCT FROM 2
     OR v_elegivel IS DISTINCT FROM 1
     OR v_qtd_comercial IS DISTINCT FROM 2
     OR v_recebimentos IS DISTINCT FROM 2
     OR v_mov_h08 IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION
      'Fechamento divergente (BRANCO %, EXP01 %, físico %, elegível %, comercial %, movimentos H08-D %).',
      v_saldo_branco, v_saldo_exp, v_fisico, v_elegivel, v_qtd_comercial, v_mov_h08;
  END IF;

  IF (SELECT p.status FROM public.com_pedidos p WHERE p.id = c_pedido AND p.empresa_id = c_empresa) IS DISTINCT FROM 'recebido'
     OR (SELECT c.status FROM public.com_caixas c WHERE c.id = c_caixa AND c.empresa_id = c_empresa) IS DISTINCT FROM 'lida'
     OR (SELECT c.status FROM public.com_caixas c WHERE c.id = c_caixa_oc AND c.empresa_id = c_empresa) IS DISTINCT FROM 'lida'
     OR NOT EXISTS (
       SELECT 1
       FROM public.com_importado_leituras l
       JOIN public.est_movimentos m ON m.id = l.movimento_id AND m.empresa_id = l.empresa_id
       WHERE l.empresa_id = c_empresa
         AND l.caixa_id = c_caixa_oc
         AND l.movimento_id = c_mov_oc
         AND m.id = c_mov_oc
         AND m.empresa_id = c_empresa
         AND m.sku_id = c_sku
         AND m.local_id = c_local_branco
         AND m.quantidade = 1
         AND m.tipo = 'entrada'
         AND m.motivo IS DISTINCT FROM c_motivo
     ) THEN
    RAISE EXCEPTION 'Pedido, caixa ou movimento original da KM6OC mudaram. A regularização foi cancelada.';
  END IF;

  RAISE NOTICE 'H08-D concluída. lote % movimento %', v_numero, v_movimento;
END;
$h08d$;

REVOKE ALL ON FUNCTION public.h08d_regularizar_km6qc_pontual() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.h08d_regularizar_km6qc_pontual() FROM anon;
REVOKE ALL ON FUNCTION public.h08d_regularizar_km6qc_pontual() FROM service_role;
GRANT EXECUTE ON FUNCTION public.h08d_regularizar_km6qc_pontual() TO authenticated;

-- Simulação administrativa autorizada. Não autentica o operador e não substitui
-- um JWT real: só grava os dois claims que auth.uid()/auth.role() leem.
SELECT pg_catalog.set_config('request.jwt.claim.sub', '17e3448c-2df3-422f-b002-c1da73543d90', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SELECT pg_catalog.set_config(
  'request.jwt.claims',
  pg_catalog.jsonb_build_object(
    'sub', '17e3448c-2df3-422f-b002-c1da73543d90',
    'role', 'authenticated'
  )::text,
  true
);

SET LOCAL ROLE authenticated;

DO $h08d_chamador$
BEGIN
  IF current_user IS DISTINCT FROM 'authenticated'
     OR auth.uid() IS DISTINCT FROM '17e3448c-2df3-422f-b002-c1da73543d90'::uuid
     OR auth.role() IS DISTINCT FROM 'authenticated'
     OR current_setting('request.jwt.claims', true) IS DISTINCT FROM pg_catalog.jsonb_build_object(
          'sub', '17e3448c-2df3-422f-b002-c1da73543d90',
          'role', 'authenticated'
        )::text
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.pg_roles r
       WHERE r.rolname = current_user
         AND (r.rolsuper OR r.rolbypassrls)
     ) THEN
    RAISE EXCEPTION
      'Impedimento de sessão: current_user=%, auth.uid()=%, auth.role()=%. A chamada exige a simulação administrativa autorizada (claims fixos, sem JWT real) e o papel authenticated. Não reexecutar como postgres.',
      current_user, auth.uid(), auth.role();
  END IF;
END;
$h08d_chamador$;

SELECT public.h08d_regularizar_km6qc_pontual();

RESET ROLE;

DROP FUNCTION public.h08d_regularizar_km6qc_pontual();

COMMIT;

-- =============================================================================
-- 3. Conferência DEPOIS. Rodar só depois do COMMIT bem-sucedido.
-- =============================================================================

SELECT loc.codigo,
       loc.temporario,
       loc.ativo,
       s.quantidade,
       CASE
         WHEN COALESCE(loc.ativo, false) AND NOT COALESCE(loc.temporario, false) THEN s.quantidade
         ELSE 0
       END AS elegivel_requisicao
FROM public.est_saldos s
JOIN public.cad_locais_estoque loc ON loc.id = s.local_id AND loc.empresa_id = s.empresa_id
WHERE s.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND s.sku_id = '44717354-b960-47e3-a883-40f68dcee0ee'
ORDER BY loc.codigo;
-- Esperado: BRANCO 1 (elegível 1), EXP01 1 (elegível 0). Físico consolidado = 2.

SELECT c.codigo, l.local_temporario, l.local_id, l.movimento_id, l.lote_entrada_id,
       l.quantidade_recebida, m.quantidade AS qtd_movimento, m.motivo, m.created_at
FROM public.com_importado_leituras l
JOIN public.com_caixas c ON c.id = l.caixa_id AND c.empresa_id = l.empresa_id
LEFT JOIN public.est_movimentos m ON m.id = l.movimento_id AND m.empresa_id = l.empresa_id
WHERE l.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND l.pedido_id = '1430036d-c931-40c3-88d3-79cbdbf4ed4d'
ORDER BY c.codigo;
-- Esperado: KM6OC no BRANCO, motivo original; KM6QC com local_temporario EXP01,
-- local_id de EXP01, movimento e lote preenchidos, motivo H08-D.

SELECT COUNT(*) AS recebimentos, COALESCE(SUM(ri.quantidade), 0) AS quantidade_comercial
FROM public.com_recebimentos r
JOIN public.com_recebimento_itens ri ON ri.recebimento_id = r.id AND ri.empresa_id = r.empresa_id
WHERE r.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98'
  AND r.pedido_id = '1430036d-c931-40c3-88d3-79cbdbf4ed4d';
-- Esperado: 2 recebimentos, 2 UN.

SELECT p.status AS pedido, cq.status AS km6qc, co.status AS km6oc
FROM public.com_pedidos p
JOIN public.com_caixas cq
  ON cq.pedido_id = p.id AND cq.empresa_id = p.empresa_id AND cq.codigo = 'KM6QC'
JOIN public.com_caixas co
  ON co.pedido_id = p.id AND co.empresa_id = p.empresa_id AND co.codigo = 'KM6OC'
WHERE p.id = '1430036d-c931-40c3-88d3-79cbdbf4ed4d'
  AND p.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
-- Esperado: recebido / lida / lida.

SELECT e.resultado->'movimentos' AS movimentos,
       e.resultado->'entradas' AS entradas,
       e.resultado->'totais' AS totais,
       e.resultado->'regularizacao_historica'->>'movimentos_na_efetivacao_original' AS original,
       e.resultado->'regularizacao_historica'->'efetivacao_original' AS efetivacao_original,
       e.resultado->'regularizacao_historica'->>'lote_numero' AS lote,
       e.assinatura,
       e.created_at,
       e.recebimento_id
FROM public.com_caixa_efetivacoes e
WHERE e.id = '8fb83ca2-045b-4c5c-b2fb-db252fb3527d'
  AND e.empresa_id = '4bba8dd8-2a45-4ab8-815c-9f8357483c98';
-- Esperado: movimentos 1, entradas com um número, totais.quantidade_movimentar somando 1,
-- JSON original integral em efetivacao_original, assinatura e created_at intactos,
-- recebimento 866153c0-d460-4789-80f3-e56f0d4a8879 preservado.
