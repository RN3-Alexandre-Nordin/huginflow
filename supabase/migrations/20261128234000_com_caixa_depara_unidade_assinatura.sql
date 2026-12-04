-- Pacote 4.3.2.2-C complemento. De-para tem prioridade sobre codigo oficial,
-- unidade do pedido comparada a unidade de estoque, codigo do local temporario
-- na assinatura da previa e totais por unidade normalizada.
-- Nao altera constraints, RLS, importador nem o motor de estoque.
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
  v_saldo numeric;
  v_restante_saldo numeric;
  v_restante_caixa numeric;
  v_fisica numeric;
  v_aceita numeric;
  v_dentro numeric;
  v_recebida numeric;
  v_ex_f numeric;
  v_ns numeric;
  v_ex_fisico_item numeric;
  v_ns_item numeric;
  v_fator numeric;
  v_um_origem text;
  v_um_destino text;
  v_local_destino uuid;
  v_mov numeric;
  v_bloqueios text[] := ARRAY[]::text[];
  v_linhas jsonb := '[]'::jsonb;
  v_leituras jsonb := '[]'::jsonb;
  v_unidades text[] := ARRAY[]::text[];
  v_sem_unidade boolean := false;
  v_unidades_distintas integer := 0;
  v_recebivel numeric := 0;
  v_excedente_total numeric := 0;
  v_ns_total numeric := 0;
  v_modalidade text;
  v_totais jsonb := '[]'::jsonb;
  v_canon jsonb;
  v_assinatura text;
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

  IF v_pedido.status IS DISTINCT FROM 'aprovado' AND v_pedido.status IS DISTINCT FROM 'recebido_parcial' THEN
    v_bloqueios := pg_catalog.array_append(v_bloqueios, 'Este pedido não está em conferência.');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_config cfg
    WHERE cfg.empresa_id = p_empresa
      AND cfg.planilha_pedido_modelo = 'atlas'
  ) THEN
    RAISE EXCEPTION 'Esta conferência de caixa só encerra quando o modelo de planilha da empresa é Atlas.';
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
           COALESCE(NULLIF(pg_catalog.btrim(s.unidade_estoque), ''), '') AS unidade_estoque,
           EXISTS (
             SELECT 1 FROM public.cad_locais_estoque loc
             WHERE loc.id = s.local_padrao_id AND loc.empresa_id = p_empresa AND COALESCE(loc.ativo, true)
           ) AS local_padrao_ativo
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

    v_saldo := v_item.quantidade_pedido - v_ja;
    IF v_saldo < 0 THEN
      v_saldo := 0;
    END IF;
    v_restante_saldo := v_saldo;
    v_restante_caixa := v_item.quantidade_caixa;
    v_aceita := 0;
    v_ex_fisico_item := 0;
    v_ns_item := 0;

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
      IF v_item.quantidade_caixa IS NULL THEN
        v_dentro := v_leitura.quantidade;
        v_ex_f := 0;
      ELSE
        v_dentro := LEAST(v_leitura.quantidade, GREATEST(v_restante_caixa, 0));
        v_ex_f := v_leitura.quantidade - v_dentro;
        v_restante_caixa := v_restante_caixa - v_dentro;
      END IF;
      v_recebida := LEAST(v_dentro, v_restante_saldo);
      IF v_recebida < 0 THEN
        v_recebida := 0;
      END IF;
      v_ns := v_dentro - v_recebida;
      v_restante_saldo := v_restante_saldo - v_recebida;
      v_aceita := v_aceita + v_recebida;
      v_ex_fisico_item := v_ex_fisico_item + v_ex_f;
      v_ns_item := v_ns_item + v_ns;
      v_leituras := v_leituras || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', v_leitura.id,
        'pedido_item_id', v_item.pedido_item_id,
        'sku_id', v_item.sku_id,
        'codigo', v_item.codigo,
        'quantidade', v_leitura.quantidade,
        'recebida', v_recebida,
        'excedente', v_ex_f + v_ns,
        'excedente_fisico', v_ex_f,
        'nao_recebida_saldo', v_ns,
        'local_padrao_id', v_item.local_padrao_id,
        'unidade', v_item.unidade,
        'unidade_estoque', NULLIF(v_item.unidade_estoque, '')
      ));
    END LOOP;

    v_fator := NULL;
    v_um_origem := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_item.unidade, '')));
    v_um_destino := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_item.unidade_estoque, '')));
    v_local_destino := NULL;
    v_mov := NULL;

    IF v_um_origem <> '' AND v_um_destino <> '' AND v_um_origem IS DISTINCT FROM v_um_destino
       AND (v_fisica > 0 OR v_aceita > 0) THEN
      v_bloqueios := pg_catalog.array_append(v_bloqueios, 'A unidade do pedido do SKU ' || v_item.codigo || ' não coincide com a unidade de estoque.');
    END IF;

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
        IF v_item.local_padrao_id IS NULL OR v_item.local_padrao_ativo IS NOT TRUE THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem local padrão desta empresa.');
        ELSE
          v_local_destino := v_item.local_padrao_id;
        END IF;
        IF v_um_destino = '' THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem unidade de estoque.');
        ELSE
          v_fator := 1;
          v_mov := v_aceita;
        END IF;
      ELSIF p_modalidade = 'temporario' THEN
        v_mov := 0;
        IF v_um_destino = '' THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem unidade de estoque.');
        ELSE
          v_fator := 1;
        END IF;
      END IF;
      IF v_um_destino = '' THEN
        v_sem_unidade := true;
      ELSE
        v_unidades := pg_catalog.array_append(v_unidades, v_um_destino);
      END IF;
      v_recebivel := v_recebivel + v_aceita;
    ELSIF v_ex_fisico_item > 0 OR v_ns_item > 0 OR v_item.quantidade_caixa IS NOT NULL THEN
      IF v_um_destino = '' THEN
        v_sem_unidade := true;
      ELSE
        v_unidades := pg_catalog.array_append(v_unidades, v_um_destino);
      END IF;
    END IF;

    v_excedente_total := v_excedente_total + v_ex_fisico_item;
    v_ns_total := v_ns_total + v_ns_item;

    v_linhas := v_linhas || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'pedido_item_id', v_item.pedido_item_id,
      'sku_id', v_item.sku_id,
      'sku', v_item.codigo,
      'descricao', v_item.descricao,
      'quantidade_fisica', v_fisica,
      'quantidade_prevista', v_item.quantidade_caixa,
      'saldo_comercial', v_saldo,
      'quantidade', v_aceita,
      'quantidade_excedente', v_ex_fisico_item,
      'quantidade_nao_recebida_saldo', v_ns_item,
      'quantidade_faltante', CASE
        WHEN v_item.quantidade_caixa IS NULL THEN NULL
        ELSE GREATEST(v_item.quantidade_caixa - v_fisica, 0)
      END,
      'unidade_compra', NULLIF(v_item.unidade, ''),
      'unidade_estoque', NULLIF(v_item.unidade_estoque, ''),
      'quantidade_unidade', 'estoque',
      'fator_conversao', v_fator,
      'quantidade_movimentar', v_mov,
      'local_destino_id', v_local_destino,
      'local_padrao_ativo', v_item.local_padrao_ativo,
      'ativo', v_item.ativo,
      'controla_lote', v_item.controla_lote,
      'controla_serie', v_item.controla_serie,
      'local_codigo', CASE
        WHEN v_aceita <= 0 OR p_modalidade IS DISTINCT FROM 'padrao' THEN NULL
        ELSE (SELECT loc.codigo FROM public.cad_locais_estoque loc WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = p_empresa)
      END,
      'local_nome', CASE
        WHEN v_aceita <= 0 OR p_modalidade IS DISTINCT FROM 'padrao' THEN NULL
        ELSE (SELECT loc.nome FROM public.cad_locais_estoque loc WHERE loc.id = v_item.local_padrao_id AND loc.empresa_id = p_empresa)
      END
    ));
  END LOOP;

  v_modalidade := p_modalidade;
  IF v_recebivel <= 0 THEN
    v_modalidade := 'nenhum';
    v_linhas := (
      SELECT COALESCE(pg_catalog.jsonb_agg(
        linha || pg_catalog.jsonb_build_object('quantidade_movimentar', NULL, 'local_destino_id', NULL, 'fator_conversao', NULL)
        ORDER BY linha->>'pedido_item_id'
      ), '[]'::jsonb)
      FROM pg_catalog.jsonb_array_elements(v_linhas) linha
    );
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
          SELECT COALESCE(pg_catalog.jsonb_agg(
            linha || pg_catalog.jsonb_build_object(
              'local_codigo', v_local.codigo,
              'local_nome', v_local.nome,
              'quantidade_movimentar', CASE WHEN (linha->>'quantidade')::numeric > 0 THEN 0 ELSE NULL END,
              'local_destino_id', NULL
            )
            ORDER BY linha->>'pedido_item_id'
          ), '[]'::jsonb)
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

  v_totais := COALESCE((
    SELECT pg_catalog.jsonb_agg(tot ORDER BY tot->>'unidade')
    FROM (
      SELECT pg_catalog.jsonb_build_object(
        'unidade', unidade,
        'quantidade_fisica', pg_catalog.sum(fisica),
        'quantidade_recebivel', pg_catalog.sum(recebivel),
        'quantidade_excedente', pg_catalog.sum(excedente),
        'quantidade_nao_recebida_saldo', pg_catalog.sum(nao_saldo),
        'quantidade_faltante', CASE WHEN pg_catalog.bool_or(faltante IS NULL) THEN NULL ELSE pg_catalog.sum(faltante) END,
        'quantidade_movimentar', CASE WHEN pg_catalog.bool_or(movimentar IS NULL AND recebivel > 0) THEN NULL ELSE pg_catalog.sum(movimentar) END
      ) AS tot
      FROM (
        SELECT NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(linha->>'unidade_estoque', ''))), '') AS unidade,
               (linha->>'quantidade_fisica')::numeric AS fisica,
               (linha->>'quantidade')::numeric AS recebivel,
               (linha->>'quantidade_excedente')::numeric AS excedente,
               (linha->>'quantidade_nao_recebida_saldo')::numeric AS nao_saldo,
               CASE WHEN linha->'quantidade_faltante' = 'null'::jsonb THEN NULL ELSE (linha->>'quantidade_faltante')::numeric END AS faltante,
               CASE WHEN linha->'quantidade_movimentar' = 'null'::jsonb THEN NULL ELSE (linha->>'quantidade_movimentar')::numeric END AS movimentar
        FROM pg_catalog.jsonb_array_elements(v_linhas) linha
      ) partes
      GROUP BY unidade
    ) grupos
  ), '[]'::jsonb);

  v_canon := pg_catalog.jsonb_build_object(
    'versao', 1,
    'empresa_id', p_empresa,
    'pedido_id', v_pedido.id,
    'pedido_status', v_pedido.status,
    'fornecedor_id', v_pedido.fornecedor_id,
    'caixa_id', v_caixa.id,
    'tentativa_id', v_fechamento.id,
    'assinatura_conferencia', v_fechamento.assinatura,
    'modalidade', v_modalidade,
    'local_id', CASE WHEN v_modalidade = 'temporario' THEN v_local.id ELSE NULL END,
    'local_temporario_codigo', CASE WHEN v_modalidade = 'temporario' THEN v_local.codigo ELSE NULL END,
    'itens', COALESCE((
      SELECT pg_catalog.jsonb_agg(item ORDER BY item->>'pedido_item_id')
      FROM (
        SELECT pg_catalog.jsonb_build_object(
          'pedido_item_id', linha->>'pedido_item_id',
          'sku_id', linha->>'sku_id',
          'unidade_estoque', linha->>'unidade_estoque',
          'unidade_pedido', linha->>'unidade_compra',
          'quantidade_fisica', linha->'quantidade_fisica',
          'quantidade_prevista', linha->'quantidade_prevista',
          'saldo_comercial', linha->'saldo_comercial',
          'quantidade_recebivel', linha->'quantidade',
          'quantidade_excedente', linha->'quantidade_excedente',
          'quantidade_nao_recebida_saldo', linha->'quantidade_nao_recebida_saldo',
          'quantidade_faltante', linha->'quantidade_faltante',
          'local_destino_id', linha->>'local_destino_id',
          'local_padrao_ativo', linha->'local_padrao_ativo',
          'quantidade_movimentar', linha->'quantidade_movimentar',
          'ativo', linha->'ativo',
          'controla_lote', linha->'controla_lote',
          'controla_serie', linha->'controla_serie',
          'fator_conversao', linha->'fator_conversao'
        ) AS item
        FROM pg_catalog.jsonb_array_elements(v_linhas) linha
      ) itens
    ), '[]'::jsonb),
    'leituras', COALESCE((
      SELECT pg_catalog.jsonb_agg(leitura ORDER BY leitura->>'id')
      FROM (
        SELECT pg_catalog.jsonb_build_object(
          'id', l->>'id',
          'pedido_item_id', l->>'pedido_item_id',
          'quantidade', l->'quantidade',
          'recebida', l->'recebida',
          'excedente_fisico', l->'excedente_fisico',
          'nao_recebida_saldo', l->'nao_recebida_saldo',
          'unidade_estoque', l->>'unidade_estoque'
        ) AS leitura
        FROM pg_catalog.jsonb_array_elements(v_leituras) l
      ) leituras
    ), '[]'::jsonb)
  );
  v_assinatura := pg_catalog.encode(extensions.digest(v_canon::text, 'sha256'), 'hex');

  RETURN pg_catalog.jsonb_build_object(
    'pedido', v_pedido.numero,
    'pedido_id', v_pedido.id,
    'caixa', v_caixa.codigo,
    'tentativa_id', v_fechamento.id,
    'assinatura', v_fechamento.assinatura,
    'assinatura_previa', v_assinatura,
    'modalidade', v_modalidade,
    'local_temporario', CASE WHEN v_modalidade = 'temporario' THEN v_local.codigo ELSE NULL END,
    'local_id', CASE WHEN v_modalidade = 'temporario' THEN v_local.id ELSE NULL END,
    'quantidade_recebivel', CASE WHEN v_sem_unidade OR v_unidades_distintas > 1 THEN NULL ELSE v_recebivel END,
    'quantidade_recebivel_itens', v_recebivel,
    'excedente_nao_recebido', CASE WHEN v_sem_unidade OR v_unidades_distintas > 1 THEN NULL ELSE v_excedente_total END,
    'quantidade_nao_recebida_saldo', CASE WHEN v_sem_unidade OR v_unidades_distintas > 1 THEN NULL ELSE v_ns_total END,
    'totais', v_totais,
    'linhas', v_linhas,
    'leituras', v_leituras,
    'bloqueios', pg_catalog.to_jsonb(v_bloqueios),
    'divergencias', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'tipo', fi.tipo, 'diferenca', fi.diferenca, 'codigo', fi.codigo_lido,
        'quantidade_prevista', fi.quantidade_prevista, 'quantidade_encontrada', fi.quantidade_encontrada
      ) ORDER BY fi.id)
      FROM public.com_caixa_fechamento_itens fi
      WHERE v_fechamento.id IS NOT NULL AND fi.fechamento_id = v_fechamento.id AND fi.empresa_id = p_empresa
    ), '[]'::jsonb)
  );
