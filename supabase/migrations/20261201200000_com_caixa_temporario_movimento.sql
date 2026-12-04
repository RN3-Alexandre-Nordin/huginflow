-- H08-C: recebimento temporario com entrada fisica da quantidade comercial aceita.
-- Nao reescreve leituras historicas. Nao altera est_registrar_movimento_atomico nem o atendimento de requisicao.

COMMENT ON COLUMN public.com_importado_leituras.local_temporario IS
  'Codigo do local no momento do recebimento temporario. Congela a modalidade mesmo se o local for reclassificado. Com movimento fisico, local_id aponta o cadastro; sem movimento, o texto sozinho identifica o historico anterior.';

ALTER TABLE public.com_importado_leituras
  DROP CONSTRAINT IF EXISTS com_importado_leituras_destino_check;

-- Quatro estados, sem reescrever leituras existentes:
-- local definitivo; temporário histórico ou convencional; ambos só no recebimento
-- por caixa (movimento pode ser vinculado depois, na mesma transação); leitura de
-- caixa ainda sem alocação.
ALTER TABLE public.com_importado_leituras
  ADD CONSTRAINT com_importado_leituras_destino_check CHECK (
    (
      local_id IS NOT NULL
      AND local_temporario IS NULL
    )
    OR (
      local_id IS NULL
      AND local_temporario IS NOT NULL
    )
    OR (
      local_id IS NOT NULL
      AND local_temporario IS NOT NULL
      AND caixa_id IS NOT NULL
      AND recebimento_id IS NOT NULL
      AND quantidade_recebida IS NOT NULL
      AND quantidade_recebida > 0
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
        IF v_item.controla_lote THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' exige lote e esta conferência não informa o lote.');
        END IF;
        IF v_item.controla_serie THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' exige série e esta conferência não informa a série.');
        END IF;
        v_mov := NULL;
        IF v_um_destino = '' THEN
          v_bloqueios := pg_catalog.array_append(v_bloqueios, 'O SKU ' || v_item.codigo || ' não tem unidade de estoque.');
        ELSE
          v_fator := 1;
          v_mov := v_aceita;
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
              'quantidade_movimentar', CASE
                WHEN (linha->>'quantidade')::numeric > 0 AND linha->>'fator_conversao' = '1' THEN (linha->>'quantidade')::numeric
                ELSE NULL
              END,
              'local_destino_id', CASE
                WHEN (linha->>'quantidade')::numeric > 0 AND linha->>'fator_conversao' = '1' THEN v_local.id::text
                ELSE NULL
              END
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
    'versao', 2,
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
  'Previa Atlas versao 2. No temporario, local ativo da empresa recebe a quantidade comercial aceita. A assinatura inclui destino e quantidade a movimentar. Nao grava.';

