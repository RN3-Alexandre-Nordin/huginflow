-- Pacote 4.3.2.1. Separa quantidade física, recebida e excedente.
-- O fechamento continua manual. Quantidade recebível zero encerra a caixa sem recebimento.
-- A leitura original não é dividida nem regravada.

ALTER TABLE public.com_importado_leituras
  ADD COLUMN quantidade_recebida numeric NULL,
  ADD COLUMN quantidade_excedente numeric NULL;

ALTER TABLE public.com_importado_leituras
  ADD CONSTRAINT com_importado_leituras_qtd_split_check CHECK (
    (quantidade_recebida IS NULL AND quantidade_excedente IS NULL)
    OR (
      caixa_id IS NOT NULL
      AND quantidade_recebida IS NOT NULL
      AND quantidade_excedente IS NOT NULL
      AND quantidade_recebida >= 0
      AND quantidade_excedente >= 0
      AND quantidade_recebida <= quantidade
      AND quantidade_recebida + quantidade_excedente = quantidade
    )
  );

COMMENT ON COLUMN public.com_importado_leituras.quantidade IS
  'Quantidade física conferida. Não muda no fechamento.';
COMMENT ON COLUMN public.com_importado_leituras.quantidade_recebida IS
  'Parcela aceita no recebimento da caixa. Nula enquanto a leitura da caixa não foi efetivada.';
COMMENT ON COLUMN public.com_importado_leituras.quantidade_excedente IS
  'Parcela física que não entra no recebimento. Nula enquanto a leitura da caixa não foi efetivada.';

CREATE INDEX com_importado_leituras_caixa_pendente_idx
  ON public.com_importado_leituras (empresa_id, caixa_id)
  WHERE caixa_id IS NOT NULL AND quantidade_recebida IS NULL;

ALTER TABLE public.com_caixa_efetivacoes
  ADD COLUMN fechamento_id uuid NULL REFERENCES public.com_caixa_fechamentos (id) ON DELETE RESTRICT;

CREATE INDEX com_caixa_efetivacoes_fechamento_idx
  ON public.com_caixa_efetivacoes (empresa_id, fechamento_id);

ALTER TABLE public.com_caixa_efetivacoes
  DROP CONSTRAINT com_caixa_efetivacoes_modalidade_check,
  DROP CONSTRAINT com_caixa_efetivacoes_local_check;

ALTER TABLE public.com_caixa_efetivacoes
  ADD CONSTRAINT com_caixa_efetivacoes_modalidade_check CHECK (
    modalidade IN ('padrao', 'temporario', 'nenhum')
  ),
  ADD CONSTRAINT com_caixa_efetivacoes_local_check CHECK (
    (modalidade = 'padrao' AND local_id IS NULL)
    OR (modalidade = 'temporario' AND local_id IS NOT NULL)
    OR (modalidade = 'nenhum' AND local_id IS NULL)
  );

COMMENT ON COLUMN public.com_caixa_efetivacoes.fechamento_id IS
  'Tentativa aprovada que o operador confirmou. Não é substituída por tentativa posterior.';
COMMENT ON COLUMN public.com_caixa_efetivacoes.modalidade IS
  'padrao, temporario ou nenhum quando a caixa encerra sem quantidade recebível.';

