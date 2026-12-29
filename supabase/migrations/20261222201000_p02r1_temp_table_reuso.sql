-- P02-R1: permite gerar mais de um pedido na mesma transação/sessão
-- sem colidir a tabela temporária de itens.

DROP TABLE IF EXISTS tmp_p02r1_itens;

-- Recria apenas o trecho operacional via REPLACE da função já publicada em DEV.
-- O corpo completo permanece o de 20261222200000, com DROP TABLE IF EXISTS
-- antes de CREATE TEMP TABLE.

CREATE OR REPLACE FUNCTION public.com_rpc_gerar_pedido_reposicao(
  p_empresa_id uuid,
  p_chave uuid,
  p_fornecedor_id uuid,
  p_comprador_pessoa_id uuid,
  p_tipo text,
  p_previsao_chegada date,
  p_itens jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_empresa_sessao uuid;
  v_role text;
  v_ativo boolean;
  v_usuario_id uuid;
  v_existente uuid;
  v_pedido_id uuid;
  v_numero text;
  v_status text;
  v_valor numeric(14,4);
  v_hoje date := (pg_catalog.now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_prefixo text;
  v_seq int;
  v_tentativa int := 0;
  v_item jsonb;
  v_sku_id uuid;
  v_qtd numeric;
  v_preco numeric;
  v_unidade text;
  v_sku record;
  v_fator numeric;
  v_um_compra text;
  v_um_estoque text;
  v_cfg record;
  v_niveis int;
  v_funil_ok boolean := true;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;
  IF p_empresa_id IS NULL OR p_chave IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: empresa e chave de confirmação são obrigatórias.';
  END IF;

  SELECT u.id, u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO v_usuario_id, v_empresa_sessao, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid();

  IF NOT FOUND OR v_ativo IS NOT TRUE OR v_empresa_sessao IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;
  IF v_role IS DISTINCT FROM 'superadmin' AND v_empresa_sessao IS DISTINCT FROM p_empresa_id THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: usuário fora do tenant.';
  END IF;
  IF NOT public.check_permission('compras_pedidos', 'create') THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sem permissão para criar pedido de compra.';
  END IF;

  IF v_role IS DISTINCT FROM 'superadmin' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.empresa_addons ea
      JOIN public.addon_registry ar ON ar.codigo = ea.addon_codigo AND ar.ativo
      WHERE ea.empresa_id = p_empresa_id
        AND ea.addon_codigo = 'compras'
        AND ea.enabled
        AND ea.commercial_status IN ('active', 'trial', 'courtesy')
        AND (ea.starts_at IS NULL OR ea.starts_at <= pg_catalog.now())
        AND (ea.ends_at IS NULL OR ea.ends_at >= pg_catalog.now())
    ) THEN
      RAISE EXCEPTION 'ACESSO_NEGADO: addon Compras não está ativo nesta empresa.';
    END IF;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_empresa_id::text || ':reposicao:' || p_chave::text, 0)
  );

  SELECT i.pedido_id
    INTO v_existente
  FROM public.com_pedido_reposicao_idempotencia i
  WHERE i.empresa_id = p_empresa_id
    AND i.chave = p_chave;

  IF v_existente IS NOT NULL THEN
    SELECT p.id, p.numero, p.status
      INTO v_pedido_id, v_numero, v_status
    FROM public.com_pedidos p
    WHERE p.id = v_existente
      AND p.empresa_id = p_empresa_id;
    RETURN jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'id', v_pedido_id,
      'numero', v_numero,
      'status', v_status
    );
  END IF;

  IF p_fornecedor_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: confirme o fornecedor.';
  END IF;
  IF p_comprador_pessoa_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: selecione o comprador responsável.';
  END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('produtivo', 'consumo') THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: tipo de compra de material inválido.';
  END IF;
  IF p_previsao_chegada IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: informe a previsão de chegada.';
  END IF;
  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'PARAMETRO_OBRIGATORIO: inclua ao menos um item.';
  END IF;
  IF jsonb_array_length(p_itens) > 50 THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: o pedido aceita no máximo 50 itens.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_leads f
    WHERE f.id = p_fornecedor_id
      AND f.empresa_id = p_empresa_id
      AND COALESCE(f.ativo, true)
      AND f.papeis @> ARRAY['fornecedor']::text[]
  ) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: fornecedor não encontrado nesta empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_leads c
    WHERE c.id = p_comprador_pessoa_id
      AND c.empresa_id = p_empresa_id
      AND COALESCE(c.ativo, true)
      AND c.papeis @> ARRAY['funcionario']::text[]
  ) THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: comprador não encontrado em Pessoas (papel Funcionário).';
  END IF;

  DROP TABLE IF EXISTS tmp_p02r1_itens;
  CREATE TEMP TABLE tmp_p02r1_itens (
    sku_id uuid PRIMARY KEY,
    descricao text NOT NULL,
    quantidade numeric(14,4) NOT NULL,
    unidade text NOT NULL,
    preco_unitario numeric(14,4) NOT NULL
  ) ON COMMIT DROP;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_itens)
  LOOP
    v_sku_id := NULLIF(v_item->>'sku_id', '')::uuid;
    v_qtd := NULLIF(v_item->>'quantidade', '')::numeric;
    v_preco := NULLIF(v_item->>'preco_unitario', '')::numeric;
    IF v_sku_id IS NULL THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: item sem SKU.';
    END IF;
    IF v_qtd IS NULL OR v_qtd <= 0 THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: quantidade deve ser maior que zero.';
    END IF;
    IF v_preco IS NULL OR v_preco < 0 THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe o preço unitário de cada item.';
    END IF;
    IF round(v_qtd, 4) <> v_qtd OR round(v_preco, 4) <> v_preco THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: quantidade e preço aceitam no máximo 4 casas decimais.';
    END IF;

    SELECT
      sk.id,
      sk.codigo,
      sk.nome,
      sk.unidade_estoque,
      sk.unidade_compra,
      sk.ativo,
      sk.controla_estoque
      INTO v_sku
    FROM public.cad_skus sk
    WHERE sk.id = v_sku_id
      AND sk.empresa_id = p_empresa_id;

    IF NOT FOUND OR v_sku.ativo IS NOT TRUE OR v_sku.controla_estoque IS NOT TRUE THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: SKU inválido ou inativo nesta empresa.';
    END IF;

    v_um_estoque := upper(btrim(COALESCE(v_sku.unidade_estoque, '')));
    v_um_compra := upper(btrim(COALESCE(NULLIF(btrim(v_sku.unidade_compra), ''), v_sku.unidade_estoque, '')));
    v_unidade := upper(btrim(COALESCE(NULLIF(v_item->>'unidade', ''), v_um_compra)));
    IF v_unidade IS DISTINCT FROM v_um_compra THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: unidade de compra divergente do cadastro do SKU %.', v_sku.codigo;
    END IF;
    IF v_um_compra = '' OR v_um_estoque = '' THEN
      RAISE EXCEPTION 'PARAMETRO_INVALIDO: SKU % sem unidade cadastrada.', v_sku.codigo;
    END IF;

    IF v_um_compra = v_um_estoque THEN
      v_fator := 1;
    ELSE
      SELECT c.fator_conversao
        INTO v_fator
      FROM public.cad_sku_unidade_conversao c
      WHERE c.empresa_id = p_empresa_id
        AND c.sku_id = v_sku_id
        AND upper(btrim(c.unidade_origem)) = v_um_compra
        AND upper(btrim(c.unidade_destino)) = v_um_estoque
      LIMIT 1;
      IF v_fator IS NULL THEN
        SELECT c.fator_conversao
          INTO v_fator
        FROM public.cad_sku_unidade_conversao c
        WHERE c.empresa_id = p_empresa_id
          AND c.sku_id IS NULL
          AND upper(btrim(c.unidade_origem)) = v_um_compra
          AND upper(btrim(c.unidade_destino)) = v_um_estoque
        LIMIT 1;
      END IF;
      IF v_fator IS NULL OR v_fator <= 0 THEN
        RAISE EXCEPTION 'PARAMETRO_INVALIDO: conversão de unidade ausente para o SKU %.', v_sku.codigo;
      END IF;
    END IF;

    INSERT INTO tmp_p02r1_itens (sku_id, descricao, quantidade, unidade, preco_unitario)
    VALUES (
      v_sku_id,
      v_sku.codigo || ' — ' || v_sku.nome,
      round(v_qtd, 4),
      v_um_compra,
      round(v_preco, 4)
    );
  END LOOP;

  SELECT COALESCE(SUM(quantidade * preco_unitario), 0)::numeric(14,4)
    INTO v_valor
  FROM tmp_p02r1_itens;

  SELECT
    cfg.aprovacao_ativa,
    cfg.nivel1_teto,
    cfg.nivel2_grupo_id,
    cfg.nivel2_a_partir
    INTO v_cfg
  FROM public.com_config cfg
  WHERE cfg.empresa_id = p_empresa_id;

  v_niveis := public.com_niveis_aprovacao_pedido(
    COALESCE(v_cfg.aprovacao_ativa, false),
    v_cfg.nivel1_teto,
    v_cfg.nivel2_grupo_id,
    v_cfg.nivel2_a_partir,
    v_valor
  );
  v_status := CASE WHEN v_niveis = 0 THEN 'aprovado' ELSE 'aguardando_aprovacao' END;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_empresa_id::text || ':com_pedidos_numero', 0)
  );

  v_prefixo := 'PC-' || to_char(v_hoje, 'YYYYMMDD') || '-';

  LOOP
    v_tentativa := v_tentativa + 1;
    SELECT COALESCE(COUNT(*), 0) + 1
      INTO v_seq
    FROM public.com_pedidos p
    WHERE p.empresa_id = p_empresa_id
      AND p.numero ILIKE v_prefixo || '%';
    v_numero := v_prefixo || lpad(v_seq::text, 4, '0');

    BEGIN
      INSERT INTO public.com_pedidos (
        empresa_id,
        numero,
        fornecedor_id,
        comprador_pessoa_id,
        previsao_chegada,
        tipo,
        status,
        valor_total,
        origem,
        criador_usuario_id
      ) VALUES (
        p_empresa_id,
        v_numero,
        p_fornecedor_id,
        p_comprador_pessoa_id,
        p_previsao_chegada,
        p_tipo,
        v_status,
        v_valor,
        'direto',
        v_usuario_id
      )
      RETURNING id INTO v_pedido_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        IF v_tentativa >= 8 THEN
          RAISE EXCEPTION 'FALHA_NUMERACAO: não foi possível reservar o número do pedido.';
        END IF;
    END;
  END LOOP;

  INSERT INTO public.com_pedido_itens (
    empresa_id, pedido_id, sku_id, descricao, quantidade, unidade, preco_unitario
  )
  SELECT
    p_empresa_id,
    v_pedido_id,
    t.sku_id,
    t.descricao,
    t.quantidade,
    t.unidade,
    t.preco_unitario
  FROM tmp_p02r1_itens t;

  INSERT INTO public.com_pedido_reposicao_idempotencia (empresa_id, chave, pedido_id, usuario_id)
  VALUES (p_empresa_id, p_chave, v_pedido_id, v_usuario_id);

  BEGIN
    PERFORM public.com_espelhar_funil_pedido(v_pedido_id);
  EXCEPTION
    WHEN OTHERS THEN
      v_funil_ok := false;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'id', v_pedido_id,
    'numero', v_numero,
    'status', v_status,
    'valor_total', v_valor,
    'funil_ok', v_funil_ok
  );
END;
$$;

REVOKE ALL ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) FROM service_role;
GRANT EXECUTE ON FUNCTION public.com_rpc_gerar_pedido_reposicao(uuid, uuid, uuid, uuid, text, date, jsonb) TO authenticated;