REVOKE ALL ON FUNCTION public.com_caixa_plano_fechamento(uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;


-- Corrige a efetivação para movimentar o local padrão gravado no plano, não um campo ausente da leitura.
CREATE OR REPLACE FUNCTION public.com_efetivar_fechamento_caixa(
  p_caixa_id uuid,
  p_tentativa_id uuid,
  p_modalidade text,
  p_local_id uuid,
  p_requisicao_id uuid,
  p_assinatura_previa text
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
  v_doc text;
  v_lote uuid;
  v_numero text;
  v_linha integer;
  v_local_mov uuid;
  v_qtd_estoque numeric;
  v_sku uuid;
  v_um text;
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
  IF p_assinatura_previa IS NULL OR pg_catalog.btrim(p_assinatura_previa) = '' THEN
    RAISE EXCEPTION 'Informe a assinatura da prévia.';
  END IF;
  IF p_modalidade IS DISTINCT FROM 'padrao'
     AND p_modalidade IS DISTINCT FROM 'temporario'
     AND p_modalidade IS DISTINCT FROM 'nenhum' THEN
    RAISE EXCEPTION 'Escolha os locais padrão ou um local temporário.';
  END IF;
  IF p_modalidade = 'temporario' AND p_local_id IS NULL THEN
    RAISE EXCEPTION 'Escolha o local temporário.';
  END IF;
  IF p_modalidade IS DISTINCT FROM 'temporario' AND p_local_id IS NOT NULL THEN
    RAISE EXCEPTION 'Esta modalidade não aceita local explícito.';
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
       OR v_anterior.local_id IS DISTINCT FROM p_local_id
       OR v_anterior.assinatura_previa IS DISTINCT FROM p_assinatura_previa THEN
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

  PERFORM 1
  FROM public.com_pedido_itens i
  WHERE i.empresa_id = v_empresa AND i.pedido_id = v_pedido.id
  ORDER BY i.id
  FOR UPDATE;

  PERFORM 1
  FROM public.cad_skus s
  WHERE s.empresa_id = v_empresa
    AND s.id IN (
      SELECT i.sku_id
      FROM public.com_caixa_itens ci
      JOIN public.com_pedido_itens i
        ON i.id = ci.pedido_item_id AND i.empresa_id = ci.empresa_id
      WHERE ci.empresa_id = v_empresa AND ci.caixa_id = p_caixa_id
    )
  ORDER BY s.id
  FOR UPDATE;

  PERFORM 1
  FROM public.cad_locais_estoque loc
  WHERE loc.empresa_id = v_empresa
    AND (
      loc.id = p_local_id
      OR loc.id IN (
        SELECT s.local_padrao_id
        FROM public.com_caixa_itens ci
        JOIN public.com_pedido_itens i
          ON i.id = ci.pedido_item_id AND i.empresa_id = ci.empresa_id
        JOIN public.cad_skus s
          ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
        WHERE ci.empresa_id = v_empresa AND ci.caixa_id = p_caixa_id AND s.local_padrao_id IS NOT NULL
      )
    )
  ORDER BY loc.id
  FOR UPDATE;

  PERFORM 1
  FROM public.com_config cfg
  WHERE cfg.empresa_id = v_empresa
  FOR UPDATE;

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

  IF v_plano->>'assinatura_previa' IS DISTINCT FROM p_assinatura_previa
     OR v_modalidade IS DISTINCT FROM p_modalidade
     OR v_local_id IS DISTINCT FROM p_local_id THEN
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
    SELECT value
    FROM pg_catalog.jsonb_array_elements(v_plano->'leituras') AS t(value)
    ORDER BY (value->>'id')
  LOOP
    UPDATE public.com_importado_leituras l
    SET quantidade_recebida = (v_leitura->>'recebida')::numeric,
        quantidade_excedente = (v_leitura->>'excedente')::numeric,
        recebimento_id = CASE WHEN (v_leitura->>'recebida')::numeric > 0 THEN v_rec ELSE NULL END,
        local_id = CASE
          WHEN (v_leitura->>'recebida')::numeric <= 0 THEN NULL
          WHEN v_modalidade = 'padrao' THEN NULLIF(v_leitura->>'local_padrao_id', '')::uuid
          WHEN v_modalidade = 'temporario' THEN v_local_id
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

  IF v_modalidade IN ('padrao', 'temporario') AND v_recebivel > 0 THEN
    v_doc := COALESCE(NULLIF(pg_catalog.btrim(v_pedido.codigo_fornecedor), ''), v_pedido.numero);
    FOR v_local_mov IN
      SELECT DISTINCT CASE
        WHEN v_modalidade = 'temporario' THEN v_local_id
        ELSE NULLIF(l->>'local_padrao_id', '')::uuid
      END AS local_id
      FROM pg_catalog.jsonb_array_elements(v_plano->'leituras') l
      WHERE (l->>'recebida')::numeric > 0
        AND CASE
          WHEN v_modalidade = 'temporario' THEN v_local_id
          ELSE NULLIF(l->>'local_padrao_id', '')::uuid
        END IS NOT NULL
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
        SELECT value
        FROM pg_catalog.jsonb_array_elements(v_plano->'leituras') AS t(value)
        WHERE (value->>'recebida')::numeric > 0
          AND CASE
            WHEN v_modalidade = 'temporario' THEN v_local_id
            ELSE NULLIF(value->>'local_padrao_id', '')::uuid
          END = v_local_mov
        ORDER BY value->>'id'
      LOOP
        v_sku := (v_leitura->>'sku_id')::uuid;
        v_um := NULLIF(pg_catalog.btrim(COALESCE(v_leitura->>'unidade_estoque', '')), '');
        v_qtd_estoque := (v_leitura->>'recebida')::numeric;
        IF v_um IS NULL OR v_qtd_estoque IS NULL OR v_qtd_estoque <= 0 THEN
          RAISE EXCEPTION 'O SKU não tem unidade de estoque. O fechamento foi cancelado.';
        END IF;
        v_linha := v_linha + 1;
        INSERT INTO public.est_entrada_itens (
          empresa_id, lote_id, linha, sku_id, unidade_origem, quantidade_origem,
          unidade_estoque, quantidade_estoque, fator_conversao, status
        ) VALUES (
          v_empresa, v_lote, v_linha, v_sku, v_um, v_qtd_estoque,
          v_um, v_qtd_estoque, 1, 'ok'
        ) RETURNING id INTO v_item_entrada;

        v_res := public.est_registrar_movimento_atomico(
          p_empresa_id => v_empresa,
          p_tipo => 'entrada',
          p_sku_id => v_sku,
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
        WHERE id = (v_leitura->>'id')::uuid AND empresa_id = v_empresa AND movimento_id IS NULL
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
    ORDER BY i.id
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
      WHEN v_modalidade = 'temporario' THEN (v_plano->>'local_temporario') || ' (temporário)'
      WHEN v_modalidade = 'padrao' THEN 'locais padrão'
      ELSE NULL
    END,
    'quantidade_recebida', v_plano->'quantidade_recebivel',
    'excedente_nao_recebido', v_plano->'excedente_nao_recebido',
    'quantidade_nao_recebida_saldo', v_plano->'quantidade_nao_recebida_saldo',
    'totais', v_plano->'totais',
    'sem_recebimento', v_rec IS NULL,
    'entradas', pg_catalog.to_jsonb(v_entradas),
    'movimentos', v_moveu
  );

  INSERT INTO public.com_caixa_efetivacoes (
    empresa_id, requisicao_id, caixa_id, fechamento_id, modalidade, local_id,
    assinatura, assinatura_previa, recebimento_id, resultado
  ) VALUES (
    v_empresa, p_requisicao_id, v_caixa.id, p_tentativa_id, v_modalidade, v_local_id,
    v_plano->>'assinatura', p_assinatura_previa, v_rec, v_resultado
  );

  RETURN v_resultado;
END;
$body$;

COMMENT ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) IS
  'Efetiva a tentativa Atlas se a assinatura da previa versao 2 coincidir. Padrao e temporario entram no estoque pela quantidade comercial aceita, fator 1, via est_registrar_movimento_atomico. Sem quantidade recebivel, encerra a caixa e nao cria recebimento nem movimento.';

REVOKE ALL ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) TO authenticated;