CREATE OR REPLACE FUNCTION public.com_caixa_plano_fechamento(
  p_empresa uuid,
  p_caixa_id uuid,
  p_tentativa_id uuid,
  p_modalidade text,
  p_local_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
DECLARE
  v_caixa public.com_caixas%ROWTYPE;
  v_pedido public.com_pedidos%ROWTYPE;
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_local public.cad_locais_estoque%ROWTYPE;
  v_item record;
  v_leitura record;
  v_ja numeric;
  v_teto numeric;
  v_restante numeric;
  v_fisica numeric;
  v_aceita numeric;
  v_excedente_item numeric;
  v_recebida numeric;
  v_excedente numeric;
  v_faltante numeric;
  v_fator numeric;
  v_nfat integer;
  v_um_origem text;
  v_um_destino text;
  v_bloqueios text[] := ARRAY[]::text[];
  v_linhas jsonb := '[]'::jsonb;
  v_leituras jsonb := '[]'::jsonb;
  v_unidades text[] := ARRAY[]::text[];
  v_unidades_distintas integer := 0;
  v_recebivel numeric := 0;
  v_excedente_total numeric := 0;
  v_modalidade text;
BEGIN
  IF p_tentativa_id IS NULL THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Informe a tentativa aprovada.');
  END IF;

  SELECT * INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id AND c.empresa_id = p_empresa;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrada.';
  END IF;

  SELECT * INTO v_pedido
  FROM public.com_pedidos p
  WHERE p.id = v_caixa.pedido_id AND p.empresa_id = p_empresa;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;

  IF p_tentativa_id IS NOT NULL THEN
    SELECT * INTO v_fechamento
    FROM public.com_caixa_fechamentos f
    WHERE f.id = p_tentativa_id AND f.empresa_id = p_empresa AND f.caixa_id = v_caixa.id;
    IF NOT FOUND THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A tentativa não pertence a esta caixa.');
    ELSIF v_fechamento.pedido_id IS DISTINCT FROM v_pedido.id THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A tentativa não pertence a este pedido.');
    ELSIF v_fechamento.status IS DISTINCT FROM 'aprovada' THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A tentativa informada não está aprovada.');
    ELSIF v_fechamento.assinatura IS DISTINCT FROM public.com_caixa_assinatura_conferencia(p_empresa, v_caixa.id) THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A conferência mudou depois da aprovação.');
    END IF;
  END IF;

  IF v_caixa.status IS DISTINCT FROM 'aberta' OR v_caixa.recebimento_id IS NOT NULL THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Esta caixa já foi encerrada.');
  END IF;

  FOR v_item IN
    SELECT i.id AS pedido_item_id, i.sku_id, i.quantidade AS quantidade_pedido, i.unidade,
           ci.quantidade AS quantidade_caixa, s.codigo,
           COALESCE(NULLIF(pg_catalog.btrim(i.descricao), ''), s.nome) AS descricao,
           s.local_padrao_id,
           COALESCE(s.controla_lote, false) AS controla_lote,
           COALESCE(s.controla_serie, false) AS controla_serie,
           COALESCE(s.ativo, true) AS ativo,
           COALESCE(NULLIF(pg_catalog.btrim(s.unidade_estoque), ''), '') AS unidade_estoque
    FROM public.com_caixa_itens ci
    JOIN public.com_pedido_itens i
      ON i.id = ci.pedido_item_id AND i.empresa_id = ci.empresa_id AND i.pedido_id = v_pedido.id
    JOIN public.cad_skus s
      ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
    WHERE ci.empresa_id = p_empresa AND ci.caixa_id = v_caixa.id
    ORDER BY s.codigo, i.id
  LOOP
    SELECT COALESCE(pg_catalog.sum(l.quantidade), 0) INTO v_fisica
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = p_empresa AND l.caixa_id = v_caixa.id AND l.pedido_item_id = v_item.pedido_item_id;

    SELECT COALESCE(pg_catalog.sum(ri.quantidade), 0) INTO v_ja
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = p_empresa AND ri.pedido_item_id = v_item.pedido_item_id;

    v_teto := v_item.quantidade_pedido - v_ja;
    IF v_teto < 0 THEN
      v_teto := 0;
    END IF;
    IF v_item.quantidade_caixa IS NOT NULL AND v_item.quantidade_caixa < v_teto THEN
      v_teto := v_item.quantidade_caixa;
    END IF;
    v_restante := v_teto;
    v_aceita := 0;
    v_excedente_item := 0;

    FOR v_leitura IN
      SELECT l.id, l.quantidade, l.quantidade_recebida, l.quantidade_excedente
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa AND l.caixa_id = v_caixa.id AND l.pedido_item_id = v_item.pedido_item_id
      ORDER BY l.created_at, l.id
    LOOP
      IF v_leitura.quantidade_recebida IS NOT NULL OR v_leitura.quantidade_excedente IS NOT NULL THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A leitura do SKU ' || v_item.codigo || ' já foi classificada.');
        CONTINUE;
      END IF;
      v_recebida := LEAST(v_leitura.quantidade, v_restante);
      IF v_recebida < 0 THEN
        v_recebida := 0;
      END IF;
      v_excedente := v_leitura.quantidade - v_recebida;
      v_restante := v_restante - v_recebida;
      v_aceita := v_aceita + v_recebida;
      v_excedente_item := v_excedente_item + v_excedente;
      v_leituras := v_leituras || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', v_leitura.id,
        'pedido_item_id', v_item.pedido_item_id,
        'sku_id', v_item.sku_id,
        'codigo', v_item.codigo,
        'quantidade', v_leitura.quantidade,
        'recebida', v_recebida,
        'excedente', v_excedente,
        'local_padrao_id', v_item.local_padrao_id,
        'unidade', v_item.unidade,
        'unidade_estoque', v_item.unidade_estoque
      ));
    END LOOP;

    IF v_item.quantidade_caixa IS NULL THEN
      v_faltante := NULL;
    ELSE
      v_faltante := GREATEST(v_item.quantidade_caixa - v_fisica, 0);
    END IF;

    v_fator := NULL;
    v_um_origem := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_item.unidade, '')));
    v_um_destino := pg_catalog.upper(v_item.unidade_estoque);

    IF v_aceita > 0 THEN
      IF v_item.ativo IS NOT TRUE THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'SKU ' || v_item.codigo || ' está inativo.');
      END IF;
      IF p_modalidade IS DISTINCT FROM 'padrao' AND p_modalidade IS DISTINCT FROM 'temporario' THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Escolha os locais padrão ou um local temporário.');
      END IF;
      IF p_modalidade = 'padrao' AND v_item.ativo IS TRUE THEN
        IF v_item.controla_lote THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' exige lote e esta conferência não informa o lote.');
        END IF;
        IF v_item.controla_serie THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' exige série e esta conferência não informa a série.');
        END IF;
        IF v_item.local_padrao_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.cad_locais_estoque loc
          WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = p_empresa AND COALESCE(loc.ativo, true)
        ) THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem local padrão desta empresa.');
        END IF;
        IF v_um_origem = '' OR v_um_destino = '' THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem unidade de compra e de estoque.');
        ELSIF v_um_origem = v_um_destino THEN
          v_fator := 1;
        ELSE
          SELECT pg_catalog.count(*)::integer, min(c.fator_conversao) INTO v_nfat, v_fator
          FROM public.cad_sku_unidade_conversao c
          WHERE c.empresa_id = p_empresa AND c.sku_id = v_item.sku_id
            AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_um_origem
            AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_um_destino;
          IF COALESCE(v_nfat, 0) = 0 THEN
            SELECT pg_catalog.count(*)::integer, min(c.fator_conversao) INTO v_nfat, v_fator
            FROM public.cad_sku_unidade_conversao c
            WHERE c.empresa_id = p_empresa AND c.sku_id IS NULL
              AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_um_origem
              AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_um_destino;
          END IF;
          IF COALESCE(v_nfat, 0) <> 1 OR v_fator IS NULL OR v_fator <= 0 THEN
            v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Não há fator único de conversão para o SKU ' || v_item.codigo || '.');
            v_fator := NULL;
          END IF;
        END IF;
      END IF;
      v_unidades := pg_catalog.array_append(v_unidades, COALESCE(v_um_origem, ''));
      v_recebivel := v_recebivel + v_aceita;
    END IF;
    v_excedente_total := v_excedente_total + v_excedente_item;

    v_linhas := v_linhas || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'pedido_item_id', v_item.pedido_item_id,
      'sku', v_item.codigo,
      'descricao', v_item.descricao,
      'quantidade_fisica', v_fisica,
      'quantidade', v_aceita,
      'quantidade_excedente', v_excedente_item,
      'quantidade_faltante', v_faltante,
      'unidade_compra', NULLIF(v_item.unidade, ''),
      'unidade_estoque', NULLIF(v_item.unidade_estoque, ''),
      'fator_conversao', v_fator,
      'quantidade_movimentar', CASE WHEN v_fator IS NULL THEN NULL ELSE v_aceita * v_fator END,
      'local_codigo', CASE
        WHEN v_aceita <= 0 THEN NULL
        WHEN p_modalidade = 'temporario' THEN v_local.codigo
        ELSE (SELECT loc.codigo FROM public.cad_locais_estoque loc WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = p_empresa)
      END,
      'local_nome', CASE
        WHEN v_aceita <= 0 THEN NULL
        WHEN p_modalidade = 'temporario' THEN v_local.nome
        ELSE (SELECT loc.nome FROM public.cad_locais_estoque loc WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = p_empresa)
      END,
      'controla_lote', v_item.controla_lote,
      'controla_serie', v_item.controla_serie
    ));
  END LOOP;

  v_modalidade := p_modalidade;
  IF v_recebivel <= 0 THEN
    v_modalidade := 'nenhum';
  ELSIF p_modalidade = 'temporario' THEN
    IF p_local_id IS NULL THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Escolha o local temporário.');
    ELSE
      SELECT * INTO v_local
      FROM public.cad_locais_estoque l
      WHERE l.id = p_local_id AND l.empresa_id = p_empresa AND COALESCE(l.ativo, true);
      IF NOT FOUND THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O local temporário não pertence a esta empresa.');
      ELSE
        v_linhas := (
          SELECT pg_catalog.jsonb_agg(
            linha || pg_catalog.jsonb_build_object('local_codigo', v_local.codigo, 'local_nome', v_local.nome)
          )
          FROM pg_catalog.jsonb_array_elements(v_linhas) linha
        );
      END IF;
    END IF;
  ELSIF p_modalidade IS DISTINCT FROM 'padrao' THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Escolha os locais padrão ou um local temporário.');
  END IF;

  IF v_recebivel > 0 AND v_pedido.fornecedor_id IS NULL THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O pedido não tem fornecedor.');
  END IF;

  SELECT pg_catalog.count(DISTINCT x) INTO v_unidades_distintas
  FROM pg_catalog.unnest(v_unidades) AS x;

  RETURN pg_catalog.jsonb_build_object(
    'pedido', v_pedido.numero,
    'pedido_id', v_pedido.id,
    'caixa', v_caixa.codigo,
    'tentativa_id', v_fechamento.id,
    'assinatura', v_fechamento.assinatura,
    'modalidade', v_modalidade,
    'local_temporario', CASE WHEN v_modalidade = 'temporario' THEN v_local.codigo ELSE NULL END,
    'local_id', CASE WHEN v_modalidade = 'temporario' THEN v_local.id ELSE NULL END,
    'quantidade_recebivel', CASE WHEN v_unidades_distintas > 1 THEN NULL ELSE v_recebivel END,
    'quantidade_recebivel_itens', v_recebivel,
    'excedente_nao_recebido', v_excedente_total,
    'linhas', v_linhas,
    'leituras', v_leituras,
    'bloqueios', pg_catalog.to_jsonb(v_bloqueios),
    'divergencias', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'tipo', fi.tipo, 'diferenca', fi.diferenca, 'codigo', fi.codigo_lido,
        'quantidade_prevista', fi.quantidade_prevista, 'quantidade_encontrada', fi.quantidade_encontrada
      ))
      FROM public.com_caixa_fechamento_itens fi
      WHERE v_fechamento.id IS NOT NULL AND fi.fechamento_id = v_fechamento.id AND fi.empresa_id = p_empresa
    ), '[]'::jsonb)
  );
