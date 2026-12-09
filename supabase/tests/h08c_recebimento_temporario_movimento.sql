-- H08-C: roteiro integrado. Executar somente depois da migration
-- 20261201200000_com_caixa_temporario_movimento.sql aplicada no DEV e com autorização.
-- Não é migration. Envolver a execução em BEGIN; ... ROLLBACK; para não deixar saldo.
--
-- Pré-condição de cada cenário: empresa Atlas, pedido aprovado, caixa aberta,
-- tentativa aprovada com assinatura vigente, SKU ativo com unidade de estoque,
-- sem lote e sem série, local temporário ativo da mesma empresa.
--
-- 1. Definitivo sem regressão
--    com_prever_fechamento_caixa modalidade padrao.
--    Conferir quantidade_movimentar = quantidade aceita e local_destino_id = local padrão.
--    Efetivar. Saldo do local padrão sobe só a quantidade aceita. Cardex tipo entrada.
--
-- 2. Temporário com entrada física
--    Prévia temporario. local_destino_id = local escolhido. fator_conversao = 1.
--    quantidade_movimentar = quantidade aceita. assinatura_previa da versão 2.
--    Efetivar. est_saldos do local temporário aumenta. com_importado_leituras fica com
--    local_id e local_temporario preenchidos e movimento_id da entrada.
--    Requisição nesse local continua bloqueada pelo H08-B.
--
-- 3. Temporário parcial
--    Física maior que o saldo comercial. Movimento = recebida. Excedente físico não entra.
--
-- 4. Excedente físico
--    Quantidade acima da caixa. quantidade_excedente fica fora de quantidade_movimentar.
--
-- 5. Quantidade aceita zero
--    Modalidade efetiva nenhum. Sem com_recebimentos e sem est_movimentos. Caixa lida.
--
-- 6. Local temporário inativo
--    Prévia devolve bloqueio e a efetivação recusa.
--
-- 7. Local de outra empresa
--    Prévia devolve bloqueio de empresa e a efetivação recusa.
--
-- 8. Reclassificação depois da prévia
--    Guardar assinatura_previa, alterar cad_locais_estoque.temporario para false,
--    efetivar com a assinatura antiga. A transação recusa e não grava recebimento.
--
-- 9. Repetição
--    Segunda chamada com o mesmo p_requisicao_id devolve idempotente = true
--    e não cria outro movimento.
--
-- 10. Falha do motor
--    Forçar rejeição de est_registrar_movimento_atomico (SKU inativo depois da prévia
--    ou saldo/local inválido dentro da mesma transação). Nenhum recebimento,
--    leitura, lote ou movimento permanece.
--
-- 11. Transferência temporário para definitivo
--    Depois do cenário 2, transferir a quantidade aceita para local definitivo ativo.
--    Origem temporária diminui, destino definitivo aumenta, soma física permanece,
--    Cardex registra transferencia e a quantidade no destino passa a ser elegível
--    para requisição. Não há alteração estrutural nesse fluxo.
--
-- 12. Recebimento convencional
--    com_confirmar_leitura_importada continua com um único destino.
--    Gravar local_id e local_temporario juntos, sem caixa, deve violar
--    com_importado_leituras_destino_check.
--
-- 13. Destino temporário histórico
--    Leitura já gravada só com local_temporario permanece válida depois da
--    constraint nova. Nenhuma linha existente é reescrita pela migration.
--
-- 14. Novo destino temporário por caixa
--    Na efetivação, a leitura fica com local_id, local_temporario,
--    recebimento_id e quantidade_recebida > 0 antes de movimento_id.
--    Esse estado intermediário precisa passar na constraint. Depois, movimento_id
--    é preenchido na mesma transação.
--
-- 15. Leitura de caixa sem alocação
--    caixa_id preenchido, recebimento, movimento, lote, alocado_em, local_id e
--    local_temporario nulos continua válido.
--
-- 16. Histórico
--    Temporário com movimento: movimentou true e quantidade_movimentada igual à
--    soma distinta de est_movimentos na unidade de estoque, inclusive quando há
--    várias leituras no mesmo destino.
--    Temporário sem movimento: movimentou false e quantidade_movimentada nula.
--    Movimento vinculado invisível por RLS: movimentou true e
--    quantidade_movimentada nula. Não usar quantidade_recebida no lugar.
--
-- Assinatura antiga: qualquer prévia com versao 1 produz hash diferente e
-- com_efetivar_fechamento_caixa responde que a prévia mudou.

