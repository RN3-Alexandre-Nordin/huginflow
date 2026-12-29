-- Escopo da reversão de recebimento: pedido, caixa, SKU e quantidade.
-- Alocação determinística das leituras equivalentes: id crescente.
-- A última fração de cada movimentação absorve o resíduo de estoque.
-- Origens com local, lote, série, unidade ou fator diferentes exigem seleção.
-- A quantidade já compensada é a soma em com_recebimento_reversao_itens.

ALTER TABLE public.com_recebimento_reversoes
  ADD COLUMN IF NOT EXISTS quantidade numeric,
  ADD COLUMN IF NOT EXISTS leitura_ids uuid[];

DROP INDEX IF EXISTS public.com_recebimento_reversao_movimento_uq;

CREATE INDEX IF NOT EXISTS com_recebimento_reversao_movimento_idx
  ON public.com_recebimento_reversao_itens (empresa_id, movimento_original_id)
  WHERE movimento_original_id IS NOT NULL;

COMMENT ON COLUMN public.com_recebimento_reversoes.quantidade IS
  'Quantidade comercial pedida na reversão individual. Nulo na reversão integral da caixa ou do pedido.';

CREATE OR REPLACE FUNCTION public.com_resolver_reversao_recebimento(
  p_empresa uuid,
  p_tipo text,
  p_pedido_id uuid,
  p_recebimento_item_id uuid,
  p_caixa_id uuid,
  p_quantidade numeric DEFAULT NULL,
  p_leitura_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_pedido public.com_pedidos%ROWTYPE;
  v_item record;
  v_leitura record;
  v_mov public.est_movimentos%ROWTYPE;
  v_entrada record;
  v_modalidade text;
  v_cand jsonb := '[]'::jsonb;
  v_linhas jsonb := '[]'::jsonb;
  v_origens jsonb := '[]'::jsonb;
  v_impedimentos text[] := ARRAY[]::text[];
  v_com numeric;
  v_est numeric;
  v_fator numeric;
  v_um text;
  v_local uuid;
  v_sku uuid;
  v_caixas jsonb := '[]'::jsonb;
  v_status text;
  v_algum boolean;
  v_integral boolean;
  v_qtd numeric;
  v_pedido_item record;
  v_soma_leituras numeric;
  v_liquida numeric;
  v_caixas_dist int;
  v_alvo numeric;
  v_resta numeric;
  v_take numeric;
  v_cap numeric;
  v_ja numeric;
  v_usado numeric;
  v_chaves int;
  v_ids uuid[];
  v_linha jsonb;
  v_saldo numeric;
  v_need numeric;
  v_assinatura text;
  v_recebida numeric;
  v_revertida numeric;
  v_unidade text;
BEGIN
  IF p_tipo NOT IN ('sku', 'caixa', 'pedido') THEN
    RAISE EXCEPTION 'Tipo de reversão de recebimento inválido.';
  END IF;
  IF p_tipo <> 'sku' AND p_quantidade IS NOT NULL THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A reversão de caixa ou de pedido é integral.');
  END IF;
  IF p_quantidade IS NOT NULL AND p_quantidade <= 0 THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A quantidade a reverter deve ser maior que zero.');
  END IF;

  SELECT * INTO v_pedido
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id AND p.empresa_id = p_empresa;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_pedido.status NOT IN ('aprovado', 'recebido_parcial', 'recebido') THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A situação do pedido não permite reversão de recebimento.');
  END IF;

  IF p_tipo = 'sku' AND p_recebimento_item_id IS NULL THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Informe o item de recebimento.');
  END IF;
  IF p_tipo = 'caixa' OR (p_tipo = 'sku' AND p_caixa_id IS NOT NULL) THEN
    IF p_caixa_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.com_caixas c
      WHERE c.id = p_caixa_id AND c.empresa_id = p_empresa AND c.pedido_id = v_pedido.id
    ) THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Caixa não encontrada neste pedido.');
    END IF;
  END IF;

  v_ids := (
    SELECT COALESCE(pg_catalog.array_agg(x ORDER BY x), ARRAY[]::uuid[])
    FROM unnest(COALESCE(p_leitura_ids, ARRAY[]::uuid[])) AS x
  );

  FOR v_item IN
    SELECT ri.id, ri.recebimento_id, ri.pedido_item_id,
           (ri.quantidade - ri.quantidade_revertida) AS liquida,
           ri.quantidade AS quantidade_original,
           ri.quantidade_revertida,
           i.sku_id, i.unidade, s.unidade_estoque
    FROM public.com_recebimento_itens ri
    JOIN public.com_recebimentos r
      ON r.id = ri.recebimento_id AND r.empresa_id = ri.empresa_id
    JOIN public.com_pedido_itens i
      ON i.id = ri.pedido_item_id AND i.empresa_id = ri.empresa_id AND i.pedido_id = r.pedido_id
    LEFT JOIN public.cad_skus s
      ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
    WHERE ri.empresa_id = p_empresa
      AND r.pedido_id = v_pedido.id
      AND (ri.quantidade - ri.quantidade_revertida) > 0
      AND (
        p_tipo = 'pedido'
        OR (p_tipo = 'sku' AND ri.id = p_recebimento_item_id)
        OR (
          p_tipo = 'caixa' AND EXISTS (
            SELECT 1 FROM public.com_importado_leituras l
            WHERE l.empresa_id = ri.empresa_id
              AND l.recebimento_id = ri.recebimento_id
              AND l.pedido_item_id = ri.pedido_item_id
              AND l.caixa_id = p_caixa_id
              AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida > 0
          )
        )
      )
    ORDER BY ri.id
  LOOP
    SELECT COALESCE(SUM(COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida), 0)
      INTO v_soma_leituras
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = p_empresa
      AND l.recebimento_id = v_item.recebimento_id
      AND l.pedido_item_id = v_item.pedido_item_id
      AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida > 0
      AND (
        p_tipo = 'pedido'
        OR (p_tipo = 'caixa' AND l.caixa_id = p_caixa_id)
        OR (
          p_tipo = 'sku' AND (
            (p_caixa_id IS NOT NULL AND l.caixa_id = p_caixa_id)
            OR p_caixa_id IS NULL
          )
        )
      );

    IF p_tipo = 'sku' AND p_caixa_id IS NULL THEN
      SELECT COUNT(DISTINCT COALESCE(l.caixa_id, '00000000-0000-0000-0000-000000000000'::uuid))
        INTO v_caixas_dist
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.recebimento_id = v_item.recebimento_id
        AND l.pedido_item_id = v_item.pedido_item_id
        AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida > 0;
      IF v_caixas_dist > 1 THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Informe a caixa da reversão de recebimento.');
        CONTINUE;
      END IF;
    END IF;

    IF v_soma_leituras = 0 THEN
      IF p_tipo = 'sku' AND p_caixa_id IS NOT NULL THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'O SKU não tem quantidade recebida nesta caixa.');
        CONTINUE;
      END IF;
      v_cand := v_cand || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'recebimento_item_id', v_item.id,
        'recebimento_id', v_item.recebimento_id,
        'pedido_item_id', v_item.pedido_item_id,
        'sku_id', v_item.sku_id,
        'leitura_id', NULL,
        'caixa_id', NULL,
        'disponivel', v_item.liquida,
        'fator', NULL,
        'unidade_estoque', NULL,
        'unidade_comercial', v_item.unidade,
        'local_id', NULL,
        'movimento_original_id', NULL,
        'lote_produto_id', NULL,
        'serie_id', NULL,
        'cenario', 'sem_estoque',
        'mov_quantidade', NULL,
        'origem', 'sem'
      ));
      CONTINUE;
    END IF;

    IF p_tipo <> 'caixa' AND p_caixa_id IS NULL AND abs(v_soma_leituras - v_item.liquida) > 0.0000001 THEN
      v_impedimentos := pg_catalog.array_append(
        v_impedimentos,
        'Rastreabilidade insuficiente: a quantidade comercial do item não fecha com as leituras.'
      );
      CONTINUE;
    END IF;

    FOR v_leitura IN
      SELECT l.*
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.recebimento_id = v_item.recebimento_id
        AND l.pedido_item_id = v_item.pedido_item_id
        AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida > 0
        AND (
          p_tipo = 'pedido'
          OR (p_tipo = 'caixa' AND l.caixa_id = p_caixa_id)
          OR (p_tipo = 'sku' AND (p_caixa_id IS NULL OR l.caixa_id = p_caixa_id))
        )
      ORDER BY l.id
    LOOP
      v_com := COALESCE(v_leitura.quantidade_recebida, 0) - v_leitura.quantidade_revertida;
      v_fator := NULL;
      v_um := NULL;
      v_local := v_leitura.local_id;
      v_sku := v_item.sku_id;
      v_mov := NULL;

      IF v_leitura.movimento_id IS NULL AND v_leitura.lote_entrada_id IS NULL THEN
        SELECT e.modalidade INTO v_modalidade
        FROM public.com_caixa_efetivacoes e
        WHERE e.empresa_id = p_empresa AND e.recebimento_id = v_item.recebimento_id
        ORDER BY e.created_at DESC
        LIMIT 1;
        IF v_modalidade = 'nenhum' THEN
          v_cand := v_cand || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'recebimento_item_id', v_item.id, 'recebimento_id', v_item.recebimento_id,
            'pedido_item_id', v_item.pedido_item_id, 'sku_id', v_sku,
            'leitura_id', v_leitura.id, 'caixa_id', v_leitura.caixa_id,
            'disponivel', v_com, 'fator', NULL, 'unidade_estoque', NULL,
            'unidade_comercial', v_item.unidade, 'local_id', NULL,
            'movimento_original_id', NULL, 'lote_produto_id', NULL, 'serie_id', NULL,
            'cenario', 'sem_estoque', 'mov_quantidade', NULL, 'origem', 'sem'
          ));
        ELSE
          v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a leitura não tem movimentação e o recebimento não é sem entrada de estoque.');
        END IF;
        CONTINUE;
      ELSIF v_leitura.movimento_id IS NULL THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: há lote de entrada sem movimentação vinculada à leitura.');
        CONTINUE;
      END IF;

      SELECT * INTO v_mov FROM public.est_movimentos m
      WHERE m.id = v_leitura.movimento_id AND m.empresa_id = p_empresa;
      IF NOT FOUND OR v_mov.tipo IS DISTINCT FROM 'entrada' THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: movimentação original de entrada não encontrada.');
        CONTINUE;
      END IF;
      IF v_sku IS NULL OR v_mov.sku_id IS DISTINCT FROM v_sku THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: o SKU da movimentação não é o SKU do item.');
        CONTINUE;
      END IF;
      IF v_leitura.local_id IS NOT NULL AND v_mov.local_id IS DISTINCT FROM v_leitura.local_id THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a localização da movimentação não é a da leitura.');
        CONTINUE;
      END IF;
      IF v_mov.lote_entrada_id IS DISTINCT FROM v_leitura.lote_entrada_id AND v_leitura.lote_entrada_id IS NOT NULL THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: o lote da movimentação não é o da leitura.');
        CONTINUE;
      END IF;

      SELECT ei.quantidade_estoque, ei.unidade_estoque, ei.fator_conversao
        INTO v_entrada
      FROM public.est_entrada_itens ei
      WHERE ei.empresa_id = p_empresa AND ei.movimento_id = v_mov.id;
      IF FOUND AND (
        v_entrada.quantidade_estoque IS DISTINCT FROM v_mov.quantidade
        OR v_entrada.fator_conversao IS NULL
        OR v_entrada.fator_conversao <= 0
      ) THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a quantidade de estoque do item de entrada não confere com a movimentação.');
        CONTINUE;
      END IF;

      SELECT COALESCE(SUM(l.quantidade_recebida), 0) INTO v_recebida
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa AND l.movimento_id = v_mov.id;
      v_fator := COALESCE(
        v_entrada.fator_conversao,
        CASE WHEN v_recebida > 0 THEN v_mov.quantidade / v_recebida ELSE NULL END
      );
      v_um := COALESCE(NULLIF(pg_catalog.btrim(v_entrada.unidade_estoque), ''), NULLIF(pg_catalog.btrim(v_item.unidade_estoque), ''));
      IF v_um IS NULL OR v_fator IS NULL OR v_fator <= 0 OR v_mov.quantidade IS NULL OR v_mov.quantidade <= 0 THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: unidade ou quantidade de estoque ausente.');
        CONTINUE;
      END IF;
      IF v_entrada.fator_conversao IS NOT NULL
         AND abs((v_recebida * v_fator) - v_mov.quantidade) > 0.0001 THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a conversão de unidade não confere com a movimentação original.');
        CONTINUE;
      END IF;

      SELECT COALESCE(SUM(ri.quantidade_estoque), 0) INTO v_ja
      FROM public.com_recebimento_reversao_itens ri
      WHERE ri.empresa_id = p_empresa AND ri.movimento_original_id = v_mov.id;
      IF v_ja - v_mov.quantidade > 0.0000001 THEN
        v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a movimentação original já foi compensada além da quantidade de entrada.');
        CONTINUE;
      END IF;

      v_local := v_mov.local_id;
      v_cand := v_cand || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'recebimento_item_id', v_item.id,
        'recebimento_id', v_item.recebimento_id,
        'pedido_item_id', v_item.pedido_item_id,
        'sku_id', v_sku,
        'leitura_id', v_leitura.id,
        'caixa_id', v_leitura.caixa_id,
        'disponivel', v_com,
        'fator', v_fator,
        'unidade_estoque', v_um,
        'unidade_comercial', v_item.unidade,
        'local_id', v_local,
        'movimento_original_id', v_mov.id,
        'lote_produto_id', v_mov.lote_produto_id,
        'serie_id', v_mov.serie_id,
        'cenario', 'com_estoque',
        'mov_quantidade', v_mov.quantidade,
        'ja_compensado', v_ja,
        'origem', concat_ws('|', COALESCE(v_local::text, ''), COALESCE(v_mov.lote_produto_id::text, ''), COALESCE(v_mov.serie_id::text, ''), v_um, v_fator::text)
      ));
    END LOOP;
  END LOOP;

  IF p_tipo = 'sku' AND pg_catalog.cardinality(v_ids) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(v_ids) AS pedido(id)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(v_cand) c
        WHERE (c->>'leitura_id')::uuid = pedido.id
      )
    ) THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A leitura selecionada não pertence ao pedido, à caixa e ao SKU informados.');
    ELSE
      SELECT COALESCE(pg_catalog.jsonb_agg(c), '[]'::jsonb) INTO v_cand
      FROM pg_catalog.jsonb_array_elements(v_cand) c
      WHERE (c->>'leitura_id')::uuid = ANY (v_ids);
    END IF;
  END IF;

  SELECT COUNT(DISTINCT c->>'origem') INTO v_chaves
  FROM pg_catalog.jsonb_array_elements(v_cand) c
  WHERE c->>'cenario' = 'com_estoque';
  IF p_tipo = 'sku' AND COALESCE(v_chaves, 0) > 1 AND pg_catalog.cardinality(v_ids) = 0 THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Selecione a origem. Há localizações, lotes, unidades ou conversões diferentes.');
  END IF;

  SELECT COALESCE(SUM((c->>'disponivel')::numeric), 0) INTO v_liquida
  FROM pg_catalog.jsonb_array_elements(v_cand) c;
  v_alvo := CASE WHEN p_tipo = 'sku' AND p_quantidade IS NOT NULL THEN p_quantidade ELSE v_liquida END;

  IF p_tipo = 'sku' AND p_quantidade IS NOT NULL AND v_liquida > 0 THEN
    IF EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(v_cand) c
      WHERE (c->>'disponivel')::numeric <> trunc((c->>'disponivel')::numeric)
    ) IS NOT TRUE AND p_quantidade <> trunc(p_quantidade) THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A quantidade não é compatível com a precisão da unidade de medida.');
    END IF;
  END IF;
  IF p_tipo = 'sku' AND p_quantidade IS NOT NULL AND p_quantidade - v_liquida > 0.0000001 THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A quantidade informada é maior que a quantidade líquida recebida.');
  END IF;

  v_resta := v_alvo;
  IF pg_catalog.cardinality(v_impedimentos) = 0 THEN
    FOR v_linha IN
      SELECT value FROM pg_catalog.jsonb_array_elements(v_cand) AS t(value)
      ORDER BY COALESCE(value->>'leitura_id', value->>'recebimento_item_id')
    LOOP
      EXIT WHEN v_resta <= 0.0000001;
      v_take := LEAST((v_linha->>'disponivel')::numeric, v_resta);
      IF v_take <= 0 THEN CONTINUE; END IF;
      v_est := NULL;
      IF v_linha->>'cenario' = 'com_estoque' THEN
        SELECT COALESCE(SUM((x->>'quantidade_estoque')::numeric), 0) INTO v_usado
        FROM pg_catalog.jsonb_array_elements(v_linhas) x
        WHERE x->>'movimento_original_id' = v_linha->>'movimento_original_id';
        v_cap := (v_linha->>'mov_quantidade')::numeric - COALESCE((v_linha->>'ja_compensado')::numeric, 0) - v_usado;
        SELECT COALESCE(SUM((c->>'disponivel')::numeric), 0) INTO v_com
        FROM pg_catalog.jsonb_array_elements(v_cand) c
        WHERE c->>'movimento_original_id' = v_linha->>'movimento_original_id';
        v_com := v_com - COALESCE((
          SELECT SUM((x->>'quantidade_comercial')::numeric)
          FROM pg_catalog.jsonb_array_elements(v_linhas) x
          WHERE x->>'movimento_original_id' = v_linha->>'movimento_original_id'
        ), 0);
        IF v_com - v_take <= 0.0000001 THEN
          v_est := v_cap;
        ELSE
          v_est := LEAST(v_cap, pg_catalog.round(v_take * (v_linha->>'fator')::numeric, 4));
        END IF;
        IF v_est <= 0 OR v_est - v_cap > 0.0001 THEN
          v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a quantidade de estoque da leitura não cabe na movimentação original.');
          CONTINUE;
        END IF;
      END IF;
      v_linhas := v_linhas || pg_catalog.jsonb_build_array(v_linha || pg_catalog.jsonb_build_object(
        'quantidade_comercial', v_take,
        'quantidade_estoque', v_est
      ));
      v_resta := v_resta - v_take;
    END LOOP;
    IF v_resta > 0.0000001 AND v_liquida > 0 THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'A quantidade informada é maior que a quantidade líquida recebida.');
    END IF;
  END IF;

  FOR v_linha IN
    SELECT value FROM pg_catalog.jsonb_array_elements(v_linhas) AS t(value)
    WHERE value->>'cenario' = 'com_estoque'
  LOOP
    SELECT COALESCE(SUM((x->>'quantidade_estoque')::numeric), 0) INTO v_need
    FROM pg_catalog.jsonb_array_elements(v_linhas) x
    WHERE x->>'sku_id' = v_linha->>'sku_id'
      AND x->>'local_id' = v_linha->>'local_id'
      AND x->>'lote_produto_id' IS NOT DISTINCT FROM v_linha->>'lote_produto_id'
      AND x->>'serie_id' IS NOT DISTINCT FROM v_linha->>'serie_id';
    SELECT s.quantidade INTO v_saldo
    FROM public.est_saldos s
    WHERE s.empresa_id = p_empresa
      AND s.sku_id = (v_linha->>'sku_id')::uuid
      AND s.local_id = (v_linha->>'local_id')::uuid
      AND s.lote_produto_id IS NOT DISTINCT FROM NULLIF(v_linha->>'lote_produto_id', '')::uuid
      AND s.serie_id IS NOT DISTINCT FROM NULLIF(v_linha->>'serie_id', '')::uuid;
    IF COALESCE(v_saldo, 0) + 0.0000001 < v_need THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Saldo insuficiente para reverter a quantidade solicitada sem consumir estoque de outro recebimento.');
      EXIT;
    END IF;
  END LOOP;

  IF pg_catalog.jsonb_array_length(v_linhas) = 0 AND pg_catalog.cardinality(v_impedimentos) = 0 THEN
    v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Não há quantidade recebida líquida para reversão de recebimento.');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.zpa_trabalhos_impressao t
    JOIN public.com_importado_leituras l ON l.id = t.leitura_id AND l.empresa_id = t.empresa_id
    WHERE t.empresa_id = p_empresa
      AND t.status IN ('reservado', 'em_execucao', 'indeterminado')
      AND l.id IN (
        SELECT (ln->>'leitura_id')::uuid
        FROM pg_catalog.jsonb_array_elements(v_linhas) ln
        WHERE ln->>'leitura_id' IS NOT NULL
      )
  ) THEN
    v_impedimentos := pg_catalog.array_append(
      v_impedimentos,
      'Há etiqueta em execução ou com resultado indeterminado. A reversão de recebimento fica bloqueada até a situação da impressão se definir.'
    );
  END IF;

  SELECT COALESCE(SUM((c->>'disponivel')::numeric), 0),
         COALESCE((
           SELECT SUM(l.quantidade_revertida)
           FROM public.com_importado_leituras l
           WHERE l.id IN (
             SELECT (c->>'leitura_id')::uuid FROM pg_catalog.jsonb_array_elements(v_cand) c WHERE c->>'leitura_id' IS NOT NULL
           )
         ), 0),
         MAX(c->>'unidade_comercial')
    INTO v_liquida, v_revertida, v_unidade
  FROM pg_catalog.jsonb_array_elements(v_cand) c;
  v_recebida := COALESCE(v_liquida, 0) + COALESCE(v_revertida, 0);

  SELECT COALESCE(pg_catalog.jsonb_agg(c ORDER BY c->>'leitura_id'), '[]'::jsonb) INTO v_origens
  FROM pg_catalog.jsonb_array_elements(v_cand) c
  WHERE c->>'leitura_id' IS NOT NULL;

  v_algum := false;
  v_integral := true;
  FOR v_pedido_item IN
    SELECT i.id, i.quantidade FROM public.com_pedido_itens i
    WHERE i.empresa_id = p_empresa AND i.pedido_id = v_pedido.id
  LOOP
    SELECT COALESCE(SUM(ri.quantidade - ri.quantidade_revertida), 0) INTO v_qtd
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = p_empresa AND ri.pedido_item_id = v_pedido_item.id;
    v_qtd := v_qtd - COALESCE((
      SELECT SUM((ln->>'quantidade_comercial')::numeric)
      FROM pg_catalog.jsonb_array_elements(v_linhas) ln
      WHERE (ln->>'pedido_item_id')::uuid = v_pedido_item.id
        AND pg_catalog.cardinality(v_impedimentos) = 0
    ), 0);
    IF v_qtd > 0.0000001 THEN v_algum := true; END IF;
    IF v_pedido_item.quantidade - v_qtd > 0.0000001 THEN v_integral := false; END IF;
  END LOOP;
  v_status := CASE
    WHEN pg_catalog.cardinality(v_impedimentos) > 0 THEN v_pedido.status
    WHEN NOT v_algum THEN 'aprovado'
    WHEN v_integral THEN 'recebido'
    ELSE 'recebido_parcial'
  END;

  SELECT COALESCE(pg_catalog.jsonb_agg(DISTINCT pg_catalog.jsonb_build_object('id', c.id, 'codigo', c.codigo)), '[]'::jsonb)
    INTO v_caixas
  FROM public.com_caixas c
  WHERE c.empresa_id = p_empresa
    AND c.id IN (
      SELECT (ln->>'caixa_id')::uuid FROM pg_catalog.jsonb_array_elements(v_linhas) ln
      WHERE ln->>'caixa_id' IS NOT NULL
    );

  SELECT COALESCE(string_agg(parte, E'\n' ORDER BY parte), '') INTO v_assinatura
  FROM (
    SELECT concat_ws('|',
      ln->>'recebimento_item_id',
      COALESCE(ln->>'leitura_id', ''),
      COALESCE(ln->>'caixa_id', ''),
      pg_catalog.regexp_replace(pg_catalog.btrim(pg_catalog.to_char((ln->>'quantidade_comercial')::numeric, 'FM999999990.9999')), '\.$', ''),
      CASE WHEN ln->>'quantidade_estoque' IS NULL OR ln->>'quantidade_estoque' = '' THEN ''
           ELSE pg_catalog.regexp_replace(pg_catalog.btrim(pg_catalog.to_char((ln->>'quantidade_estoque')::numeric, 'FM999999990.9999')), '\.$', '') END,
      COALESCE(ln->>'local_id', ''),
      COALESCE(ln->>'cenario', '')
    ) AS parte
    FROM pg_catalog.jsonb_array_elements(v_linhas) ln
  ) s;

  RETURN pg_catalog.jsonb_build_object(
    'ok', pg_catalog.cardinality(v_impedimentos) = 0,
    'pedido_id', v_pedido.id,
    'pedido', v_pedido.numero,
    'tipo', p_tipo,
    'status_anterior', v_pedido.status,
    'status_previsto', v_status,
    'caixas', v_caixas,
    'linhas', CASE WHEN pg_catalog.cardinality(v_impedimentos) = 0 THEN v_linhas ELSE '[]'::jsonb END,
    'impedimentos', pg_catalog.to_jsonb(v_impedimentos),
    'origens', v_origens,
    'quantidade_recebida', v_recebida,
    'quantidade_revertida', v_revertida,
    'quantidade_liquida', v_liquida,
    'quantidade_solicitada', CASE WHEN pg_catalog.cardinality(v_impedimentos) = 0 THEN v_alvo ELSE p_quantidade END,
    'unidade', v_unidade,
    'assinatura', v_assinatura,
    'etiquetas', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', t.id, 'status', t.status, 'leitura_id', t.leitura_id))
      FROM public.zpa_trabalhos_impressao t
      WHERE t.empresa_id = p_empresa
        AND t.leitura_id IN (
          SELECT (ln->>'leitura_id')::uuid FROM pg_catalog.jsonb_array_elements(
            CASE WHEN pg_catalog.cardinality(v_impedimentos) = 0 THEN v_linhas ELSE '[]'::jsonb END
          ) ln
          WHERE ln->>'leitura_id' IS NOT NULL
        )
    ), '[]'::jsonb)
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.com_simular_reversao_recebimento(
  p_tipo text,
  p_pedido_id uuid,
  p_recebimento_item_id uuid DEFAULT NULL,
  p_caixa_id uuid DEFAULT NULL,
  p_quantidade numeric DEFAULT NULL,
  p_leitura_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_ctx jsonb;
BEGIN
  v_ctx := public.com_reversao_exigir_acesso();
  RETURN public.com_resolver_reversao_recebimento(
    (v_ctx->>'empresa_id')::uuid, p_tipo, p_pedido_id,
    p_recebimento_item_id, p_caixa_id, p_quantidade, p_leitura_ids
  );
END;
$fn$;

DROP FUNCTION IF EXISTS public.com_reverter_recebimento(text, uuid, uuid, text, uuid, uuid);

CREATE OR REPLACE FUNCTION public.com_reverter_recebimento(
  p_tipo text,
  p_pedido_id uuid,
  p_solicitacao_id uuid,
  p_motivo text,
  p_recebimento_item_id uuid DEFAULT NULL,
  p_caixa_id uuid DEFAULT NULL,
  p_quantidade numeric DEFAULT NULL,
  p_leitura_ids uuid[] DEFAULT NULL,
  p_assinatura text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_usuario uuid;
  v_anterior public.com_recebimento_reversoes%ROWTYPE;
  v_plano jsonb;
  v_linha jsonb;
  v_res jsonb;
  v_mov uuid;
  v_status text;
  v_id uuid;
  v_caixa uuid;
  v_doc text;
  v_ids uuid[];
BEGIN
  IF p_solicitacao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da solicitação.';
  END IF;
  IF p_motivo IS NULL OR pg_catalog.btrim(p_motivo) = '' THEN
    RAISE EXCEPTION 'Informe o motivo da reversão de recebimento.';
  END IF;

  v_ctx := public.com_reversao_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;
  v_ids := (
    SELECT COALESCE(pg_catalog.array_agg(x ORDER BY x), ARRAY[]::uuid[])
    FROM unnest(COALESCE(p_leitura_ids, ARRAY[]::uuid[])) AS x
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':pedido-recebimento:' || p_pedido_id::text)
  );

  SELECT * INTO v_anterior
  FROM public.com_recebimento_reversoes r
  WHERE r.empresa_id = v_empresa AND r.solicitacao_id = p_solicitacao_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_anterior.pedido_id IS DISTINCT FROM p_pedido_id
       OR v_anterior.tipo IS DISTINCT FROM p_tipo
       OR v_anterior.recebimento_item_id IS DISTINCT FROM p_recebimento_item_id
       OR v_anterior.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_anterior.quantidade IS DISTINCT FROM p_quantidade
       OR v_anterior.leitura_ids IS DISTINCT FROM v_ids THEN
      RAISE EXCEPTION 'Esta solicitação já foi usada com dados diferentes.';
    END IF;
    RETURN v_anterior.resultado || pg_catalog.jsonb_build_object('idempotente', true);
  END IF;

  PERFORM 1 FROM public.com_pedidos p WHERE p.id = p_pedido_id AND p.empresa_id = v_empresa FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  PERFORM 1 FROM public.com_pedido_itens i
  WHERE i.empresa_id = v_empresa AND i.pedido_id = p_pedido_id ORDER BY i.id FOR UPDATE;
  PERFORM 1 FROM public.com_recebimentos r
  WHERE r.empresa_id = v_empresa AND r.pedido_id = p_pedido_id ORDER BY r.id FOR UPDATE;
  PERFORM 1 FROM public.com_recebimento_itens ri
  WHERE ri.empresa_id = v_empresa AND ri.recebimento_id IN (
    SELECT r.id FROM public.com_recebimentos r WHERE r.empresa_id = v_empresa AND r.pedido_id = p_pedido_id
  ) ORDER BY ri.id FOR UPDATE;
  PERFORM 1 FROM public.com_caixas c
  WHERE c.empresa_id = v_empresa AND c.pedido_id = p_pedido_id ORDER BY c.id FOR UPDATE;
  PERFORM 1 FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa AND l.pedido_id = p_pedido_id ORDER BY l.id FOR UPDATE;

  v_plano := public.com_resolver_reversao_recebimento(
    v_empresa, p_tipo, p_pedido_id, p_recebimento_item_id, p_caixa_id, p_quantidade, v_ids
  );

  PERFORM 1 FROM public.zpa_trabalhos_impressao t
  WHERE t.empresa_id = v_empresa
    AND t.leitura_id IN (
      SELECT (ln->>'leitura_id')::uuid
      FROM pg_catalog.jsonb_array_elements(COALESCE(v_plano->'linhas', '[]'::jsonb)) ln
      WHERE ln->>'leitura_id' IS NOT NULL
    )
  ORDER BY t.id FOR UPDATE;

  v_plano := public.com_resolver_reversao_recebimento(
    v_empresa, p_tipo, p_pedido_id, p_recebimento_item_id, p_caixa_id, p_quantidade, v_ids
  );
  IF p_assinatura IS NOT NULL AND p_assinatura IS DISTINCT FROM COALESCE(v_plano->>'assinatura', '') THEN
    RAISE EXCEPTION 'Os dados mudaram desde a simulação. Confira o novo impacto antes de confirmar.';
  END IF;
  IF COALESCE(v_plano->>'ok', 'false') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '%', COALESCE(v_plano->'impedimentos'->>0, 'Reversão de recebimento bloqueada.');
  END IF;

  UPDATE public.zpa_trabalhos_impressao t
  SET status = 'falha_segura', falha_em = pg_catalog.now(),
      motivo_falha = 'recebimento_revertido', updated_at = pg_catalog.now()
  WHERE t.empresa_id = v_empresa AND t.status = 'disponivel'
    AND t.leitura_id IN (
      SELECT (ln->>'leitura_id')::uuid
      FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') ln
      WHERE ln->>'leitura_id' IS NOT NULL
    );

  FOR v_linha IN
    SELECT value FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') AS t(value)
    ORDER BY value->>'leitura_id', value->>'recebimento_item_id'
  LOOP
    IF v_linha->>'leitura_id' IS NOT NULL THEN
      UPDATE public.com_importado_leituras l
      SET quantidade_revertida = l.quantidade_revertida + (v_linha->>'quantidade_comercial')::numeric
      WHERE l.id = (v_linha->>'leitura_id')::uuid AND l.empresa_id = v_empresa
        AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida >= (v_linha->>'quantidade_comercial')::numeric;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'A leitura mudou durante a reversão de recebimento.';
      END IF;
    END IF;
    UPDATE public.com_recebimento_itens ri
    SET quantidade_revertida = ri.quantidade_revertida + (v_linha->>'quantidade_comercial')::numeric
    WHERE ri.id = (v_linha->>'recebimento_item_id')::uuid AND ri.empresa_id = v_empresa
      AND ri.quantidade - ri.quantidade_revertida >= (v_linha->>'quantidade_comercial')::numeric;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'O item de recebimento mudou durante a reversão de recebimento.';
    END IF;

    v_mov := NULL;
    IF v_linha->>'cenario' = 'com_estoque' THEN
      SELECT COALESCE(NULLIF(pg_catalog.btrim(p.codigo_fornecedor), ''), p.numero) INTO v_doc
      FROM public.com_pedidos p WHERE p.id = p_pedido_id AND p.empresa_id = v_empresa;
      v_res := public.est_registrar_movimento_atomico(
        p_empresa_id => v_empresa, p_tipo => 'saida',
        p_sku_id => (v_linha->>'sku_id')::uuid,
        p_local_id => (v_linha->>'local_id')::uuid,
        p_quantidade => (v_linha->>'quantidade_estoque')::numeric,
        p_documento => v_doc, p_origem => 'lote_tela',
        p_motivo_codigo => 'reversao_recebimento',
        p_motivo => 'Reversão de recebimento. ' || pg_catalog.btrim(p_motivo),
        p_usuario_id => v_usuario, p_permitir_saldo_negativo => false,
        p_lote_produto_id => NULLIF(v_linha->>'lote_produto_id', '')::uuid,
        p_serie_id => NULLIF(v_linha->>'serie_id', '')::uuid
      );
      v_mov := NULLIF(v_res->>'movimento_id', '')::uuid;
      IF COALESCE(v_res->>'success', '') IS DISTINCT FROM 'true' OR v_mov IS NULL THEN
        RAISE EXCEPTION 'A saída compensatória de estoque não foi confirmada.';
      END IF;
    END IF;
    v_linha := v_linha || pg_catalog.jsonb_build_object('movimento_compensatorio_id', v_mov);
    v_plano := pg_catalog.jsonb_set(
      v_plano, '{linhas_executadas}',
      COALESCE(v_plano->'linhas_executadas', '[]'::jsonb) || pg_catalog.jsonb_build_array(v_linha)
    );
  END LOOP;

  FOR v_caixa IN
    SELECT DISTINCT (ln->>'caixa_id')::uuid
    FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') ln
    WHERE ln->>'caixa_id' IS NOT NULL
    ORDER BY 1
  LOOP
    UPDATE public.com_caixas c
    SET status = 'aberta', recebimento_id = NULL, ciclo_conferencia = c.ciclo_conferencia + 1
    WHERE c.id = v_caixa AND c.empresa_id = v_empresa AND c.pedido_id = p_pedido_id;
    UPDATE public.com_caixa_fechamentos f
    SET status = 'invalidada',
        observacao = COALESCE(f.observacao, '') || ' Invalidada pela reversão de recebimento.'
    WHERE f.empresa_id = v_empresa AND f.caixa_id = v_caixa AND f.status IN ('em_analise', 'aprovada');
  END LOOP;

  v_status := public.com_recebimento_recalcular_status(v_empresa, p_pedido_id);
  v_plano := v_plano || pg_catalog.jsonb_build_object(
    'ok', true, 'idempotente', false, 'motivo', pg_catalog.btrim(p_motivo),
    'status_posterior', v_status, 'operador_usuario_id', v_usuario
  );

  INSERT INTO public.com_recebimento_reversoes (
    empresa_id, solicitacao_id, pedido_id, tipo, recebimento_item_id, caixa_id,
    quantidade, leitura_ids, motivo, operador_usuario_id, status_anterior, status_posterior, resultado
  ) VALUES (
    v_empresa, p_solicitacao_id, p_pedido_id, p_tipo, p_recebimento_item_id, p_caixa_id,
    p_quantidade, v_ids, pg_catalog.btrim(p_motivo), v_usuario,
    v_plano->>'status_anterior', v_status, v_plano
  ) RETURNING id INTO v_id;

  INSERT INTO public.com_recebimento_reversao_itens (
    reversao_id, empresa_id, recebimento_id, recebimento_item_id, leitura_id, pedido_item_id,
    caixa_id, quantidade_comercial, quantidade_estoque, unidade_estoque, local_id,
    movimento_original_id, movimento_compensatorio_id, cenario
  )
  SELECT v_id, v_empresa,
    (ln->>'recebimento_id')::uuid, (ln->>'recebimento_item_id')::uuid,
    NULLIF(ln->>'leitura_id', '')::uuid, (ln->>'pedido_item_id')::uuid,
    NULLIF(ln->>'caixa_id', '')::uuid, (ln->>'quantidade_comercial')::numeric,
    NULLIF(ln->>'quantidade_estoque', '')::numeric, NULLIF(ln->>'unidade_estoque', ''),
    NULLIF(ln->>'local_id', '')::uuid, NULLIF(ln->>'movimento_original_id', '')::uuid,
    NULLIF(ln->>'movimento_compensatorio_id', '')::uuid, ln->>'cenario'
  FROM pg_catalog.jsonb_array_elements(v_plano->'linhas_executadas') ln;

  RETURN v_plano || pg_catalog.jsonb_build_object('reversao_id', v_id);
END;
$fn$;

DROP FUNCTION IF EXISTS public.com_resolver_reversao_recebimento(uuid, text, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.com_simular_reversao_recebimento(text, uuid, uuid, uuid);

REVOKE ALL ON FUNCTION public.com_simular_reversao_recebimento(text, uuid, uuid, uuid, numeric, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_reverter_recebimento(text, uuid, uuid, text, uuid, uuid, numeric, uuid[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.com_simular_reversao_recebimento(text, uuid, uuid, uuid, numeric, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_reverter_recebimento(text, uuid, uuid, text, uuid, uuid, numeric, uuid[], text) TO authenticated;

-- Etiqueta atualizada: não reimprime o payload original quando a leitura foi parcialmente revertida.
DO $patch$
DECLARE
  src text;
BEGIN
  src := pg_get_functiondef('public.zpa_emitir_etiqueta_consulta(uuid,uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure);
  IF src NOT LIKE '%etiqueta_atualizada%' THEN
  src := pg_catalog.replace(
    src,
    'IF v_leitura.quantidade_recebida IS NULL OR v_leitura.quantidade_recebida <= 0 THEN
    RAISE EXCEPTION ''quantidade_nao_aceita'';
  END IF;',
    'IF v_leitura.quantidade_recebida IS NULL OR v_leitura.quantidade_recebida <= 0 THEN
    RAISE EXCEPTION ''quantidade_nao_aceita'';
  END IF;
  IF COALESCE(v_leitura.quantidade_recebida, 0) - COALESCE(v_leitura.quantidade_revertida, 0) <= 0 THEN
    RAISE EXCEPTION ''recebimento_revertido'';
  END IF;'
  );
  src := pg_catalog.replace(
    src,
    'IF FOUND THEN
    v_origem_id := v_origem.id;
    v_payload := v_origem.payload;',
    'IF FOUND AND COALESCE(v_leitura.quantidade_revertida, 0) = 0 THEN
    v_origem_id := v_origem.id;
    v_payload := v_origem.payload;'
  );
  src := pg_catalog.replace(
    src,
    'v_payload := public.zpa_trabalho_snapshot(v_leitura, v_sku, v_descricao, v_local, v_caixa);
    v_key := v_leitura.id::text || '':atc-100x40:1'';',
    'v_payload := public.zpa_trabalho_snapshot(v_leitura, v_sku, v_descricao, v_local, v_caixa);
    v_key := v_leitura.id::text || '':atc-100x40:1'';
    IF COALESCE(v_leitura.quantidade_revertida, 0) > 0 THEN
      v_payload := pg_catalog.jsonb_set(v_payload, ''{fields,quantidade}'', to_jsonb(pg_catalog.regexp_replace(pg_catalog.btrim(pg_catalog.to_char(COALESCE(v_leitura.quantidade_recebida, 0) - COALESCE(v_leitura.quantidade_revertida, 0), ''FM999999990.9999'')), ''\.$'', '''')));
      v_payload := pg_catalog.jsonb_set(v_payload, ''{etiqueta_atualizada}'', ''true''::jsonb);
      v_key := v_leitura.id::text || '':atc-100x40:1:liquida:'' || (v_payload #>> ''{fields,quantidade}'');
      SELECT t.id INTO v_origem_id
      FROM public.zpa_trabalhos_impressao t
      WHERE t.empresa_id = p_empresa_id AND t.leitura_id = p_leitura_id AND t.trabalho_origem_id IS NULL
      ORDER BY t.criado_em LIMIT 1;
    END IF;'
  );
  src := pg_catalog.replace(
    src,
    '''disponivel'', v_key, 1, NULL, ''consulta_recebimento'', p_solicitacao_id',
    '''disponivel'', v_key, 1, v_origem_id, ''consulta_recebimento'', p_solicitacao_id'
  );
  IF src NOT LIKE '%etiqueta_atualizada%' THEN
    RAISE EXCEPTION 'A emissão de etiqueta não foi ajustada para a quantidade restante.';
  END IF;
  EXECUTE src;
  END IF;
END;
$patch$;