END;
$body$;

COMMENT ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) IS
  'Cálculo compartilhado da prévia e da efetivação. Não grava.';

REVOKE ALL ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.com_prever_fechamento_caixa(uuid, text, uuid);

CREATE OR REPLACE FUNCTION public.com_prever_fechamento_caixa(
  p_caixa_id uuid,
  p_tentativa_id uuid,
  p_modalidade text,
  p_local_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
DECLARE
  v_ctx jsonb;
  v_plano jsonb;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_plano := public.com_caixa_plano_fechamento(
    (v_ctx->>'empresa_id')::uuid, p_caixa_id, p_tentativa_id, p_modalidade, p_local_id
  );
  RETURN v_plano - 'leituras' - 'assinatura' - 'pedido_id' - 'local_id' - 'quantidade_recebivel_itens';
END;
$body$;

COMMENT ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) IS
  'Prévia somente leitura do fechamento da tentativa informada.';

DROP FUNCTION IF EXISTS public.com_efetivar_fechamento_caixa(uuid, text, uuid, uuid);

CREATE OR REPLACE FUNCTION public.com_efetivar_fechamento_caixa(
  p_caixa_id uuid,
  p_tentativa_id uuid,
  p_modalidade text,
  p_local_id uuid,
  p_requisicao_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_usuario uuid;
  v_pedido public.com_pedidos%ROWTYPE;
  v_caixa public.com_caixas%ROWTYPE;
  v_anterior public.com_caixa_efetivacoes%ROWTYPE;
  v_plano jsonb;
  v_rec uuid;
  v_leitura jsonb;
  v_sku record;
  v_doc text;
  v_lote uuid;
  v_numero text;
  v_linha integer;
  v_local_mov uuid;
  v_qtd_estoque numeric;
  v_item_entrada uuid;
  v_res jsonb;
  v_movimento uuid;
  v_entradas text[] := ARRAY[]::text[];
  v_moveu integer := 0;
  v_item record;
  v_qtd numeric;
  v_algum boolean := false;
  v_integral boolean := true;
  v_caixas_abertas boolean;
  v_resultado jsonb;
  v_recebivel numeric;
  v_modalidade text;
  v_local_id uuid;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_requisicao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da requisição.';
  END IF;
  IF p_tentativa_id IS NULL THEN
    RAISE EXCEPTION 'Informe a tentativa aprovada.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || ':caixa-efetivar:' || p_requisicao_id::text));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || p_caixa_id::text));

  SELECT * INTO v_anterior
  FROM public.com_caixa_efetivacoes e
  WHERE e.empresa_id = v_empresa AND e.requisicao_id = p_requisicao_id
  FOR UPDATE;
  IF FOUND THEN
    IF v_anterior.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_anterior.fechamento_id IS DISTINCT FROM p_tentativa_id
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

  PERFORM 1
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id
  ORDER BY l.id
  FOR UPDATE;

  PERFORM 1
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_tentativa_id AND f.empresa_id = v_empresa AND f.caixa_id = v_caixa.id
  FOR UPDATE;

  v_plano := public.com_caixa_plano_fechamento(v_empresa, v_caixa.id, p_tentativa_id, p_modalidade, p_local_id);
  v_recebivel := (v_plano->>'quantidade_recebivel_itens')::numeric;
  v_modalidade := v_plano->>'modalidade';
  v_local_id := NULLIF(v_plano->>'local_id', '')::uuid;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements_text(v_plano->'bloqueios') b
    WHERE b = 'A conferência mudou depois da aprovação.'
  ) THEN
    PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_caixa.id);
    RETURN pg_catalog.jsonb_build_object('ok', false, 'erro', 'A conferência mudou depois da aprovação. Solicite o fechamento de novo.');
  END IF;

  IF pg_catalog.jsonb_array_length(COALESCE(v_plano->'bloqueios', '[]'::jsonb)) > 0 THEN
    RAISE EXCEPTION '%', v_plano->'bloqueios'->>0;
  END IF;

  IF v_modalidade IS DISTINCT FROM p_modalidade
     OR v_local_id IS DISTINCT FROM (CASE WHEN p_modalidade = 'temporario' THEN p_local_id ELSE NULL END) THEN
    RAISE EXCEPTION 'A prévia mudou. Consulte a prévia de novo antes de confirmar.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.com_caixa_efetivacoes e
    WHERE e.empresa_id = v_empresa AND e.caixa_id = v_caixa.id
  ) THEN
    RAISE EXCEPTION 'Esta caixa já foi efetivada.';
  END IF;

  IF v_recebivel > 0 THEN
    INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id, observacao)
    VALUES (v_empresa, v_pedido.id, v_usuario, 'Recebimento da caixa ' || v_caixa.codigo)
    RETURNING id INTO v_rec;

    INSERT INTO public.com_recebimento_itens (
      empresa_id, recebimento_id, pedido_item_id, quantidade, divergencia_quantidade, divergencia_preco
    )
    SELECT v_empresa, v_rec, (l->>'pedido_item_id')::uuid, pg_catalog.sum((l->>'recebida')::numeric), NULL, NULL
    FROM pg_catalog.jsonb_array_elements(v_plano->'leituras') l
    WHERE (l->>'recebida')::numeric > 0
    GROUP BY (l->>'pedido_item_id')::uuid;
  END IF;

  FOR v_leitura IN
    SELECT * FROM pg_catalog.jsonb_array_elements(v_plano->'leituras')
  LOOP
    UPDATE public.com_importado_leituras l
    SET quantidade_recebida = (v_leitura->>'recebida')::numeric,
        quantidade_excedente = (v_leitura->>'excedente')::numeric,
        recebimento_id = CASE WHEN (v_leitura->>'recebida')::numeric > 0 THEN v_rec ELSE NULL END,
        local_id = CASE
          WHEN (v_leitura->>'recebida')::numeric <= 0 THEN NULL
          WHEN v_modalidade = 'padrao' THEN NULLIF(v_leitura->>'local_padrao_id', '')::uuid
          ELSE NULL
        END,
        local_temporario = CASE
          WHEN (v_leitura->>'recebida')::numeric > 0 AND v_modalidade = 'temporario' THEN v_plano->>'local_temporario'
          ELSE NULL
        END
    WHERE l.id = (v_leitura->>'id')::uuid
      AND l.empresa_id = v_empresa
      AND l.caixa_id = v_caixa.id
      AND l.quantidade = (v_leitura->>'quantidade')::numeric
      AND l.quantidade_recebida IS NULL
      AND l.recebimento_id IS NULL
      AND l.movimento_id IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A leitura mudou durante o fechamento. A operação foi cancelada.';
    END IF;
  END LOOP;

  IF v_modalidade = 'padrao' AND v_recebivel > 0 THEN
    v_doc := COALESCE(NULLIF(pg_catalog.btrim(v_pedido.codigo_fornecedor), ''), v_pedido.numero);
    FOR v_local_mov IN
      SELECT DISTINCT l.local_id
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id AND l.recebimento_id = v_rec AND l.local_id IS NOT NULL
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
        SELECT pg_catalog.jsonb_build_object('id', l.id, 'pedido_item_id', l.pedido_item_id, 'recebida', l.quantidade_recebida) AS linha
        FROM public.com_importado_leituras l
        WHERE l.empresa_id = v_empresa AND l.caixa_id = v_caixa.id AND l.recebimento_id = v_rec AND l.local_id = v_local_mov
        ORDER BY l.created_at, l.id
      LOOP
        SELECT i.sku_id, s.unidade_estoque, (v_leitura->'linha'->>'recebida')::numeric AS recebida,
               (
                 SELECT (el->>'fator')::numeric
                 FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') el
                 WHERE (el->>'pedido_item_id')::uuid = i.id
                 LIMIT 1
               ) AS fator
          INTO v_sku
        FROM public.com_pedido_itens i
        JOIN public.cad_skus s ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
        WHERE i.id = (v_leitura->'linha'->>'pedido_item_id')::uuid AND i.empresa_id = v_empresa;
        IF v_sku.fator IS NULL OR v_sku.fator <= 0 THEN
          RAISE EXCEPTION 'Não há fator único de conversão. O fechamento foi cancelado.';
        END IF;
        v_qtd_estoque := v_sku.recebida * v_sku.fator;
        v_linha := v_linha + 1;
        INSERT INTO public.est_entrada_itens (
          empresa_id, lote_id, linha, sku_id, unidade_origem, quantidade_origem,
          unidade_estoque, quantidade_estoque, fator_conversao, status
        )
        SELECT v_empresa, v_lote, v_linha, i.sku_id, i.unidade, v_sku.recebida,
               s.unidade_estoque, v_qtd_estoque, v_sku.fator, 'ok'
        FROM public.com_pedido_itens i
        JOIN public.cad_skus s ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
        WHERE i.id = (v_leitura->'linha'->>'pedido_item_id')::uuid AND i.empresa_id = v_empresa
        RETURNING id INTO v_item_entrada;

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
        WHERE id = (v_leitura->'linha'->>'id')::uuid AND empresa_id = v_empresa AND movimento_id IS NULL
          AND quantidade_recebida > 0;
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

  UPDATE public.com_caixas
  SET status = 'lida',
      recebimento_id = v_rec,
      lida_em = pg_catalog.now()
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
    IF v_item.quantidade - v_qtd > 0 THEN v_integral := false; END IF;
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
    'tentativa_id', p_tentativa_id,
    'pedido', v_pedido.numero,
    'pedido_status', (SELECT p.status FROM public.com_pedidos p WHERE p.id = v_pedido.id AND p.empresa_id = v_empresa),
    'caixa', v_caixa.codigo,
    'modalidade', v_modalidade,
    'destino', CASE
      WHEN v_modalidade = 'temporario' THEN v_plano->>'local_temporario'
      WHEN v_modalidade = 'padrao' THEN 'locais padrão'
      ELSE NULL
    END,
    'quantidade_recebida', v_recebivel,
    'excedente_nao_recebido', (v_plano->>'excedente_nao_recebido')::numeric,
    'sem_recebimento', v_rec IS NULL,
    'entradas', pg_catalog.to_jsonb(v_entradas),
    'movimentos', v_moveu
  );

  INSERT INTO public.com_caixa_efetivacoes (
    empresa_id, requisicao_id, caixa_id, fechamento_id, modalidade, local_id, assinatura, recebimento_id, resultado
  ) VALUES (
    v_empresa, p_requisicao_id, v_caixa.id, p_tentativa_id, v_modalidade, v_local_id,
    v_plano->>'assinatura', v_rec, v_resultado
  );

  RETURN v_resultado;
