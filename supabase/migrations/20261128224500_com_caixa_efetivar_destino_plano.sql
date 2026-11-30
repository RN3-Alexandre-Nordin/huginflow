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
      SELECT DISTINCT NULLIF(l->>'local_padrao_id', '')::uuid AS local_id
      FROM pg_catalog.jsonb_array_elements(v_plano->'leituras') l
      WHERE (l->>'recebida')::numeric > 0 AND NULLIF(l->>'local_padrao_id', '') IS NOT NULL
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
          AND NULLIF(value->>'local_padrao_id', '')::uuid = v_local_mov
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
      WHEN v_modalidade = 'temporario' THEN v_plano->>'local_temporario'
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
  'Efetiva a tentativa Atlas somente se a assinatura da prévia coincidir com o plano recalculado na transação. Quantidade recebida entra no estoque com fator 1. Sem quantidade recebível, encerra a caixa e não cria recebimento.';

REVOKE ALL ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_efetivar_fechamento_caixa(uuid, uuid, text, uuid, uuid, text) TO authenticated;