CREATE OR REPLACE VIEW public.com_vw_pedido_historico_recebimentos
WITH (security_invoker = true) AS
SELECT
  base.empresa_id,
  base.pedido_id,
  base.pedido_item_id,
  base.recebimento_id,
  base.recebimento_item_id,
  base.sku_id,
  base.sku_codigo,
  base.descricao,
  base.unidade,
  base.efetivado_em,
  base.usuario_id,
  base.usuario_nome,
  base.observacao,
  base.quantidade_pedido_atual,
  base.quantidade_evento,
  base.quantidade_acumulada,
  (base.quantidade_pedido_atual - base.quantidade_acumulada) AS quantidade_pendente_apos,
  base.divergencia_quantidade,
  base.divergencia_preco,
  ops.caixas,
  ops.destinos,
  ops.quantidade_fisica
FROM (
  SELECT
    ri.empresa_id,
    r.pedido_id,
    ri.pedido_item_id,
    ri.recebimento_id,
    ri.id AS recebimento_item_id,
    i.sku_id,
    s.codigo AS sku_codigo,
    i.descricao,
    i.unidade,
    r.created_at AS efetivado_em,
    r.usuario_id,
    u.nome_completo AS usuario_nome,
    r.observacao,
    i.quantidade AS quantidade_pedido_atual,
    ri.quantidade AS quantidade_evento,
    ri.divergencia_quantidade,
    ri.divergencia_preco,
    SUM(ri.quantidade) OVER (
      PARTITION BY ri.empresa_id, ri.pedido_item_id
      ORDER BY r.created_at ASC, ri.id ASC
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS quantidade_acumulada
  FROM public.com_recebimento_itens ri
  JOIN public.com_recebimentos r
    ON r.id = ri.recebimento_id
   AND r.empresa_id = ri.empresa_id
  JOIN public.com_pedido_itens i
    ON i.id = ri.pedido_item_id
   AND i.empresa_id = ri.empresa_id
   AND i.pedido_id = r.pedido_id
  LEFT JOIN public.cad_skus s
    ON s.id = i.sku_id
   AND s.empresa_id = i.empresa_id
  LEFT JOIN public.usuarios u
    ON u.id = r.usuario_id
   AND u.empresa_id = r.empresa_id
  WHERE ri.empresa_id = public.current_user_empresa_id()
    AND public.check_permission('compras_pedidos', 'view')
) base
LEFT JOIN LATERAL (
  SELECT
    (
      SELECT SUM(l.quantidade)
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = base.empresa_id
        AND l.recebimento_id = base.recebimento_id
        AND l.pedido_item_id = base.pedido_item_id
        AND l.quantidade_recebida IS NOT NULL
    ) AS quantidade_fisica,
    (
      SELECT COALESCE(
        jsonb_agg(jsonb_build_object('id', x.id, 'codigo', x.codigo) ORDER BY x.codigo),
        '[]'::jsonb
      )
      FROM (
        SELECT DISTINCT c.id, c.codigo
        FROM public.com_importado_leituras l
        JOIN public.com_caixas c
          ON c.id = l.caixa_id
         AND c.empresa_id = l.empresa_id
        WHERE l.empresa_id = base.empresa_id
          AND l.recebimento_id = base.recebimento_id
          AND l.pedido_item_id = base.pedido_item_id
          AND l.quantidade_recebida IS NOT NULL
      ) x
    ) AS caixas,
    (
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'local_id', y.local_id,
            'nome', y.nome,
            'temporario', (y.local_temporario IS NOT NULL),
            'codigo_temporario', y.local_temporario,
            'movimentou', y.movimentou,
            'quantidade_movimentada', y.quantidade_movimentada,
            'unidade_estoque', y.unidade_estoque
          )
          ORDER BY y.nome, y.local_temporario
        ),
        '[]'::jsonb
      )
      FROM (
        SELECT
          grp.local_id,
          grp.nome,
          grp.local_temporario,
          grp.movimentou,
          CASE
            WHEN grp.movimentou IS NOT TRUE OR grp.quantidade_indisponivel THEN NULL
            ELSE (
              SELECT pg_catalog.sum(mov.quantidade)
              FROM (
                SELECT DISTINCT m.id, m.quantidade
                FROM public.com_importado_leituras l2
                JOIN public.est_movimentos m
                  ON m.id = l2.movimento_id
                 AND m.empresa_id = l2.empresa_id
                 AND m.sku_id = base.sku_id
                 AND (l2.local_id IS NULL OR m.local_id = l2.local_id)
                JOIN public.cad_skus s
                  ON s.id = m.sku_id
                 AND s.empresa_id = m.empresa_id
                 AND NULLIF(pg_catalog.btrim(s.unidade_estoque), '') IS NOT NULL
                WHERE l2.empresa_id = base.empresa_id
                  AND l2.recebimento_id = base.recebimento_id
                  AND l2.pedido_item_id = base.pedido_item_id
                  AND l2.quantidade_recebida IS NOT NULL
                  AND l2.local_id IS NOT DISTINCT FROM grp.local_id
                  AND l2.local_temporario IS NOT DISTINCT FROM grp.local_temporario
              ) mov
            )
          END AS quantidade_movimentada,
          CASE
            WHEN grp.movimentou IS NOT TRUE OR grp.quantidade_indisponivel THEN NULL
            ELSE grp.unidade_estoque
          END AS unidade_estoque
        FROM (
          SELECT
            l.local_id,
            loc.nome,
            l.local_temporario,
            pg_catalog.bool_or(l.movimento_id IS NOT NULL) AS movimentou,
            pg_catalog.bool_or(
              l.movimento_id IS NOT NULL
              AND (
                mov.id IS NULL
                OR mov.sku_id IS DISTINCT FROM base.sku_id
                OR NULLIF(pg_catalog.btrim(mov.unidade_estoque), '') IS NULL
                OR (l.local_id IS NOT NULL AND mov.local_id IS DISTINCT FROM l.local_id)
              )
            ) OR pg_catalog.count(DISTINCT NULLIF(pg_catalog.btrim(mov.unidade_estoque), '')) FILTER (WHERE mov.id IS NOT NULL) > 1
              AS quantidade_indisponivel,
            MIN(NULLIF(pg_catalog.btrim(mov.unidade_estoque), '')) FILTER (WHERE mov.id IS NOT NULL) AS unidade_estoque
          FROM public.com_importado_leituras l
          LEFT JOIN public.cad_locais_estoque loc
            ON loc.id = l.local_id
           AND loc.empresa_id = l.empresa_id
          LEFT JOIN LATERAL (
            SELECT m.id, m.quantidade, m.local_id, m.sku_id, s.unidade_estoque
            FROM public.est_movimentos m
            LEFT JOIN public.cad_skus s
              ON s.id = m.sku_id
             AND s.empresa_id = m.empresa_id
            WHERE l.movimento_id IS NOT NULL
              AND m.id = l.movimento_id
              AND m.empresa_id = l.empresa_id
          ) mov ON true
          WHERE l.empresa_id = base.empresa_id
            AND l.recebimento_id = base.recebimento_id
            AND l.pedido_item_id = base.pedido_item_id
            AND l.quantidade_recebida IS NOT NULL
          GROUP BY l.local_id, loc.nome, l.local_temporario
        ) grp
      ) y
    ) AS destinos
) ops ON true;

COMMENT ON VIEW public.com_vw_pedido_historico_recebimentos IS
  'Uma linha por com_recebimento_itens. movimentou distingue entrada, historico sem movimento e vinculo oculto por RLS. quantidade_movimentada soma est_movimentos visiveis na unidade de estoque do SKU, sem usar a quantidade comercial. security_invoker.';

REVOKE ALL ON public.com_vw_pedido_historico_recebimentos FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.com_vw_pedido_historico_recebimentos TO authenticated;
