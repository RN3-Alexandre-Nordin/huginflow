-- Pacote 4.2. Conferência Atlas por caixa. Não cria recebimento, lote, movimento nem card.
-- Registros existentes permanecem com caixa_id e requisicao_id nulos.

ALTER TABLE public.com_importado_leituras
  ADD COLUMN IF NOT EXISTS caixa_id uuid NULL REFERENCES public.com_caixas (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS requisicao_id uuid NULL;

COMMENT ON COLUMN public.com_importado_leituras.caixa_id IS
  'Caixa conferida. Nulo na leitura convencional. Pendente enquanto não houver recebimento nem movimento.';
COMMENT ON COLUMN public.com_importado_leituras.requisicao_id IS
  'Identificador da confirmação. A mesma requisição não grava outra leitura.';

CREATE INDEX IF NOT EXISTS idx_com_importado_leituras_caixa
  ON public.com_importado_leituras (empresa_id, caixa_id, created_at)
  WHERE caixa_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS com_importado_leituras_requisicao_uq
  ON public.com_importado_leituras (empresa_id, requisicao_id)
  WHERE requisicao_id IS NOT NULL;

ALTER TABLE public.com_importado_leituras
  DROP CONSTRAINT IF EXISTS com_importado_leituras_destino_check;

ALTER TABLE public.com_importado_leituras
  ADD CONSTRAINT com_importado_leituras_destino_check CHECK (
    (
      (local_id IS NOT NULL AND local_temporario IS NULL)
      OR (local_id IS NULL AND local_temporario IS NOT NULL)
    )
    OR (
      caixa_id IS NOT NULL
      AND recebimento_id IS NULL
      AND movimento_id IS NULL
      AND lote_entrada_id IS NULL
      AND alocado_em IS NULL
      AND local_id IS NULL
      AND local_temporario IS NULL
    )
  );

CREATE OR REPLACE FUNCTION public.com_confirmar_leitura_caixa_importada(
  p_pedido_id uuid,
  p_caixa_id uuid,
  p_pedido_item_id uuid,
  p_codigo_lido text,
  p_quantidade numeric,
  p_requisicao_id uuid,
  p_aprender boolean,
  p_codigos_ocr text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_usuario uuid;
  v_status text;
  v_forn uuid;
  v_caixa_status text;
  v_caixa_pedido uuid;
  v_caixa_empresa uuid;
  v_sku uuid;
  v_item_pedido uuid;
  v_item_empresa uuid;
  v_norm text;
  v_lido text;
  v_skus uuid[];
  v_leitura public.com_importado_leituras%ROWTYPE;
  v_sku_codigo text;
  v_descricao text;
  v_aprendeu jsonb;
  v_codigo text;
  v_hits integer;
  v_outros integer;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_requisicao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da requisição.';
  END IF;
  IF p_quantidade IS NULL OR p_quantidade <= 0 THEN
    RAISE EXCEPTION 'Informe a quantidade.';
  END IF;
  IF p_quantidade IS DISTINCT FROM pg_catalog.round(p_quantidade, 4) THEN
    RAISE EXCEPTION 'A quantidade excede a precisão permitida.';
  END IF;

  v_lido := pg_catalog.btrim(COALESCE(p_codigo_lido, ''));
  v_norm := public.hugin_normalizar_codigo_etiqueta(v_lido);
  IF v_norm IS NULL OR v_norm = '' THEN
    RAISE EXCEPTION 'Não foi possível ler o número da etiqueta.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-leitura:' || p_requisicao_id::text)
  );

  SELECT *
    INTO v_leitura
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.requisicao_id = p_requisicao_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_leitura.pedido_id IS DISTINCT FROM p_pedido_id
       OR v_leitura.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_leitura.pedido_item_id IS DISTINCT FROM p_pedido_item_id
       OR v_leitura.codigo_lido IS DISTINCT FROM v_lido
       OR v_leitura.quantidade IS DISTINCT FROM p_quantidade THEN
      RAISE EXCEPTION 'Esta requisição já foi usada com dados diferentes.';
    END IF;
    SELECT s.codigo, COALESCE(NULLIF(pg_catalog.btrim(i.descricao), ''), s.nome)
      INTO v_sku_codigo, v_descricao
    FROM public.com_pedido_itens i
    JOIN public.cad_skus s
      ON s.id = i.sku_id
     AND s.empresa_id = i.empresa_id
    WHERE i.id = v_leitura.pedido_item_id
      AND i.empresa_id = v_empresa;
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'leitura_id', v_leitura.id,
      'codigo_lido', v_leitura.codigo_lido,
      'codigo_sku', v_sku_codigo,
      'descricao', v_descricao,
      'quantidade', v_leitura.quantidade,
      'created_at', v_leitura.created_at
    );
  END IF;

  SELECT p.status, p.fornecedor_id
    INTO v_status, v_forn
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Este pedido não está para conferência.';
  END IF;
  IF v_forn IS NULL THEN
    RAISE EXCEPTION 'O pedido não tem fornecedor.';
  END IF;

  SELECT c.status, c.pedido_id, c.empresa_id
    INTO v_caixa_status, v_caixa_pedido, v_caixa_empresa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_caixa_empresa IS DISTINCT FROM v_empresa
     OR v_caixa_pedido IS DISTINCT FROM p_pedido_id THEN
    RAISE EXCEPTION 'A caixa não pertence a este pedido nesta empresa.';
  END IF;
  IF v_caixa_status IS DISTINCT FROM 'aberta' THEN
    RAISE EXCEPTION 'Esta caixa não está aberta para conferência.';
  END IF;

  SELECT i.sku_id, i.pedido_id, i.empresa_id, i.descricao, s.codigo
    INTO v_sku, v_item_pedido, v_item_empresa, v_descricao, v_sku_codigo
  FROM public.com_pedido_itens i
  JOIN public.cad_skus s
    ON s.id = i.sku_id
   AND s.empresa_id = i.empresa_id
   AND COALESCE(s.ativo, true)
  WHERE i.id = p_pedido_item_id;

  IF NOT FOUND
     OR v_item_empresa IS DISTINCT FROM v_empresa
     OR v_item_pedido IS DISTINCT FROM p_pedido_id
     OR v_sku IS NULL THEN
    RAISE EXCEPTION 'O item não pertence a este pedido nesta empresa.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_caixa_itens ci
    WHERE ci.caixa_id = p_caixa_id
      AND ci.empresa_id = v_empresa
      AND ci.pedido_item_id = p_pedido_item_id
  ) THEN
    RAISE EXCEPTION 'O SKU não pertence a esta caixa.';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT d.sku_id), ARRAY[]::uuid[])
    INTO v_skus
  FROM public.cad_sku_depara d
  JOIN public.cad_skus s
    ON s.id = d.sku_id
   AND s.empresa_id = d.empresa_id
   AND COALESCE(s.ativo, true)
  WHERE d.empresa_id = v_empresa
    AND d.pessoa_id = v_forn
    AND COALESCE(d.ativo, true)
    AND public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro) = v_norm;

  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) > 1 THEN
    RAISE EXCEPTION 'O código corresponde a mais de um SKU deste fornecedor.';
  END IF;
  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1 AND v_skus[1] IS DISTINCT FROM v_sku THEN
    RAISE EXCEPTION 'Este código já está associado a outro SKU deste fornecedor.';
  END IF;

  IF COALESCE(p_aprender, false) IS NOT TRUE THEN
    IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) <> 1 OR v_skus[1] IS DISTINCT FROM v_sku THEN
      RAISE EXCEPTION 'O código não identifica o SKU desta caixa.';
    END IF;
  ELSE
    v_hits := 0;
    v_outros := 0;
    FOR v_codigo IN
      SELECT public.hugin_normalizar_codigo_etiqueta(c.codigo) AS norm
      FROM pg_catalog.unnest(COALESCE(p_codigos_ocr, ARRAY[]::text[])) AS c(codigo)
    LOOP
      IF v_codigo IS NULL OR v_codigo = '' THEN
        CONTINUE;
      END IF;
      IF (
        SELECT pg_catalog.count(DISTINCT f.sku_id)
        FROM public.com_importado_skus_do_codigo(v_empresa, v_forn, v_codigo) f
      ) > 1 THEN
        RAISE EXCEPTION 'A identificação do código é ambígua.';
      END IF;
      IF EXISTS (
        SELECT 1
        FROM public.com_importado_skus_do_codigo(v_empresa, v_forn, v_codigo) f
        WHERE f.sku_id = v_sku
      ) THEN
        v_hits := v_hits + 1;
      ELSIF EXISTS (
        SELECT 1
        FROM public.com_importado_skus_do_codigo(v_empresa, v_forn, v_codigo) f
        WHERE f.sku_id IS DISTINCT FROM v_sku
      ) THEN
        v_outros := v_outros + 1;
      END IF;
    END LOOP;
    IF v_outros > 0 THEN
      RAISE EXCEPTION 'A identificação do código é ambígua.';
    END IF;
    IF v_hits = 0 THEN
      RAISE EXCEPTION 'SKU não localizado.';
    END IF;
  END IF;

  INSERT INTO public.com_importado_leituras (
    empresa_id, pedido_id, pedido_item_id, caixa_id, requisicao_id,
    codigo_lido, codigo_normalizado, quantidade,
    local_id, local_temporario, recebimento_id, movimento_id, lote_entrada_id,
    alocado_em, usuario_id, origem
  ) VALUES (
    v_empresa, p_pedido_id, p_pedido_item_id, p_caixa_id, p_requisicao_id,
    v_lido, v_norm, p_quantidade,
    NULL, NULL, NULL, NULL, NULL,
    NULL, v_usuario, CASE WHEN COALESCE(p_aprender, false) THEN 'ocr' ELSE 'alternativo' END
  ) RETURNING * INTO v_leitura;

  IF COALESCE(p_aprender, false) THEN
    v_aprendeu := public.com_aprender_codigo_importado(p_pedido_id, p_pedido_item_id, v_lido);
    IF COALESCE(v_aprendeu->>'ok', '') IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Não foi possível aprender o código lido.';
    END IF;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'leitura_id', v_leitura.id,
    'codigo_lido', v_leitura.codigo_lido,
    'codigo_sku', v_sku_codigo,
    'descricao', v_descricao,
    'quantidade', v_leitura.quantidade,
    'created_at', v_leitura.created_at,
    'depara', COALESCE(v_aprendeu->>'status', '')
  );