END;
$body$;

COMMENT ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid) IS
  'Efetiva a tentativa informada. Recalcula na transação. Sem quantidade recebível, encerra a caixa e não cria recebimento.';

REVOKE ALL ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid) TO authenticated;

-- Leitura física acima do saldo comercial fica explícita. O recebimento continua limitado no fechamento.
DO $body$
DECLARE
  v_def text := pg_get_functiondef('public.com_confirmar_leitura_caixa_importada(uuid,uuid,uuid,text,numeric,uuid,boolean,text[],text)'::regprocedure);
  v_nova text;
BEGIN
  v_nova := pg_catalog.replace(
    v_def,
    'IF v_prevista IS NOT NULL AND v_conferida_caixa + p_quantidade > v_prevista THEN
    RAISE EXCEPTION ''A quantidade supera o saldo pendente desta caixa.'';
  END IF;
  IF v_prevista_pedido IS NOT NULL AND v_conferida_pedido + v_recebida_fora + p_quantidade > v_prevista_pedido THEN
    RAISE EXCEPTION ''A quantidade supera o saldo do item no pedido.'';
  END IF;',
    'IF pg_catalog.current_setting(''hugin.excedente_fisico'', true) IS DISTINCT FROM ''1'' THEN
    IF v_prevista IS NOT NULL AND v_conferida_caixa + p_quantidade > v_prevista THEN
      RAISE EXCEPTION ''A quantidade supera o saldo pendente desta caixa.'';
    END IF;
    IF v_prevista_pedido IS NOT NULL AND v_conferida_pedido + v_recebida_fora + p_quantidade > v_prevista_pedido THEN
      RAISE EXCEPTION ''A quantidade supera o saldo do item no pedido.'';
    END IF;
  END IF;'
  );
  IF v_nova = v_def THEN
    RAISE EXCEPTION 'Não foi possível ajustar a confirmação de leitura.';
  END IF;
  EXECUTE v_nova;