END;
$body$;

CREATE OR REPLACE FUNCTION public.com_confirmar_leitura_caixa_importada(p_pedido_id uuid, p_caixa_id uuid, p_pedido_item_id uuid, p_codigo_lido text, p_quantidade numeric, p_requisicao_id uuid, p_aprender boolean, p_codigos_ocr text[], p_origem text,
  p_excedente_fisico boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $body$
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
  v_prevista numeric;
  v_prevista_pedido numeric;
  v_conferida_caixa numeric;
  v_conferida_pedido numeric;
  v_recebida_fora numeric;
  v_saldos jsonb;
  v_origem text;
  v_aprender boolean;
  v_oficial boolean;
  v_oficial_outro boolean;
  v_constraint text;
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
    v_saldos := public.com_conferencia_caixa_indicadores(v_empresa, p_caixa_id, v_leitura.pedido_item_id);
  RETURN (pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'leitura_id', v_leitura.id,
      'codigo_lido', v_leitura.codigo_lido,
      'codigo_sku', v_sku_codigo,
      'descricao', v_descricao,
      'quantidade', v_leitura.quantidade,
      'created_at', v_leitura.created_at
    ) || v_saldos);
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
    AND c.empresa_id = v_empresa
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
  WHERE i.id = p_pedido_item_id
    AND i.empresa_id = v_empresa;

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

  v_aprender := COALESCE(p_aprender, false);

  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) > 1 THEN
    RAISE EXCEPTION 'O código corresponde a mais de um SKU deste fornecedor.';
  END IF;
  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1
     AND v_skus[1] IS DISTINCT FROM v_sku THEN
    RAISE EXCEPTION 'Este código já está associado a outro SKU deste fornecedor.';
  END IF;

  IF COALESCE(pg_catalog.array_length(v_skus, 1), 0) = 1 AND v_skus[1] = v_sku THEN
    v_aprender := false;
    v_origem := 'alternativo';
  ELSE
  SELECT EXISTS (
    SELECT 1
    FROM public.cad_skus s
    WHERE s.id = v_sku
      AND s.empresa_id = v_empresa
      AND COALESCE(s.ativo, true)
      AND (
        public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
        OR (
          NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
          AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
        )
      )
  ) INTO v_oficial;

  SELECT EXISTS (
    SELECT 1
    FROM public.cad_skus s
    WHERE s.empresa_id = v_empresa
      AND COALESCE(s.ativo, true)
      AND s.id IS DISTINCT FROM v_sku
      AND (
        public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
        OR (
          NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
          AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
        )
      )
  ) INTO v_oficial_outro;

  IF v_oficial AND v_oficial_outro THEN
    RAISE EXCEPTION 'O código corresponde a mais de um SKU oficial.';
  END IF;
  IF v_oficial_outro AND NOT v_oficial THEN
    RAISE EXCEPTION 'Este código é o código oficial de outro SKU.';
  END IF;

  IF v_oficial AND NOT v_oficial_outro THEN
    v_aprender := false;
    v_origem := 'sku';
  ELSIF v_aprender AND COALESCE(p_origem, '') = 'manual' THEN
    v_origem := 'manual';
  ELSIF v_aprender THEN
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
    v_origem := 'ocr';
  ELSE
    RAISE EXCEPTION 'O código não identifica o SKU desta caixa.';
  END IF;
  END IF;


  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':pedido-item:' || p_pedido_item_id::text)
  );

  SELECT ci.quantidade
    INTO v_prevista
  FROM public.com_caixa_itens ci
  WHERE ci.caixa_id = p_caixa_id
    AND ci.empresa_id = v_empresa
    AND ci.pedido_item_id = p_pedido_item_id
  FOR UPDATE;

  SELECT i.quantidade
    INTO v_prevista_pedido
  FROM public.com_pedido_itens i
  WHERE i.id = p_pedido_item_id
    AND i.empresa_id = v_empresa
  FOR UPDATE;

  SELECT COALESCE(SUM(l.quantidade), 0)
    INTO v_conferida_caixa
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.caixa_id = p_caixa_id
    AND l.pedido_item_id = p_pedido_item_id;

  SELECT COALESCE(SUM(l.quantidade), 0)
    INTO v_conferida_pedido
  FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa
    AND l.pedido_item_id = p_pedido_item_id;

  SELECT COALESCE(SUM(ri.quantidade), 0)
    INTO v_recebida_fora
  FROM public.com_recebimento_itens ri
  WHERE ri.empresa_id = v_empresa
    AND ri.pedido_item_id = p_pedido_item_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = ri.empresa_id
        AND l.recebimento_id = ri.recebimento_id
        AND l.pedido_item_id = ri.pedido_item_id
    );

  IF COALESCE(p_excedente_fisico, false) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.com_config cfg
      WHERE cfg.empresa_id = v_empresa
        AND cfg.planilha_pedido_modelo = 'atlas'
    ) THEN
      RAISE EXCEPTION 'O registro de excedente físico só é permitido quando o modelo de planilha da empresa é Atlas.';
    END IF;
  ELSE
    IF v_prevista IS NOT NULL AND v_conferida_caixa + p_quantidade > v_prevista THEN
      RAISE EXCEPTION 'A quantidade supera o saldo pendente desta caixa.';
    END IF;
    IF v_prevista_pedido IS NOT NULL AND v_conferida_pedido + v_recebida_fora + p_quantidade > v_prevista_pedido THEN
      RAISE EXCEPTION 'A quantidade supera o saldo do item no pedido.';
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
    NULL, v_usuario, v_origem
  ) RETURNING * INTO v_leitura;

  IF v_aprender THEN
    v_aprendeu := public.com_aprender_codigo_importado(p_pedido_id, p_pedido_item_id, v_lido);
    IF COALESCE(v_aprendeu->>'ok', '') IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'Não foi possível aprender o código lido.';
    END IF;
  END IF;

  v_saldos := public.com_conferencia_caixa_indicadores(v_empresa, p_caixa_id, v_leitura.pedido_item_id);
  RETURN (pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'leitura_id', v_leitura.id,
    'codigo_lido', v_leitura.codigo_lido,
    'codigo_sku', v_sku_codigo,
    'descricao', v_descricao,
    'quantidade', v_leitura.quantidade,
    'created_at', v_leitura.created_at,
    'depara', COALESCE(v_aprendeu->>'status', '')
    ) || v_saldos);
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IN ('cad_sku_depara_pessoa_codigo_uq', 'cad_sku_depara_sku_pessoa_uq') THEN
      RAISE EXCEPTION 'Não foi possível criar a associação: o código ou o SKU já possui vínculo deste fornecedor.';
    END IF;
    IF v_constraint IS DISTINCT FROM 'com_importado_leituras_requisicao_uq' THEN
      RAISE;
    END IF;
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
    v_saldos := public.com_conferencia_caixa_indicadores(v_empresa, p_caixa_id, v_leitura.pedido_item_id);
  RETURN (pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'leitura_id', v_leitura.id,
      'codigo_lido', v_leitura.codigo_lido,
      'codigo_sku', v_sku_codigo,
      'descricao', v_descricao,
      'quantidade', v_leitura.quantidade,
      'created_at', v_leitura.created_at
    ) || v_saldos);
END;
$body$;

COMMENT ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) IS
  'Previa e efetivacao da conferencia Atlas. Exige planilha_pedido_modelo = atlas. Quantidade ja e a unidade de estoque; fator 1. Assinatura da previa em SHA-256 inclui o codigo efetivo do local temporario. Nao grava.';

REVOKE ALL ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) IS
  'Confirma a leitura fisica. De-para ativo e inequivoco tem prioridade sobre codigo oficial e codigo de barras. Com p_excedente_fisico e modelo Atlas, grava a quantidade encontrada sem receber, lotear ou movimentar.';

REVOKE ALL ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_confirmar_leitura_caixa_importada(uuid, uuid, uuid, text, numeric, uuid, boolean, text[], text, boolean) TO authenticated;