-- Execução (transação única, encerra com exceção para forçar ROLLBACK).
DO $h08c$
DECLARE
  v_emp uuid; v_emp_b uuid;
  v_auth uuid := gen_random_uuid();
  v_auth_b uuid := gen_random_uuid();
  v_auth_sem uuid := gen_random_uuid();
  v_grupo uuid; v_grupo_sem uuid;
  v_forn uuid; v_pessoa uuid;
  v_pad uuid; v_tmp uuid; v_tmp_off uuid; v_def uuid; v_loc_b uuid;
  v_sku uuid; v_sku2 uuid; v_sku_ciclo uuid;
  v_plano jsonb; v_prev jsonb; v_ef jsonb; v_res jsonb;
  v_caixa uuid; v_tent uuid; v_req uuid; v_item uuid; v_ped uuid;
  v_saldo_pad numeric; v_saldo_tmp numeric; v_saldo_def numeric; v_n int;
  v_report jsonb := '[]'::jsonb;
  v_msg text;
  v_assinatura text;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (v_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth::text || '@h08c.test', crypt('h08c', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
    (v_auth_b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth_b::text || '@h08c.test', crypt('h08c', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
    (v_auth_sem, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', v_auth_sem::text || '@h08c.test', crypt('h08c', gen_salt('bf')), now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

  INSERT INTO public.empresas (nome) VALUES ('H08C Atlas') RETURNING id INTO v_emp;
  INSERT INTO public.empresas (nome) VALUES ('H08C Convencional') RETURNING id INTO v_emp_b;
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin, permissoes)
  VALUES (v_emp, 'H08C admin', true, '{}'::jsonb) RETURNING id INTO v_grupo;
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin, permissoes)
  VALUES (v_emp, 'H08C sem estoque', false, '{"compras_pedidos":["view"],"compras_conferencia":["create"]}'::jsonb)
  RETURNING id INTO v_grupo_sem;
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  VALUES (v_auth, v_emp, v_auth, 'H08C Atlas', 'operador', v_grupo, true);
  INSERT INTO public.grupos_acesso (empresa_id, nome, is_admin) VALUES (v_emp_b, 'H08C B', true);
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  SELECT v_auth_b, v_emp_b, v_auth_b, 'H08C Outra', 'operador', g.id, true FROM public.grupos_acesso g WHERE g.empresa_id = v_emp_b;
  INSERT INTO public.usuarios (id, empresa_id, auth_user_id, nome_completo, role_global, grupo_id, ativo)
  VALUES (v_auth_sem, v_emp, v_auth_sem, 'H08C Sem estoque', 'operador', v_grupo_sem, true);

  INSERT INTO public.empresa_addons (empresa_id, addon_codigo, enabled, commercial_status, quantity, config_json)
  VALUES (v_emp, 'compras', true, 'active', 1, '{}'::jsonb), (v_emp_b, 'compras', true, 'active', 1, '{}'::jsonb);
  INSERT INTO public.com_config (empresa_id, recebimento_importados, planilha_pedido_modelo)
  VALUES (v_emp, true, 'atlas'), (v_emp_b, true, 'padrao');

  INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp, 'Fornecedor H08C') RETURNING id INTO v_forn;
  INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp, 'Requisitante H08C') RETURNING id INTO v_pessoa;

  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome, temporario) VALUES (v_emp, 'DEF-H08C', 'Definitivo H08C', false) RETURNING id INTO v_pad;
  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome, temporario) VALUES (v_emp, 'TMP-H08C', 'Temporario H08C', true) RETURNING id INTO v_tmp;
  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome, temporario, ativo) VALUES (v_emp, 'TMP-OFF', 'Temporario inativo', true, false) RETURNING id INTO v_tmp_off;
  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome, temporario) VALUES (v_emp, 'DEF2-H08C', 'Definitivo 2', false) RETURNING id INTO v_def;
  INSERT INTO public.cad_locais_estoque (empresa_id, codigo, nome, temporario) VALUES (v_emp_b, 'LOC-B', 'Local outra empresa', true) RETURNING id INTO v_loc_b;

  INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque, unidade_compra, local_padrao_id, controla_lote, controla_serie)
  VALUES (v_emp, 'SKU-H08C', 'SKU H08C', 'UN', 'UN', v_pad, false, false) RETURNING id INTO v_sku;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque, unidade_compra, local_padrao_id, controla_lote, controla_serie)
  VALUES (v_emp, 'SKU-H08C-2', 'SKU H08C 2', 'UN', 'UN', v_pad, false, false) RETURNING id INTO v_sku2;
  INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque, unidade_compra, local_padrao_id, controla_lote, controla_serie)
  VALUES (v_emp, 'SKU-H08C-CICLO', 'SKU ciclo', 'UN', 'UN', v_def, false, false) RETURNING id INTO v_sku_ciclo;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 1 definitivo
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-1', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 10, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 1, 'CX-H08C-1', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 10);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 10, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'padrao', NULL);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'padrao', NULL, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXECUTE 'RESET ROLE';
    SELECT quantidade INTO v_saldo_pad FROM public.est_saldos WHERE empresa_id = v_emp AND sku_id = v_sku AND local_id = v_pad;
    v_report := v_report || jsonb_build_array(jsonb_build_object(
      'c', 1, 'ok', (v_plano->'linhas'->0->>'quantidade_movimentar')::numeric = 10
        AND (v_plano->'linhas'->0->>'local_destino_id')::uuid = v_pad
        AND v_saldo_pad = 10 AND v_ef->>'ok' = 'true',
      'movimentar', v_plano->'linhas'->0->>'quantidade_movimentar',
      'destino', v_plano->'linhas'->0->>'local_destino_id',
      'saldo_padrao', v_saldo_pad,
      'cardex', (SELECT jsonb_agg(jsonb_build_object('tipo', m.tipo, 'qtd', m.quantidade, 'local', m.local_id)) FROM public.est_movimentos m WHERE m.empresa_id = v_emp AND m.sku_id = v_sku)
    ));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c', 1, 'ok', false, 'erro', SQLERRM));
  END;

  -- 2 temporario com entrada
  BEGIN
    EXECUTE 'RESET ROLE';
    v_req := gen_random_uuid();
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-2', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku2, 'item', 10, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 2, 'CX-H08C-2', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 10);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C-2', 'SKU-H08C-2', 10, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_tmp);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp, v_req, v_plano->>'assinatura_previa');
    v_res := public.est_atender_requisicao(v_emp, gen_random_uuid(), '[]'::jsonb);
    EXECUTE 'RESET ROLE';
    SELECT quantidade INTO v_saldo_tmp FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_tmp;
    SELECT quantidade INTO v_saldo_pad FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_pad;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',2,'ok',
      (v_plano->'linhas'->0->>'fator_conversao')='1'
      AND (v_plano->'linhas'->0->>'quantidade_movimentar')::numeric=10
      AND (v_plano->'linhas'->0->>'local_destino_id')::uuid=v_tmp
      AND v_saldo_tmp=10 AND COALESCE(v_saldo_pad,0)=0,
      'leitura', (SELECT jsonb_build_object('local_id', l.local_id, 'local_temporario', l.local_temporario, 'movimento', l.movimento_id IS NOT NULL, 'recebida', l.quantidade_recebida) FROM public.com_importado_leituras l WHERE l.caixa_id=v_caixa),
      'saldo_tmp', v_saldo_tmp, 'assinatura_v2', left(v_plano->>'assinatura_previa', 12)));
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',2,'ok',false,'erro',SQLERRM));
  END;

  -- 3 parcial: fisica 10, saldo comercial 6
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-3', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku2, 'item', 6, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 3, 'CX-H08C-3', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 10);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C-2', 'SKU-H08C-2', 10, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_tmp);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXECUTE 'RESET ROLE';
    SELECT quantidade INTO v_saldo_tmp FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_tmp;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',3,'ok',
      (v_plano->'linhas'->0->>'quantidade_movimentar')::numeric=6
      AND (v_plano->'linhas'->0->>'quantidade_nao_recebida_saldo')::numeric=4
      AND (v_plano->'linhas'->0->>'quantidade_excedente')::numeric=0
      AND v_saldo_tmp=16 AND v_ef->>'ok'='true',
      'saldo_tmp', v_saldo_tmp));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',3,'ok',false,'erro',SQLERRM)); END;

  -- 4 excedente fisico
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-4', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 10, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 4, 'CX-H08C-4', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 5);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 8, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'padrao', NULL);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'padrao', NULL, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',4,'ok',
      (v_plano->'linhas'->0->>'quantidade_movimentar')::numeric=5
      AND (v_plano->'linhas'->0->>'quantidade_excedente')::numeric=3
      AND (SELECT l.quantidade_excedente FROM public.com_importado_leituras l WHERE l.caixa_id=v_caixa)=3
      AND (SELECT m.quantidade FROM public.est_movimentos m WHERE m.id=(SELECT movimento_id FROM public.com_importado_leituras l WHERE l.caixa_id=v_caixa))=5,
      'efetivado', v_ef->>'ok'));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',4,'ok',false,'erro',SQLERRM)); END;

  -- 5 aceita zero
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-5', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 4, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_auth) RETURNING id INTO v_req;
    INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_req, v_item, 4);
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 5, 'CX-H08C-5', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 4);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 4, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'padrao', NULL);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'nenhum', NULL, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',5,'ok',
      v_plano->>'modalidade'='nenhum' AND v_ef->>'sem_recebimento'='true'
      AND (SELECT count(*) FROM public.com_recebimentos r WHERE r.pedido_id=v_ped)=1
      AND NOT EXISTS (SELECT 1 FROM public.est_movimentos m JOIN public.com_importado_leituras l ON l.movimento_id=m.id WHERE l.caixa_id=v_caixa)
      AND (SELECT status FROM public.com_caixas WHERE id=v_caixa)='lida'));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',5,'ok',false,'erro',SQLERRM)); END;

  -- 6 local inativo
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-6', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 4, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 6, 'CX-H08C-6', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 4);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 4, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_tmp_off);
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp_off, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',6,'ok',
      v_plano->'bloqueios' ? 'O local temporário está inativo.' AND v_msg IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.com_recebimentos r WHERE r.pedido_id=v_ped),
      'bloqueio', v_plano->'bloqueios', 'efetivar', v_msg));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',6,'ok',false,'erro',SQLERRM)); END;

  -- 7 local de outra empresa
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-7', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 4, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 7, 'CX-H08C-7', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 4);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 4, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_loc_b);
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_loc_b, gen_random_uuid(), COALESCE(v_plano->>'assinatura_previa','x'));
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',7,'ok',
      v_plano->'bloqueios' ? 'O local temporário não pertence a esta empresa.' AND v_msg IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.com_recebimentos r WHERE r.pedido_id=v_ped),
      'bloqueio', v_plano->'bloqueios', 'efetivar', v_msg));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',7,'ok',false,'erro',SQLERRM)); END;

  -- 8 reclassificacao depois da previa
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-8', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 2, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 8, 'CX-H08C-8', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 2);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 2, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_tmp);
    v_assinatura := v_plano->>'assinatura_previa';
    UPDATE public.cad_locais_estoque SET temporario = false WHERE id = v_tmp;
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp, gen_random_uuid(), v_assinatura);
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    UPDATE public.cad_locais_estoque SET temporario = true WHERE id = v_tmp;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',8,'ok', v_msg IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.com_recebimentos r WHERE r.pedido_id=v_ped), 'efetivar', v_msg));
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.cad_locais_estoque SET temporario = true WHERE id = v_tmp;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',8,'ok',false,'erro',SQLERRM));
  END;

  -- 9 repeticao
  BEGIN
    EXECUTE 'RESET ROLE';
    v_req := gen_random_uuid();
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-9', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 1, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 9, 'CX-H08C-9', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 1);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 1, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'padrao', NULL);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'padrao', NULL, v_req, v_plano->>'assinatura_previa');
    v_res := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'padrao', NULL, v_req, v_plano->>'assinatura_previa');
    EXECUTE 'RESET ROLE';
    SELECT count(*) INTO v_n FROM public.est_movimentos m WHERE m.empresa_id=v_emp AND m.documento='PC-H08C-9';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',9,'ok', v_ef->>'idempotente'='false' AND v_res->>'idempotente'='true' AND v_n=1, 'segunda', v_res->>'idempotente', 'movimentos', v_n));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',9,'ok',false,'erro',SQLERRM)); END;

  -- previa versao 1
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-V1', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 1, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 19, 'CX-H08C-V1', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 1);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 1, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'padrao', NULL);
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'padrao', NULL, gen_random_uuid(), repeat('a', 64));
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c','v1','ok', v_msg LIKE '%prévia mudou%' AND NOT EXISTS (SELECT 1 FROM public.com_recebimentos r WHERE r.pedido_id=v_ped), 'efetivar', v_msg));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c','v1','ok',false,'erro',SQLERRM)); END;

  -- 10 falha do motor depois da primeira movimentacao
  BEGIN
    EXECUTE 'RESET ROLE';
    CREATE OR REPLACE FUNCTION public.h08c_fail_mov() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN
      IF (SELECT count(*) FROM public.est_movimentos WHERE empresa_id = NEW.empresa_id AND documento = NEW.documento) >= 1 THEN
        RAISE EXCEPTION 'MOTOR_FORCADO';
      END IF;
      RETURN NEW;
    END $f$;
    DROP TRIGGER IF EXISTS h08c_fail_mov ON public.est_movimentos;
    CREATE TRIGGER h08c_fail_mov BEFORE INSERT ON public.est_movimentos
      FOR EACH ROW WHEN (NEW.documento = 'PC-H08C-10') EXECUTE FUNCTION public.h08c_fail_mov();
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-10', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'a', 1, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade)
    SELECT v_emp, c.id, v_item, 1 FROM public.com_caixas c WHERE false;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 10, 'CX-H08C-10', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 1);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C', 'SKU-H08C', 1, v_caixa);
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku2, 'b', 1, 'UN') RETURNING id INTO v_req;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_req, 1);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_req, 'SKU-H08C-2', 'SKU-H08C-2', 1, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'padrao', NULL);
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'padrao', NULL, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',10,'ok',
      v_msg LIKE '%MOTOR_FORCADO%'
      AND NOT EXISTS (SELECT 1 FROM public.com_recebimentos r WHERE r.pedido_id=v_ped)
      AND NOT EXISTS (SELECT 1 FROM public.est_movimentos m WHERE m.documento='PC-H08C-10')
      AND NOT EXISTS (SELECT 1 FROM public.com_importado_leituras l WHERE l.caixa_id=v_caixa AND l.movimento_id IS NOT NULL),
      'erro', v_msg));
    DROP TRIGGER IF EXISTS h08c_fail_mov ON public.est_movimentos;
  EXCEPTION WHEN OTHERS THEN
    DROP TRIGGER IF EXISTS h08c_fail_mov ON public.est_movimentos;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',10,'ok',false,'erro',SQLERRM));
  END;

  -- 11 transferencia do temporario para o definitivo
  BEGIN
    EXECUTE 'RESET ROLE';
    SELECT quantidade INTO v_saldo_tmp FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_tmp;
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_res := public.est_registrar_movimento_atomico(
      p_empresa_id => v_emp, p_tipo => 'transferencia', p_sku_id => v_sku2, p_local_id => v_tmp,
      p_quantidade => 2, p_local_destino_id => v_def, p_documento => 'TR-H08C', p_pessoa_id => NULL,
      p_origem => NULL, p_lote_entrada_id => NULL, p_lote_retirada_id => NULL, p_lote_ajuste_id => NULL,
      p_lote_remessa_id => NULL, p_remessa_item_id => NULL, p_requisicao_id => NULL, p_ajuste_sinal => NULL,
      p_motivo_codigo => NULL, p_motivo => 'H08C transferencia', p_usuario_id => v_auth,
      p_permitir_saldo_negativo => false, p_sku_poder_id => NULL, p_quantidade_poder => NULL,
      p_lote_produto_id => NULL, p_serie_id => NULL, p_numero_serie => NULL);
    EXECUTE 'RESET ROLE';
    SELECT quantidade INTO v_saldo_pad FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_tmp;
    SELECT quantidade INTO v_saldo_def FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku2 AND local_id=v_def;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',11,'ok',
      v_res->>'success'='true' AND v_saldo_pad = v_saldo_tmp - 2 AND v_saldo_def = 2,
      'rpc', v_res->>'success', 'tmp', v_saldo_pad, 'def', v_saldo_def,
      'cardex', (SELECT jsonb_agg(jsonb_build_object('tipo', tipo, 'qtd', quantidade, 'local', local_id)) FROM public.est_movimentos WHERE documento='TR-H08C')));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',11,'ok',false,'erro',SQLERRM)); END;

  -- 12 e 13 constraint de destino
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-13', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 1, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id) VALUES (v_emp, v_ped, v_auth) RETURNING id INTO v_req;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 13, 'CX-H08C-13', v_auth) RETURNING id INTO v_caixa;
    v_n := 0;
    v_assinatura := '';
    BEGIN
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, local_id)
      VALUES (v_emp, v_ped, v_item, 'A', 'A', 1, v_pad); v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN v_assinatura := v_assinatura || 'A:' || SQLERRM || ' '; END;
    BEGIN
      INSERT INTO public.com_recebimento_itens (empresa_id, recebimento_id, pedido_item_id, quantidade) VALUES (v_emp, v_req, v_item, 1);
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, local_temporario, recebimento_id, caixa_id, quantidade_recebida, quantidade_excedente)
      VALUES (v_emp, v_ped, v_item, 'B', 'B', 1, 'TMP-HIST', v_req, v_caixa, 1, 0);
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN v_assinatura := v_assinatura || 'B:' || SQLERRM || ' '; END;
    BEGIN
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, local_id, local_temporario, caixa_id, recebimento_id, quantidade_recebida, quantidade_excedente)
      VALUES (v_emp, v_ped, v_item, 'C', 'C', 1, v_tmp, 'TMP-H08C', v_caixa, v_req, 1, 0);
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN v_assinatura := v_assinatura || 'C:' || SQLERRM || ' '; END;
    BEGIN
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id)
      VALUES (v_emp, v_ped, v_item, 'D', 'D', 1, v_caixa); v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN v_assinatura := v_assinatura || 'D:' || SQLERRM || ' '; END;
    v_msg := NULL;
    BEGIN
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, local_id, local_temporario)
      VALUES (v_emp, v_ped, v_item, 'E', 'E', 1, v_pad, 'TMP-H08C');
    EXCEPTION WHEN check_violation THEN v_msg := 'ambos_sem_caixa'; END;
    BEGIN
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, local_id, local_temporario, caixa_id, recebimento_id, quantidade_recebida)
      VALUES (v_emp, v_ped, v_item, 'F', 'F', 1, v_tmp, 'TMP-H08C', v_caixa, v_req, NULL);
    EXCEPTION WHEN check_violation THEN v_msg := v_msg || '+qtd_nula'; END;
    BEGIN
      INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, local_id, local_temporario, caixa_id, recebimento_id, quantidade_recebida)
      VALUES (v_emp, v_ped, v_item, 'G', 'G', 1, v_tmp, 'TMP-H08C', v_caixa, v_req, 0);
    EXCEPTION WHEN check_violation THEN v_msg := v_msg || '+qtd_zero'; END;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c','12-13','ok', v_n=4 AND v_msg='ambos_sem_caixa+qtd_nula+qtd_zero', 'validos', v_n, 'rejeicoes', v_msg, 'falhas', v_assinatura));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c','12-13','ok',false,'erro',SQLERRM)); END;

  -- 14 historico antigo sem movimento
  BEGIN
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_prev := (SELECT jsonb_agg(d.destinos) FROM public.com_vw_pedido_historico_recebimentos d
      WHERE d.pedido_id = (SELECT p.id FROM public.com_pedidos p WHERE p.numero='PC-H08C-13' AND p.empresa_id=v_emp));
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',14,'ok',
      v_prev::text LIKE '%TMP-HIST%' AND v_prev::text LIKE '%"movimentou": false%' AND v_prev::text LIKE '%"quantidade_movimentada": null%',
      'destinos', v_prev));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',14,'ok',false,'erro',SQLERRM)); END;

  -- 15 dois movimentos de quantidade igual
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-15', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku, 'item', 10, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 15, 'CX-H08C-15', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 10);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C-CICLO', 'SKU-H08C-CICLO', 5, v_caixa);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C-CICLO', 'SKU-H08C-CICLO', 5, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_tmp);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp, gen_random_uuid(), v_plano->>'assinatura_previa');
    v_prev := (SELECT d.destinos FROM public.com_vw_pedido_historico_recebimentos d WHERE d.pedido_id=v_ped);
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',15,'ok', v_prev::text LIKE '%"quantidade_movimentada": 10%', 'destinos', v_prev,
      'movs', (SELECT jsonb_agg(m.quantidade) FROM public.est_movimentos m JOIN public.com_importado_leituras l ON l.movimento_id=m.id WHERE l.caixa_id=v_caixa)));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',15,'ok',false,'erro',SQLERRM)); END;

  -- 16 movimento oculto por RLS
  BEGIN
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_sem, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_prev := (SELECT d.destinos FROM public.com_vw_pedido_historico_recebimentos d WHERE d.pedido_id = (SELECT id FROM public.com_pedidos WHERE numero='PC-H08C-15' AND empresa_id=v_emp));
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c',16,'ok',
      v_prev::text LIKE '%"movimentou": true%' AND v_prev::text LIKE '%"quantidade_movimentada": null%',
      'destinos', v_prev));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c',16,'ok',false,'erro',SQLERRM)); END;

  -- ciclo integrado e bloqueios de seguranca
  BEGIN
    EXECUTE 'RESET ROLE';
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp, 'PC-H08C-CICLO', v_forn, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_pedido_itens (empresa_id, pedido_id, sku_id, descricao, quantidade, unidade) VALUES (v_emp, v_ped, v_sku_ciclo, 'ciclo', 10, 'UN') RETURNING id INTO v_item;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo, criado_usuario_id) VALUES (v_emp, v_ped, 30, 'CX-H08C-CICLO', v_auth) RETURNING id INTO v_caixa;
    INSERT INTO public.com_caixa_itens (empresa_id, caixa_id, pedido_item_id, quantidade) VALUES (v_emp, v_caixa, v_item, 10);
    INSERT INTO public.com_importado_leituras (empresa_id, pedido_id, pedido_item_id, codigo_lido, codigo_normalizado, quantidade, caixa_id) VALUES (v_emp, v_ped, v_item, 'SKU-H08C-CICLO', 'SKU-H08C-CICLO', 10, v_caixa);
    INSERT INTO public.com_caixa_fechamentos (empresa_id, caixa_id, pedido_id, status, solicitante_id, decisao, decisor_id, decidida_em, assinatura)
    VALUES (v_emp, v_caixa, v_ped, 'aprovada', v_auth, 'aprovada', v_auth, now(), public.com_caixa_assinatura_conferencia(v_emp, v_caixa)) RETURNING id INTO v_tent;
    v_plano := public.com_caixa_plano_fechamento(v_emp, v_caixa, v_tent, 'temporario', v_tmp);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth, 'role', 'authenticated')::text, true);
    v_ef := public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp, gen_random_uuid(), v_plano->>'assinatura_previa');
    EXECUTE 'RESET ROLE';
    SELECT COALESCE(quantidade,0) INTO v_saldo_tmp FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku_ciclo AND local_id=v_tmp;
    SELECT COALESCE(quantidade,0) INTO v_saldo_def FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku_ciclo AND local_id=v_def;
    INSERT INTO public.est_requisicoes (empresa_id, numero, requisitante_pessoa_id, solicitante_usuario_id, status, origem)
    VALUES (v_emp, 'REQ-H08C', v_pessoa, v_auth, 'aprovada', 'manual') RETURNING id INTO v_req;
    INSERT INTO public.est_requisicao_itens (empresa_id, requisicao_id, sku_id, quantidade_pedida, quantidade_pendente, local_id)
    VALUES (v_emp, v_req, v_sku_ciclo, 6, 6, v_tmp) RETURNING id INTO v_tent;
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      v_res := public.est_atender_requisicao(v_emp, v_req, jsonb_build_array(jsonb_build_object('item_id', v_tent, 'acao', 'atender', 'local_id', v_tmp, 'movimentos', jsonb_build_array(jsonb_build_object('quantidade', 6)))));
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    v_res := public.est_registrar_movimento_atomico(
      p_empresa_id => v_emp, p_tipo => 'transferencia', p_sku_id => v_sku_ciclo, p_local_id => v_tmp,
      p_quantidade => 6, p_local_destino_id => v_def, p_documento => 'TR-H08C-CICLO', p_pessoa_id => NULL,
      p_origem => NULL, p_lote_entrada_id => NULL, p_lote_retirada_id => NULL, p_lote_ajuste_id => NULL,
      p_lote_remessa_id => NULL, p_remessa_item_id => NULL, p_requisicao_id => NULL, p_ajuste_sinal => NULL,
      p_motivo_codigo => NULL, p_motivo => 'H08C ciclo', p_usuario_id => v_auth,
      p_permitir_saldo_negativo => false, p_sku_poder_id => NULL, p_quantidade_poder => NULL,
      p_lote_produto_id => NULL, p_serie_id => NULL, p_numero_serie => NULL);
    UPDATE public.est_requisicao_itens SET local_id = v_def WHERE id = v_tent;
    EXECUTE 'SET LOCAL ROLE authenticated';
    v_prev := public.est_atender_requisicao(v_emp, v_req, jsonb_build_array(jsonb_build_object('item_id', v_tent, 'acao', 'atender', 'local_id', v_def, 'movimentos', jsonb_build_array(jsonb_build_object('quantidade', 6)))));
    EXECUTE 'RESET ROLE';
    v_report := v_report || jsonb_build_array(jsonb_build_object('c','ciclo','ok',
      v_saldo_tmp=10 AND COALESCE(v_saldo_def,0)=0 AND v_msg LIKE '%LOCAL_TEMPORARIO%' AND v_prev->>'sucesso'='true',
      'depois_recebimento', jsonb_build_object('tmp', v_saldo_tmp, 'def', v_saldo_def, 'recebido', (SELECT ri.quantidade FROM public.com_recebimento_itens ri JOIN public.com_recebimentos r ON r.id=ri.recebimento_id WHERE r.pedido_id=v_ped)),
      'bloqueio_tmp', COALESCE(v_msg, v_res::text),
      'depois_ciclo', (SELECT jsonb_build_object('tmp', COALESCE(sum(quantidade) FILTER (WHERE local_id=v_tmp),0), 'def', COALESCE(sum(quantidade) FILTER (WHERE local_id=v_def),0), 'fisico', COALESCE(sum(quantidade),0)) FROM public.est_saldos WHERE empresa_id=v_emp AND sku_id=v_sku_ciclo),
      'cardex', (SELECT jsonb_agg(jsonb_build_object('tipo', tipo, 'qtd', quantidade, 'local', local_id, 'doc', documento) ORDER BY created_at) FROM public.est_movimentos WHERE empresa_id=v_emp AND sku_id=v_sku_ciclo),
      'requisicao', (SELECT jsonb_build_object('status', r.status, 'atendida', i.quantidade_atendida, 'pendente', i.quantidade_pendente) FROM public.est_requisicoes r JOIN public.est_requisicao_itens i ON i.requisicao_id=r.id WHERE r.id=v_req),
      'empresa_alheia', (SELECT count(*) FROM public.est_movimentos WHERE sku_id=v_sku_ciclo AND empresa_id IS DISTINCT FROM v_emp)));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c','ciclo','ok',false,'erro',SQLERRM)); END;

  BEGIN
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_auth_b, 'role', 'authenticated')::text, true);
    SELECT c.id, f.id INTO v_caixa, v_tent FROM public.com_caixas c JOIN public.com_caixa_fechamentos f ON f.caixa_id=c.id WHERE c.codigo='CX-H08C-6' AND c.empresa_id=v_emp;
    v_msg := NULL;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM public.com_efetivar_fechamento_caixa(v_caixa, v_tent, 'temporario', v_tmp, gen_random_uuid(), 'x');
    EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
    EXECUTE 'RESET ROLE';
    INSERT INTO public.cad_skus (empresa_id, codigo, nome, unidade_estoque) VALUES (v_emp_b, 'SKU-B', 'SKU B', 'UN') RETURNING id INTO v_sku2;
    INSERT INTO public.crm_leads (empresa_id, nome) VALUES (v_emp_b, 'Forn B') RETURNING id INTO v_pessoa;
    INSERT INTO public.com_pedidos (empresa_id, numero, fornecedor_id, tipo, status, origem) VALUES (v_emp_b, 'PC-B', v_pessoa, 'consumo', 'aprovado', 'direto') RETURNING id INTO v_ped;
    INSERT INTO public.com_caixas (empresa_id, pedido_id, numero, codigo) VALUES (v_emp_b, v_ped, 1, 'CX-B') RETURNING id INTO v_caixa;
    v_assinatura := NULL;
    BEGIN
      PERFORM public.com_caixa_plano_fechamento(v_emp_b, v_caixa, NULL, 'padrao', NULL);
    EXCEPTION WHEN OTHERS THEN v_assinatura := SQLERRM; END;
    v_report := v_report || jsonb_build_array(jsonb_build_object('c','seguranca','ok',
      v_msg IS NOT NULL AND v_assinatura LIKE '%Atlas%',
      'outra_empresa', v_msg, 'convencional', v_assinatura));
  EXCEPTION WHEN OTHERS THEN v_report := v_report || jsonb_build_array(jsonb_build_object('c','seguranca','ok',false,'erro',SQLERRM)); END;

  RAISE EXCEPTION 'H08C_FIM %', v_report::text;
END
$h08c$;