EXCEPTION
  WHEN unique_violation THEN
    SELECT *
      INTO v_leitura
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.requisicao_id = p_requisicao_id;
    IF NOT FOUND THEN
      RAISE;
    END IF;
    IF v_leitura.pedido_id IS DISTINCT FROM p_pedido_id
       OR v_leitura.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_leitura.pedido_item_id IS DISTINCT FROM p_pedido_item_id
       OR v_leitura.codigo_lido IS DISTINCT FROM v_lido
       OR v_leitura.quantidade IS DISTINCT FROM p_quantidade THEN
      RAISE EXCEPTION 'Esta requisição já foi usada com dados diferentes.';
    END IF;
    SELECT s.codigo, COALESCE(NULLIF(pg_catalog.btrim(i.descricao), ''), s.nome)
      INTO v_sku_codigo, v_descricao
    FROM public.com_pedido_itens i
    JOIN public.cad_skus s
      ON s.id = i.sku_id
     AND s.empresa_id = i.empresa_id
    WHERE i.id = v_leitura.pedido_item_id
      AND i.empresa_id = v_empresa;
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'leitura_id', v_leitura.id,
      'codigo_lido', v_leitura.codigo_lido,
      'codigo_sku', v_sku_codigo,
      'descricao', v_descricao,
      'quantidade', v_leitura.quantidade,
      'created_at', v_leitura.created_at
    );
