-- H05: classificacao explicita de local temporario.
-- Locais existentes permanecem temporario = false. Sem indice, sem backfill por codigo e sem alteracao de saldo.

ALTER TABLE public.cad_locais_estoque
  ADD COLUMN IF NOT EXISTS temporario boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.cad_locais_estoque.temporario IS
  'Local destinado ao armazenamento temporario de materiais. Classificacao manual; nao deriva de codigo, nome ou tipo.';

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
      WHERE l.id = p_local_id AND l.empresa_id = p_empresa;
      IF NOT FOUND THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O local temporário não pertence a esta empresa.');
      ELSIF COALESCE(v_local.ativo, false) IS NOT TRUE THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O local temporário está inativo.');
      ELSIF COALESCE(v_local.temporario, false) IS NOT TRUE THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O local informado não está classificado como temporário.');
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
COMMENT ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) IS
  'Previa e efetivacao da conferencia Atlas. Exige local temporario ativo da empresa quando a modalidade e temporario. Nao grava.';

REVOKE ALL ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