END;
$body$;

CREATE OR REPLACE FUNCTION public.com_confirmar_leitura_caixa_importada(
  p_pedido_id uuid,
  p_caixa_id uuid,
  p_pedido_item_id uuid,
  p_codigo_lido text,
  p_quantidade numeric,
  p_requisicao_id uuid,
  p_aprender boolean,
  p_codigos_ocr text[],
  p_origem text,
  p_excedente_fisico boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $body$
BEGIN
  PERFORM pg_catalog.set_config('hugin.excedente_fisico', CASE WHEN p_excedente_fisico THEN '1' ELSE '0' END, true);
  RETURN public.com_confirmar_leitura_caixa_importada(
    p_pedido_id, p_caixa_id, p_pedido_item_id, p_codigo_lido, p_quantidade,
    p_requisicao_id, p_aprender, p_codigos_ocr, p_origem
  );
END;
$body$;

COMMENT ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) IS
  'Confirma a leitura. Com excedente físico, grava a quantidade encontrada sem receber nem movimentar.';

REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) TO authenticated;

-- Excedente já classificado não é conferência pendente para o fechamento convencional.
DO $body$
DECLARE
  v_def text := pg_get_functiondef('public.com_fechar_recebimento_importado(uuid)'::regprocedure);
  v_nova text;
BEGIN
  v_nova := pg_catalog.replace(
    v_def,
    'AND l.caixa_id IS NOT NULL
      AND l.recebimento_id IS NULL
      AND l.movimento_id IS NULL',
    'AND l.caixa_id IS NOT NULL
      AND l.quantidade_recebida IS NULL
      AND l.recebimento_id IS NULL
      AND l.movimento_id IS NULL'
  );
  v_nova := pg_catalog.replace(
    v_nova,
    'LOOP
    IF v_leitura.local_temporario IS NOT NULL THEN',
    'LOOP
    IF v_leitura.caixa_id IS NOT NULL THEN
      CONTINUE;
    END IF;
    IF v_leitura.local_temporario IS NOT NULL THEN'
  );
  IF v_nova = v_def THEN
    RAISE EXCEPTION 'Não foi possível ajustar o fechamento convencional.';
  END IF;
  EXECUTE v_nova;
END;
$body$;