END;
$$;

COMMENT ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[]) IS
  'Grava a conferência da caixa e, quando pedido, o de-para do código lido. Não cria recebimento, lote, movimento nem card.';

REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[]) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[]) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[]) TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[]) FROM service_role';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.com_fechar_recebimento_importado(p_pedido_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_usuario uuid;
  v_pedido public.com_pedidos%ROWTYPE;
  v_leitura public.com_importado_leituras%ROWTYPE;
  v_item record;
  v_sku record;
  v_lote uuid;
  v_local_id uuid;
  v_item_entrada uuid;
  v_numero text;
  v_linha integer;
  v_res jsonb;
  v_movimento uuid;
  v_entradas text[] := ARRAY[]::text[];
  v_avisos text[] := ARRAY[]::text[];
  v_temporarios integer := 0;
  v_moveu integer := 0;
  v_algum boolean := false;
  v_fechou boolean := true;
  v_qtd numeric;
  v_doc text;
  v_um_origem text;
  v_um_destino text;
  v_fator numeric;
  v_qtd_estoque numeric;
  v_nfat integer;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  SELECT *
    INTO v_pedido
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_pedido.status NOT IN ('aprovado', 'recebido_parcial', 'recebido') THEN
    RAISE EXCEPTION 'Este pedido não está para conferência.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.pedido_id = v_pedido.id
      AND l.caixa_id IS NOT NULL
      AND l.recebimento_id IS NULL
      AND l.movimento_id IS NULL
  ) THEN
    RAISE EXCEPTION 'O pedido possui conferências por caixa pendentes. O fechamento convencional não pode continuar.';
  END IF;

  PERFORM 1
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.pedido_id = v_pedido.id
    AND l.alocado_em IS NULL
  ORDER BY l.id
  FOR UPDATE;

  -- Movimento já gravado só conta se a linha do estoque bater com leitura, pedido, SKU e empresa.
  FOR v_leitura IN
    SELECT l.*
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.pedido_id = v_pedido.id
      AND l.movimento_id IS NOT NULL
      AND l.alocado_em IS NULL
    ORDER BY l.id
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.est_movimentos m
      JOIN public.com_pedido_itens i
        ON i.id = v_leitura.pedido_item_id
       AND i.pedido_id = v_pedido.id
       AND i.empresa_id = v_empresa
      WHERE m.id = v_leitura.movimento_id
        AND m.empresa_id = v_empresa
        AND m.sku_id = i.sku_id
        AND m.tipo = 'entrada'
        AND m.lote_entrada_id IS NOT NULL
        AND m.lote_entrada_id IS NOT DISTINCT FROM v_leitura.lote_entrada_id
    ) THEN
      RAISE EXCEPTION 'Leitura com movimento incompatível com o pedido. O fechamento foi cancelado.';
    END IF;

    UPDATE public.com_importado_leituras
    SET alocado_em = pg_catalog.now()
    WHERE id = v_leitura.id
      AND empresa_id = v_empresa
      AND movimento_id = v_leitura.movimento_id
      AND alocado_em IS NULL;
  END LOOP;

  FOR v_leitura IN
    SELECT l.*
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.pedido_id = v_pedido.id
      AND l.alocado_em IS NULL
      AND l.movimento_id IS NULL
    ORDER BY l.local_id NULLS LAST, l.created_at, l.id
  LOOP
    IF v_leitura.local_temporario IS NOT NULL THEN
      v_temporarios := v_temporarios + 1;
      CONTINUE;
    END IF;
    IF v_leitura.local_id IS NULL THEN
      RAISE EXCEPTION 'Leitura sem local de estoque nem local temporário.';
    END IF;

    SELECT i.id, i.pedido_id, i.empresa_id, i.sku_id, i.unidade, i.quantidade
      INTO v_item
    FROM public.com_pedido_itens i
    WHERE i.id = v_leitura.pedido_item_id
      AND i.pedido_id = v_pedido.id
      AND i.empresa_id = v_empresa;
    IF NOT FOUND OR v_item.sku_id IS NULL THEN
      RAISE EXCEPTION 'Há item conferido sem SKU de estoque. O fechamento foi cancelado.';
    END IF;

    SELECT s.id, s.empresa_id, COALESCE(s.ativo, true) AS ativo,
           COALESCE(s.controla_lote, false) AS controla_lote,
           COALESCE(s.controla_serie, false) AS controla_serie
      INTO v_sku
    FROM public.cad_skus s
    WHERE s.id = v_item.sku_id
      AND s.empresa_id = v_empresa;
    IF NOT FOUND OR v_sku.ativo IS NOT TRUE THEN
      RAISE EXCEPTION 'SKU inválido para esta empresa. O fechamento foi cancelado.';
    END IF;
    IF v_sku.controla_lote OR v_sku.controla_serie THEN
      RAISE EXCEPTION 'SKU exige lote ou série, que esta conferência não informa. O fechamento foi cancelado.';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.cad_locais_estoque loc
      WHERE loc.id = v_leitura.local_id
        AND loc.empresa_id = v_empresa
    ) THEN
      RAISE EXCEPTION 'Local de estoque inválido para esta empresa.';
    END IF;
  END LOOP;

  IF v_pedido.fornecedor_id IS NULL AND EXISTS (
    SELECT 1
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.pedido_id = v_pedido.id
      AND l.alocado_em IS NULL
      AND l.movimento_id IS NULL
      AND l.local_id IS NOT NULL
      AND l.local_temporario IS NULL
  ) THEN
    RAISE EXCEPTION 'O pedido não tem fornecedor para a entrada de estoque.';
  END IF;

  v_doc := COALESCE(NULLIF(pg_catalog.btrim(v_pedido.codigo_fornecedor), ''), v_pedido.numero);

  FOR v_local_id IN
    SELECT DISTINCT l.local_id
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.pedido_id = v_pedido.id
      AND l.alocado_em IS NULL
      AND l.movimento_id IS NULL
      AND l.local_id IS NOT NULL
      AND l.local_temporario IS NULL
    ORDER BY 1
  LOOP
  v_lote := NULL;
  v_numero := NULL;
  INSERT INTO public.est_entrada_lotes (
    empresa_id, origem, status, pessoa_id, local_id,
    documento, observacao, usuario_id, movimento_em
  ) VALUES (
    v_empresa, 'lote_tela', 'processando', v_pedido.fornecedor_id, v_local_id,
    v_doc, 'Recebimento de importados', v_usuario, pg_catalog.now()
  ) RETURNING id, numero INTO v_lote, v_numero;

    v_linha := 0;
    FOR v_leitura IN
      SELECT l.*
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = v_empresa
        AND l.pedido_id = v_pedido.id
        AND l.local_id = v_local_id
        AND l.local_temporario IS NULL
        AND l.alocado_em IS NULL
        AND l.movimento_id IS NULL
      ORDER BY l.created_at, l.id
    LOOP
      SELECT i.sku_id,
             COALESCE(NULLIF(pg_catalog.btrim(i.unidade), ''), '') AS unidade,
             s.codigo AS sku_codigo,
             COALESCE(NULLIF(pg_catalog.btrim(s.unidade_estoque), ''), '') AS unidade_estoque
        INTO v_item
      FROM public.com_pedido_itens i
      JOIN public.cad_skus s
        ON s.id = i.sku_id
       AND s.empresa_id = i.empresa_id
      WHERE i.id = v_leitura.pedido_item_id
        AND i.empresa_id = v_empresa
        AND i.pedido_id = v_pedido.id;

      IF NOT FOUND OR v_item.sku_id IS NULL THEN
        RAISE EXCEPTION 'Há item conferido sem SKU de estoque. O fechamento foi cancelado.';
      END IF;
      IF v_item.unidade = '' THEN
        RAISE EXCEPTION 'O item do pedido não tem unidade de compra. O fechamento foi cancelado.';
      END IF;
      IF v_item.unidade_estoque = '' THEN
        RAISE EXCEPTION 'O SKU % não tem unidade de estoque. O fechamento foi cancelado.', v_item.sku_codigo;
      END IF;

      v_um_origem := pg_catalog.upper(v_item.unidade);
      v_um_destino := pg_catalog.upper(v_item.unidade_estoque);
      IF v_um_origem = v_um_destino THEN
        v_fator := 1;
      ELSE
        SELECT pg_catalog.count(*)::integer, min(c.fator_conversao)
          INTO v_nfat, v_fator
        FROM public.cad_sku_unidade_conversao c
        WHERE c.empresa_id = v_empresa
          AND c.sku_id = v_item.sku_id
          AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_um_origem
          AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_um_destino;
        IF v_nfat > 1 THEN
          RAISE EXCEPTION
            'Há fatores de conversão conflitantes para o SKU %: % → %. O fechamento foi cancelado.',
            v_item.sku_codigo, v_um_origem, v_um_destino;
        END IF;
        IF v_nfat = 0 THEN
          SELECT pg_catalog.count(*)::integer, min(c.fator_conversao)
            INTO v_nfat, v_fator
          FROM public.cad_sku_unidade_conversao c
          WHERE c.empresa_id = v_empresa
            AND c.sku_id IS NULL
            AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_um_origem
            AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_um_destino;
          IF v_nfat > 1 THEN
            RAISE EXCEPTION
              'Há fatores de conversão conflitantes para o SKU %: % → %. O fechamento foi cancelado.',
              v_item.sku_codigo, v_um_origem, v_um_destino;
          END IF;
        END IF;
        IF COALESCE(v_nfat, 0) = 0 OR v_fator IS NULL THEN
          RAISE EXCEPTION
            'Não existe fator de conversão cadastrado para o SKU %: % → %. Cadastre a conversão antes de finalizar o recebimento.',
            v_item.sku_codigo, v_um_origem, v_um_destino;
        END IF;
      END IF;
      IF v_fator IS NULL OR v_fator <= 0 THEN
        RAISE EXCEPTION
          'Fator de conversão inválido para o SKU %: % → %. O fechamento foi cancelado.',
          v_item.sku_codigo, v_um_origem, v_um_destino;
      END IF;

      v_qtd_estoque := v_leitura.quantidade * v_fator;
      IF v_qtd_estoque <= 0
         OR v_leitura.quantidade IS DISTINCT FROM pg_catalog.round(v_leitura.quantidade, 4)
         OR v_fator IS DISTINCT FROM pg_catalog.round(v_fator, 6)
         OR v_qtd_estoque IS DISTINCT FROM pg_catalog.round(v_qtd_estoque, 4) THEN
        RAISE EXCEPTION
          'A quantidade convertida do SKU % não cabe na precisão do estoque sem arredondar. O fechamento foi cancelado.',
          v_item.sku_codigo;
      END IF;

      v_linha := v_linha + 1;
      INSERT INTO public.est_entrada_itens (
        empresa_id, lote_id, linha, sku_id, unidade_origem, quantidade_origem,
        unidade_estoque, quantidade_estoque, fator_conversao, status
      ) VALUES (
        v_empresa, v_lote, v_linha, v_item.sku_id, v_item.unidade, v_leitura.quantidade,
        v_item.unidade_estoque, v_qtd_estoque, v_fator, 'ok'
      ) RETURNING id INTO v_item_entrada;

      v_res := public.est_registrar_movimento_atomico(
        p_empresa_id => v_empresa,
        p_tipo => 'entrada',
        p_sku_id => v_item.sku_id,
        p_local_id => v_local_id,
        p_quantidade => v_qtd_estoque,
        p_documento => COALESCE(v_doc, v_numero),
        p_pessoa_id => v_pedido.fornecedor_id,
        p_origem => 'lote_tela',
        p_lote_entrada_id => v_lote,
        p_motivo => 'Recebimento de importados',
        p_usuario_id => v_usuario,
        p_permitir_saldo_negativo => false,
        p_lote_produto_id => NULL,
        p_numero_serie => NULL
      );

      v_movimento := NULLIF(v_res->>'movimento_id', '')::uuid;
      IF COALESCE(v_res->>'success', '') IS DISTINCT FROM 'true'
         OR v_movimento IS NULL
         OR NULLIF(v_res->>'empresa_id', '')::uuid IS DISTINCT FROM v_empresa
         OR NULLIF(v_res->>'sku_id', '')::uuid IS DISTINCT FROM v_item.sku_id
         OR NULLIF(v_res->>'lote_produto_id', '') IS NOT NULL
         OR NULLIF(v_res->>'serie_id', '') IS NOT NULL
         OR NOT EXISTS (
           SELECT 1
           FROM public.est_movimentos m
           WHERE m.id = v_movimento
             AND m.empresa_id = v_empresa
             AND m.sku_id = v_item.sku_id
             AND m.tipo = 'entrada'
             AND m.lote_entrada_id = v_lote
             AND m.quantidade = v_qtd_estoque
         ) THEN
        RAISE EXCEPTION 'Movimento de estoque não confirmado. O fechamento foi cancelado.';
      END IF;

      UPDATE public.est_entrada_itens
      SET movimento_id = v_movimento,
          updated_at = pg_catalog.now()
      WHERE id = v_item_entrada
        AND empresa_id = v_empresa;

      UPDATE public.com_importado_leituras
      SET alocado_em = pg_catalog.now(),
          movimento_id = v_movimento,
          lote_entrada_id = v_lote
      WHERE id = v_leitura.id
        AND empresa_id = v_empresa
        AND alocado_em IS NULL
        AND movimento_id IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'A leitura mudou durante o fechamento. A operação foi cancelada.';
      END IF;

      v_moveu := v_moveu + 1;
    END LOOP;

    UPDATE public.est_entrada_lotes
    SET status = 'concluido',
        updated_at = pg_catalog.now()
    WHERE id = v_lote
      AND empresa_id = v_empresa;

    v_entradas := pg_catalog.array_append(v_entradas, v_numero);
  END LOOP;

  IF v_temporarios > 0 THEN
    v_avisos := pg_catalog.array_append(
      v_avisos,
      v_temporarios::text || ' leitura(s) ficaram no local temporário e não entraram no estoque.'
    );
  END IF;

  FOR v_item IN
    SELECT i.id, i.quantidade
    FROM public.com_pedido_itens i
    WHERE i.pedido_id = v_pedido.id
      AND i.empresa_id = v_empresa
  LOOP
    SELECT COALESCE(pg_catalog.sum(ri.quantidade), 0)
      INTO v_qtd
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = v_empresa
      AND ri.pedido_item_id = v_item.id;
    IF v_qtd > 0 THEN
      v_algum := true;
    END IF;
    IF v_item.quantidade - v_qtd > 0.0001 THEN
      v_fechou := false;
    END IF;
  END LOOP;

  IF NOT v_algum THEN
    RAISE EXCEPTION 'Confirme ao menos um item antes de fechar.';
  END IF;

  UPDATE public.com_pedidos
  SET status = CASE WHEN v_fechou THEN 'recebido' ELSE 'recebido_parcial' END
  WHERE id = v_pedido.id
    AND empresa_id = v_empresa;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'entradas', pg_catalog.to_jsonb(v_entradas),
    'avisos', pg_catalog.to_jsonb(v_avisos),
    'fechou', v_fechou,
    'idempotente', v_moveu = 0
  );
END;
$$;

