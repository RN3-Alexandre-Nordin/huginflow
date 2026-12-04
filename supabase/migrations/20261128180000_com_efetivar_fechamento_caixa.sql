-- Pacote 4.3.2. Destino e efetivação por caixa.
-- Destino temporário grava o código do local cadastrado em com_importado_leituras.local_temporario.
-- Não há coluna nova de local: o código é único por empresa e o local_id fica nulo, então o motor não entra saldo.

CREATE TABLE public.com_caixa_efetivacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  requisicao_id uuid NOT NULL,
  caixa_id uuid NOT NULL REFERENCES public.com_caixas (id) ON DELETE RESTRICT,
  modalidade text NOT NULL,
  local_id uuid NULL,
  assinatura text NOT NULL,
  recebimento_id uuid NULL,
  resultado jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT com_caixa_efetivacoes_modalidade_check CHECK (modalidade IN ('padrao', 'temporario')),
  CONSTRAINT com_caixa_efetivacoes_local_check CHECK (
    (modalidade = 'padrao' AND local_id IS NULL)
    OR (modalidade = 'temporario' AND local_id IS NOT NULL)
  ),
  CONSTRAINT com_caixa_efetivacoes_requisicao_uq UNIQUE (empresa_id, requisicao_id)
);

CREATE UNIQUE INDEX com_caixa_efetivacoes_caixa_uq
  ON public.com_caixa_efetivacoes (empresa_id, caixa_id);

CREATE INDEX com_caixa_efetivacoes_recebimento_idx
  ON public.com_caixa_efetivacoes (empresa_id, recebimento_id);

ALTER TABLE public.com_caixa_efetivacoes ENABLE ROW LEVEL SECURITY;

CREATE POLICY com_caixa_efetivacoes_select ON public.com_caixa_efetivacoes
  FOR SELECT
  USING (
    empresa_id = public.current_user_empresa_id()
    AND (
      public.current_user_is_superadmin()
      OR public.check_permission('compras_conferencia', 'view')
      OR public.check_permission('compras_pedidos', 'view')
    )
  );

COMMENT ON TABLE public.com_caixa_efetivacoes IS
  'Efetivação de uma caixa. A mesma requisição devolve o resultado anterior. Outra caixa ou outros dados na mesma requisição são recusados.';

CREATE OR REPLACE FUNCTION public.com_prever_fechamento_caixa(
  p_caixa_id uuid,
  p_modalidade text,
  p_local_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_caixa public.com_caixas%ROWTYPE;
  v_pedido public.com_pedidos%ROWTYPE;
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_local public.cad_locais_estoque%ROWTYPE;
  v_linhas jsonb := '[]'::jsonb;
  v_bloqueios text[] := ARRAY[]::text[];
  v_item record;
  v_leitura record;
  v_ja numeric;
  v_teto numeric;
  v_aceita numeric;
  v_excedente numeric := 0;
  v_recebivel numeric := 0;
  v_sku_codigo text;
  v_descricao text;
  v_local_codigo text;
  v_local_nome text;
  v_lote boolean;
  v_serie boolean;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;

  IF p_modalidade IS DISTINCT FROM 'padrao' AND p_modalidade IS DISTINCT FROM 'temporario' THEN
    RAISE EXCEPTION 'Escolha os locais padrão ou um local temporário.';
  END IF;

  SELECT * INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id AND c.empresa_id = v_empresa;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrada.';
  END IF;

  SELECT * INTO v_pedido
  FROM public.com_pedidos p
  WHERE p.id = v_caixa.pedido_id AND p.empresa_id = v_empresa;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;

  SELECT * INTO v_fechamento
  FROM public.com_caixa_fechamentos f
  WHERE f.empresa_id = v_empresa
    AND f.caixa_id = v_caixa.id
    AND f.status = 'aprovada';
  IF NOT FOUND THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Não há tentativa aprovada para esta caixa.');
  ELSIF v_fechamento.assinatura IS DISTINCT FROM public.com_caixa_assinatura_conferencia(v_empresa, v_caixa.id) THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A conferência mudou depois da aprovação.');
  END IF;

  IF v_caixa.status IS DISTINCT FROM 'aberta' OR v_caixa.recebimento_id IS NOT NULL THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Esta caixa já foi encerrada.');
  END IF;

  IF p_modalidade = 'temporario' THEN
    IF p_local_id IS NULL THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Escolha o local temporário.');
    ELSE
      SELECT * INTO v_local
      FROM public.cad_locais_estoque l
      WHERE l.id = p_local_id AND l.empresa_id = v_empresa AND COALESCE(l.ativo, true);
      IF NOT FOUND THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O local temporário não pertence a esta empresa.');
      END IF;
    END IF;
  END IF;

  FOR v_item IN
    SELECT i.id AS pedido_item_id, i.sku_id, i.quantidade AS quantidade_pedido, ci.quantidade AS quantidade_caixa,
           s.codigo, COALESCE(NULLIF(pg_catalog.btrim(i.descricao), ''), s.nome) AS descricao,
           s.local_padrao_id, COALESCE(s.controla_lote, false) AS controla_lote,
           COALESCE(s.controla_serie, false) AS controla_serie, s.ativo
    FROM public.com_importado_leituras l
    JOIN public.com_pedido_itens i
      ON i.id = l.pedido_item_id AND i.empresa_id = l.empresa_id AND i.pedido_id = l.pedido_id
    JOIN public.cad_skus s
      ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
    LEFT JOIN public.com_caixa_itens ci
      ON ci.caixa_id = l.caixa_id AND ci.pedido_item_id = i.id AND ci.empresa_id = l.empresa_id
    WHERE l.empresa_id = v_empresa
      AND l.caixa_id = v_caixa.id
      AND l.recebimento_id IS NULL
      AND l.movimento_id IS NULL
      AND l.alocado_em IS NULL
    GROUP BY i.id, i.sku_id, i.quantidade, ci.quantidade, s.codigo, i.descricao, s.nome, s.local_padrao_id, s.controla_lote, s.controla_serie, s.ativo
    ORDER BY s.codigo
  LOOP
    IF v_item.ativo IS NOT TRUE THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'SKU ' || v_item.codigo || ' está inativo.');
      CONTINUE;
    END IF;

    SELECT COALESCE(pg_catalog.sum(ri.quantidade), 0) INTO v_ja
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = v_empresa AND ri.pedido_item_id = v_item.pedido_item_id;

    v_teto := v_item.quantidade_pedido - v_ja;
    IF v_item.quantidade_caixa IS NOT NULL AND v_item.quantidade_caixa < v_teto THEN
      v_teto := v_item.quantidade_caixa;
    END IF;
    IF v_teto < 0 THEN
      v_teto := 0;
    END IF;

    v_aceita := 0;
    FOR v_leitura IN
      SELECT l.quantidade
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = v_empresa
        AND l.caixa_id = v_caixa.id
        AND l.pedido_item_id = v_item.pedido_item_id
        AND l.recebimento_id IS NULL
        AND l.movimento_id IS NULL
      ORDER BY l.created_at, l.id
    LOOP
      IF v_aceita + v_leitura.quantidade <= v_teto + 0.0001 THEN
        v_aceita := v_aceita + v_leitura.quantidade;
      ELSIF v_aceita < v_teto THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Não há como separar o excedente do SKU ' || v_item.codigo || ' sem dividir uma leitura.');
        EXIT;
      END IF;
    END LOOP;

    v_excedente := v_excedente + GREATEST((
      SELECT COALESCE(pg_catalog.sum(l.quantidade), 0)
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id AND l.pedido_item_id = v_item.pedido_item_id
        AND l.recebimento_id IS NULL
    ) - v_aceita, 0);
    v_recebivel := v_recebivel + v_aceita;

    v_local_codigo := NULL;
    v_local_nome := NULL;
    IF p_modalidade = 'padrao' THEN
      IF v_item.local_padrao_id IS NULL THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem local padrão.');
      ELSIF NOT EXISTS (
        SELECT 1 FROM public.cad_locais_estoque loc
        WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = v_empresa AND COALESCE(loc.ativo, true)
      ) THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O local padrão do SKU ' || v_item.codigo || ' não pertence a esta empresa.');
      ELSE
        SELECT loc.codigo, loc.nome INTO v_local_codigo, v_local_nome
        FROM public.cad_locais_estoque loc
        WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = v_empresa;
      END IF;
      IF v_item.controla_lote THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' exige lote e esta conferência não informa o lote.');
      END IF;
      IF v_item.controla_serie THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' exige série e esta conferência não informa a série.');
      END IF;
    ELSE
      v_local_codigo := v_local.codigo;
      v_local_nome := v_local.nome;
    END IF;

    v_linhas := v_linhas || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'sku', v_item.codigo,
      'descricao', v_item.descricao,
      'quantidade', v_aceita,
      'local_codigo', v_local_codigo,
      'local_nome', v_local_nome,
      'controla_lote', v_item.controla_lote,
      'controla_serie', v_item.controla_serie
    ));
  END LOOP;

  IF v_recebivel <= 0 AND COALESCE(pg_catalog.array_length(v_bloqueios, 1), 0) = 0 THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Não há quantidade recebível nesta caixa.');
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'pedido', v_pedido.numero,
    'caixa', v_caixa.codigo,
    'modalidade', p_modalidade,
    'local_temporario', CASE WHEN p_modalidade = 'temporario' THEN v_local.codigo ELSE NULL END,
    'quantidade_recebivel', v_recebivel,
    'excedente_nao_recebido', v_excedente,
    'linhas', v_linhas,
    'bloqueios', pg_catalog.to_jsonb(v_bloqueios),
    'divergencias', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('tipo', fi.tipo, 'diferenca', fi.diferenca, 'codigo', fi.codigo_lido))
      FROM public.com_caixa_fechamento_itens fi
      WHERE v_fechamento.id IS NOT NULL AND fi.fechamento_id = v_fechamento.id AND fi.empresa_id = v_empresa
    ), '[]'::jsonb)
  );
END;
$$;

COMMENT ON FUNCTION public.com_prever_fechamento_caixa(uuid, text, uuid) IS
  'Prévia do fechamento da caixa. Não grava recebimento, lote nem movimento.';

CREATE OR REPLACE FUNCTION public.com_efetivar_fechamento_caixa(
  p_caixa_id uuid,
  p_modalidade text,
  p_local_id uuid,
  p_requisicao_id uuid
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
  v_caixa public.com_caixas%ROWTYPE;
  v_pedido public.com_pedidos%ROWTYPE;
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_anterior public.com_caixa_efetivacoes%ROWTYPE;
  v_local public.cad_locais_estoque%ROWTYPE;
  v_assinatura text;
  v_rec uuid;
  v_item record;
  v_leitura public.com_importado_leituras%ROWTYPE;
  v_sku record;
  v_ja numeric;
  v_teto numeric;
  v_aceita numeric;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_excedente numeric := 0;
  v_recebivel numeric := 0;
  v_doc text;
  v_lote uuid;
  v_numero text;
  v_linha integer;
  v_local_mov uuid;
  v_um_origem text;
  v_um_destino text;
  v_fator numeric;
  v_nfat integer;
  v_qtd_estoque numeric;
  v_item_entrada uuid;
  v_res jsonb;
  v_movimento uuid;
  v_entradas text[] := ARRAY[]::text[];
  v_moveu integer := 0;
  v_algum boolean := false;
  v_integral boolean := true;
  v_caixas_abertas boolean;
  v_resultado jsonb;
  v_qtd numeric;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_requisicao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da requisição.';
  END IF;
  IF p_modalidade IS DISTINCT FROM 'padrao' AND p_modalidade IS DISTINCT FROM 'temporario' THEN
    RAISE EXCEPTION 'Escolha os locais padrão ou um local temporário.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || ':caixa-efetivar:' || p_requisicao_id::text));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || p_caixa_id::text));

  SELECT * INTO v_anterior
  FROM public.com_caixa_efetivacoes e
  WHERE e.empresa_id = v_empresa AND e.requisicao_id = p_requisicao_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_anterior.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_anterior.modalidade IS DISTINCT FROM p_modalidade
       OR v_anterior.local_id IS DISTINCT FROM p_local_id THEN
      RAISE EXCEPTION 'Esta requisição já foi usada com dados diferentes.';
    END IF;
    RETURN v_anterior.resultado || pg_catalog.jsonb_build_object('idempotente', true);
  END IF;

  SELECT * INTO v_pedido
  FROM public.com_pedidos p
  WHERE p.id = (SELECT c.pedido_id FROM public.com_caixas c WHERE c.id = p_caixa_id AND c.empresa_id = v_empresa)
    AND p.empresa_id = v_empresa
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_pedido.status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Este pedido não está em conferência.';
  END IF;

  SELECT * INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id AND c.empresa_id = v_empresa AND c.pedido_id = v_pedido.id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrada.';
  END IF;
  IF v_caixa.status IS DISTINCT FROM 'aberta' OR v_caixa.recebimento_id IS NOT NULL THEN
    RAISE EXCEPTION 'Esta caixa já foi encerrada.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.com_caixa_efetivacoes e
    WHERE e.empresa_id = v_empresa AND e.caixa_id = v_caixa.id
  ) THEN
    RAISE EXCEPTION 'Esta caixa já foi efetivada.';
  END IF;

  PERFORM 1
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id
  ORDER BY l.id
  FOR UPDATE;

  v_assinatura := public.com_caixa_assinatura_conferencia(v_empresa, v_caixa.id);
  SELECT * INTO v_fechamento
  FROM public.com_caixa_fechamentos f
  WHERE f.empresa_id = v_empresa AND f.caixa_id = v_caixa.id AND f.status = 'aprovada'
  FOR UPDATE;
  IF NOT FOUND OR v_fechamento.assinatura IS DISTINCT FROM v_assinatura THEN
    PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_caixa.id);
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'erro', 'A conferência mudou depois da aprovação. Solicite o fechamento de novo.'
    );
  END IF;

  IF p_modalidade = 'temporario' THEN
    SELECT * INTO v_local
    FROM public.cad_locais_estoque l
    WHERE l.id = p_local_id AND l.empresa_id = v_empresa AND COALESCE(l.ativo, true);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'O local temporário não pertence a esta empresa.';
    END IF;
  END IF;

  FOR v_item IN
    SELECT i.id AS pedido_item_id, i.sku_id, i.quantidade AS quantidade_pedido, i.unidade,
           ci.quantidade AS quantidade_caixa, s.codigo, s.local_padrao_id,
           COALESCE(s.controla_lote, false) AS controla_lote,
           COALESCE(s.controla_serie, false) AS controla_serie,
           COALESCE(s.ativo, true) AS ativo,
           COALESCE(NULLIF(pg_catalog.btrim(s.unidade_estoque), ''), '') AS unidade_estoque
    FROM public.com_importado_leituras l
    JOIN public.com_pedido_itens i
      ON i.id = l.pedido_item_id AND i.empresa_id = v_empresa AND i.pedido_id = v_pedido.id
    JOIN public.cad_skus s
      ON s.id = i.sku_id AND s.empresa_id = v_empresa
    LEFT JOIN public.com_caixa_itens ci
      ON ci.empresa_id = v_empresa AND ci.caixa_id = v_caixa.id AND ci.pedido_item_id = i.id
    WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id
      AND l.recebimento_id IS NULL AND l.movimento_id IS NULL AND l.alocado_em IS NULL
    GROUP BY i.id, i.sku_id, i.quantidade, i.unidade, ci.quantidade, s.codigo, s.local_padrao_id, s.controla_lote, s.controla_serie, s.ativo, s.unidade_estoque
  LOOP
    IF v_item.ativo IS NOT TRUE THEN
      RAISE EXCEPTION 'SKU % está inativo. O fechamento foi cancelado.', v_item.codigo;
    END IF;
    IF p_modalidade = 'padrao' THEN
      IF v_item.controla_lote THEN
        RAISE EXCEPTION 'O SKU % exige lote e esta conferência não informa o lote. O fechamento foi cancelado.', v_item.codigo;
      END IF;
      IF v_item.controla_serie THEN
        RAISE EXCEPTION 'O SKU % exige série e esta conferência não informa a série. O fechamento foi cancelado.', v_item.codigo;
      END IF;
      IF v_item.local_padrao_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.cad_locais_estoque loc
        WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = v_empresa AND COALESCE(loc.ativo, true)
      ) THEN
        RAISE EXCEPTION 'O SKU % não tem local padrão desta empresa. O fechamento foi cancelado.', v_item.codigo;
      END IF;
      IF v_item.unidade IS NULL OR pg_catalog.btrim(v_item.unidade) = '' OR v_item.unidade_estoque = '' THEN
        RAISE EXCEPTION 'O SKU % não tem unidade de compra e de estoque. O fechamento foi cancelado.', v_item.codigo;
      END IF;
    END IF;

    SELECT COALESCE(pg_catalog.sum(ri.quantidade), 0) INTO v_ja
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = v_empresa AND ri.pedido_item_id = v_item.pedido_item_id;
    v_teto := v_item.quantidade_pedido - v_ja;
    IF v_item.quantidade_caixa IS NOT NULL AND v_item.quantidade_caixa < v_teto THEN
      v_teto := v_item.quantidade_caixa;
    END IF;
    IF v_teto < 0 THEN v_teto := 0; END IF;
    v_aceita := 0;
    FOR v_leitura IN
      SELECT l.*
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id AND l.pedido_item_id = v_item.pedido_item_id
        AND l.recebimento_id IS NULL AND l.movimento_id IS NULL AND l.alocado_em IS NULL
      ORDER BY l.created_at, l.id
    LOOP
      IF v_aceita + v_leitura.quantidade <= v_teto + 0.0001 THEN
        v_ids := pg_catalog.array_append(v_ids, v_leitura.id);
        v_aceita := v_aceita + v_leitura.quantidade;
      ELSIF v_aceita < v_teto THEN
        RAISE EXCEPTION 'Não há como separar o excedente do SKU % sem dividir uma leitura. O fechamento foi cancelado.', v_item.codigo;
      ELSE
        v_excedente := v_excedente + v_leitura.quantidade;
      END IF;
    END LOOP;
    v_recebivel := v_recebivel + v_aceita;
  END LOOP;

  IF v_recebivel <= 0 THEN
    RAISE EXCEPTION 'Não há quantidade recebível nesta caixa.';
  END IF;
  IF v_pedido.fornecedor_id IS NULL THEN
    RAISE EXCEPTION 'O pedido não tem fornecedor.';
  END IF;

  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id, observacao)
  VALUES (v_empresa, v_pedido.id, v_usuario, 'Recebimento da caixa ' || v_caixa.codigo)
  RETURNING id INTO v_rec;

  INSERT INTO public.com_recebimento_itens (
    empresa_id, recebimento_id, pedido_item_id, quantidade, divergencia_quantidade, divergencia_preco
  )
  SELECT v_empresa, v_rec, l.pedido_item_id, pg_catalog.sum(l.quantidade), NULL, NULL
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa AND l.id = ANY (v_ids)
  GROUP BY l.pedido_item_id;

  IF p_modalidade = 'temporario' THEN
    UPDATE public.com_importado_leituras l
    SET recebimento_id = v_rec,
        local_temporario = v_local.codigo,
        local_id = NULL
    WHERE l.empresa_id = v_empresa AND l.id = ANY (v_ids) AND l.recebimento_id IS NULL AND l.movimento_id IS NULL;
  ELSE
    UPDATE public.com_importado_leituras l
    SET recebimento_id = v_rec,
        local_id = s.local_padrao_id,
        local_temporario = NULL
    FROM public.com_pedido_itens i
    JOIN public.cad_skus s ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
    WHERE l.empresa_id = v_empresa
      AND l.id = ANY (v_ids)
      AND l.recebimento_id IS NULL
      AND i.id = l.pedido_item_id
      AND i.empresa_id = v_empresa;

    v_doc := COALESCE(NULLIF(pg_catalog.btrim(v_pedido.codigo_fornecedor), ''), v_pedido.numero);
    FOR v_local_mov IN
      SELECT DISTINCT l.local_id
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = v_empresa AND l.id = ANY (v_ids)
      ORDER BY 1
    LOOP
      INSERT INTO public.est_entrada_lotes (
        empresa_id, origem, status, pessoa_id, local_id, documento, observacao, usuario_id, movimento_em
      ) VALUES (
        v_empresa, 'lote_tela', 'processando', v_pedido.fornecedor_id, v_local_mov,
        v_doc, 'Recebimento da caixa ' || v_caixa.codigo, v_usuario, pg_catalog.now()
      ) RETURNING id, numero INTO v_lote, v_numero;
      v_linha := 0;
      FOR v_leitura IN
        SELECT l.*
        FROM public.com_importado_leituras l
        WHERE l.empresa_id = v_empresa AND l.id = ANY (v_ids) AND l.local_id = v_local_mov
        ORDER BY l.created_at, l.id
      LOOP
        SELECT i.sku_id, i.unidade, s.codigo AS sku_codigo,
               COALESCE(NULLIF(pg_catalog.btrim(s.unidade_estoque), ''), '') AS unidade_estoque
          INTO v_sku
        FROM public.com_pedido_itens i
        JOIN public.cad_skus s ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
        WHERE i.id = v_leitura.pedido_item_id AND i.empresa_id = v_empresa AND i.pedido_id = v_pedido.id;

        v_um_origem := pg_catalog.upper(pg_catalog.btrim(v_sku.unidade));
        v_um_destino := pg_catalog.upper(v_sku.unidade_estoque);
        IF v_um_origem = v_um_destino THEN
          v_fator := 1;
        ELSE
          SELECT pg_catalog.count(*)::integer, min(c.fator_conversao) INTO v_nfat, v_fator
          FROM public.cad_sku_unidade_conversao c
          WHERE c.empresa_id = v_empresa AND c.sku_id = v_sku.sku_id
            AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_um_origem
            AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_um_destino;
          IF COALESCE(v_nfat, 0) = 0 THEN
            SELECT pg_catalog.count(*)::integer, min(c.fator_conversao) INTO v_nfat, v_fator
            FROM public.cad_sku_unidade_conversao c
            WHERE c.empresa_id = v_empresa AND c.sku_id IS NULL
              AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_um_origem
              AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_um_destino;
          END IF;
          IF COALESCE(v_nfat, 0) <> 1 OR v_fator IS NULL OR v_fator <= 0 THEN
            RAISE EXCEPTION 'Não há fator único de conversão para o SKU %. O fechamento foi cancelado.', v_sku.sku_codigo;
          END IF;
        END IF;
        v_qtd_estoque := v_leitura.quantidade * v_fator;
        v_linha := v_linha + 1;
        INSERT INTO public.est_entrada_itens (
          empresa_id, lote_id, linha, sku_id, unidade_origem, quantidade_origem,
          unidade_estoque, quantidade_estoque, fator_conversao, status
        ) VALUES (
          v_empresa, v_lote, v_linha, v_sku.sku_id, v_sku.unidade, v_leitura.quantidade,
          v_sku.unidade_estoque, v_qtd_estoque, v_fator, 'ok'
        ) RETURNING id INTO v_item_entrada;

        v_res := public.est_registrar_movimento_atomico(
          p_empresa_id => v_empresa,
          p_tipo => 'entrada',
          p_sku_id => v_sku.sku_id,
          p_local_id => v_local_mov,
          p_quantidade => v_qtd_estoque,
          p_documento => COALESCE(v_doc, v_numero),
          p_pessoa_id => v_pedido.fornecedor_id,
          p_origem => 'lote_tela',
          p_lote_entrada_id => v_lote,
          p_motivo => 'Recebimento da caixa ' || v_caixa.codigo,
          p_usuario_id => v_usuario,
          p_permitir_saldo_negativo => false,
          p_lote_produto_id => NULL,
          p_numero_serie => NULL
        );
        v_movimento := NULLIF(v_res->>'movimento_id', '')::uuid;
        IF COALESCE(v_res->>'success', '') IS DISTINCT FROM 'true' OR v_movimento IS NULL THEN
          RAISE EXCEPTION 'Movimento de estoque não confirmado. O fechamento foi cancelado.';
        END IF;
        UPDATE public.est_entrada_itens
        SET movimento_id = v_movimento, updated_at = pg_catalog.now()
        WHERE id = v_item_entrada AND empresa_id = v_empresa;
        UPDATE public.com_importado_leituras
        SET alocado_em = pg_catalog.now(), movimento_id = v_movimento, lote_entrada_id = v_lote
        WHERE id = v_leitura.id AND empresa_id = v_empresa AND movimento_id IS NULL;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'A leitura mudou durante o fechamento. A operação foi cancelada.';
        END IF;
        v_moveu := v_moveu + 1;
      END LOOP;
      UPDATE public.est_entrada_lotes
      SET status = 'concluido', updated_at = pg_catalog.now()
      WHERE id = v_lote AND empresa_id = v_empresa;
      v_entradas := pg_catalog.array_append(v_entradas, v_numero);
    END LOOP;
  END IF;

  IF (SELECT pg_catalog.count(*) FROM public.com_importado_leituras l WHERE l.empresa_id = v_empresa AND l.id = ANY (v_ids) AND l.recebimento_id = v_rec)
     IS DISTINCT FROM COALESCE(pg_catalog.array_length(v_ids, 1), 0) THEN
    RAISE EXCEPTION 'Leituras ficaram sem recebimento. O fechamento foi cancelado.';
  END IF;

  UPDATE public.com_caixas
  SET status = 'lida', recebimento_id = v_rec, lida_em = pg_catalog.now()
  WHERE id = v_caixa.id AND empresa_id = v_empresa AND status = 'aberta' AND recebimento_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A caixa mudou durante o fechamento. A operação foi cancelada.';
  END IF;

  FOR v_item IN
    SELECT i.id, i.quantidade
    FROM public.com_pedido_itens i
    WHERE i.pedido_id = v_pedido.id AND i.empresa_id = v_empresa
  LOOP
    SELECT COALESCE(pg_catalog.sum(ri.quantidade), 0) INTO v_qtd
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = v_empresa AND ri.pedido_item_id = v_item.id;
    IF v_qtd > 0 THEN v_algum := true; END IF;
    IF v_item.quantidade - v_qtd > 0.0001 THEN v_integral := false; END IF;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.com_caixas c
    WHERE c.empresa_id = v_empresa AND c.pedido_id = v_pedido.id AND c.status NOT IN ('lida', 'cancelada')
  ) INTO v_caixas_abertas;

  IF v_algum THEN
    UPDATE public.com_pedidos
    SET status = CASE WHEN v_integral AND NOT v_caixas_abertas THEN 'recebido' ELSE 'recebido_parcial' END
    WHERE id = v_pedido.id AND empresa_id = v_empresa;
  END IF;

  v_resultado := pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'recebimento_id', v_rec,
    'pedido', v_pedido.numero,
    'pedido_status', (SELECT p.status FROM public.com_pedidos p WHERE p.id = v_pedido.id AND p.empresa_id = v_empresa),
    'caixa', v_caixa.codigo,
    'modalidade', p_modalidade,
    'destino', CASE WHEN p_modalidade = 'temporario' THEN v_local.codigo ELSE 'locais padrão' END,
    'quantidade_recebida', v_recebivel,
    'excedente_nao_recebido', v_excedente,
    'entradas', pg_catalog.to_jsonb(v_entradas),
    'movimentos', v_moveu
  );

  INSERT INTO public.com_caixa_efetivacoes (
    empresa_id, requisicao_id, caixa_id, modalidade, local_id, assinatura, recebimento_id, resultado
  ) VALUES (
    v_empresa, p_requisicao_id, v_caixa.id, p_modalidade, CASE WHEN p_modalidade = 'temporario' THEN v_local.id ELSE NULL END,
    v_assinatura, v_rec, v_resultado
  );

  RETURN v_resultado;
END;
$$;

COMMENT ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, text, uuid, uuid) IS
  'Efetiva o recebimento da caixa aprovada. Local padrão gera lote e movimento pelo motor existente. Local temporário grava o código do local e não entra no saldo.';

REVOKE ALL ON FUNCTION public.com_prever_fechamento_caixa(uuid, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.com_prever_fechamento_caixa(uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, text, uuid, uuid) TO authenticated;
