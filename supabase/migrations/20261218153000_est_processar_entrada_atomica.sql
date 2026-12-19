-- Efetivação atômica da entrada por XML NF-e.
-- Não altera est_registrar_movimento_atomico, RLS, entradas manuais, planilha ou compras.
-- A RPC revalida fornecedor, local, SKU, de-para, conversão, lote, validade e série.
-- Qualquer falha, inclusive retorno sem movimento confirmado, desfaz a transação.
-- Numeração ENT- permanece no trigger BEFORE INSERT de est_entrada_lotes.

CREATE UNIQUE INDEX IF NOT EXISTS est_entrada_lotes_empresa_nfe_chave_uq
  ON public.est_entrada_lotes (empresa_id, nfe_chave)
  WHERE nfe_chave IS NOT NULL
    AND status IN ('processando', 'concluido', 'parcial');

COMMENT ON INDEX public.est_entrada_lotes_empresa_nfe_chave_uq IS
  'Uma NF-e em processamento ou efetivada por empresa. Lotes com erro ou rascunho podem ser refeitos.';

CREATE OR REPLACE FUNCTION public.est_entrada_exigir_acesso()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_auth uuid := auth.uid();
  v_usuario_id uuid;
  v_empresa_id uuid;
  v_role text;
  v_ativo boolean;
BEGIN
  IF v_auth IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  END IF;

  SELECT u.id, u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO STRICT v_usuario_id, v_empresa_id, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = v_auth;

  IF v_ativo IS NOT TRUE OR v_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  END IF;

  IF v_role IS DISTINCT FROM 'superadmin' THEN
    IF NOT (
      public.check_permission('estoque_entradas', 'create')
      OR public.check_permission('estoque', 'edit')
    ) THEN
      RAISE EXCEPTION 'Sem permissão para registrar entradas de estoque.';
    END IF;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'usuario_id', v_usuario_id,
    'empresa_id', v_empresa_id
  );
EXCEPTION
  WHEN no_data_found THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  WHEN too_many_rows THEN
    RAISE EXCEPTION 'Sessão com mais de um usuário vinculado.';
END;
$$;

COMMENT ON FUNCTION public.est_entrada_exigir_acesso() IS
  'Valida auth.uid(), usuário ativo e permissão de entrada. Empresa e usuário saem da sessão. Uso interno.';

CREATE OR REPLACE FUNCTION public.est_entrada_fator_conversao(
  p_empresa uuid,
  p_sku uuid,
  p_origem text,
  p_destino text
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_origem text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_origem, '')));
  v_destino text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_destino, '')));
  v_n integer;
  v_fator numeric;
BEGIN
  IF v_origem = '' OR v_destino = '' THEN
    RETURN NULL;
  END IF;
  IF v_origem = v_destino THEN
    RETURN 1;
  END IF;

  SELECT pg_catalog.count(*)::integer, pg_catalog.min(c.fator_conversao)
    INTO v_n, v_fator
  FROM public.cad_sku_unidade_conversao c
  WHERE c.empresa_id = p_empresa
    AND c.sku_id = p_sku
    AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_origem
    AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_destino;

  IF v_n > 1 THEN
    RAISE EXCEPTION 'Há fatores de conversão conflitantes para o SKU: % → %.', v_origem, v_destino;
  END IF;

  IF COALESCE(v_n, 0) = 0 THEN
    SELECT pg_catalog.count(*)::integer, pg_catalog.min(c.fator_conversao)
      INTO v_n, v_fator
    FROM public.cad_sku_unidade_conversao c
    WHERE c.empresa_id = p_empresa
      AND c.sku_id IS NULL
      AND pg_catalog.upper(pg_catalog.btrim(c.unidade_origem)) = v_origem
      AND pg_catalog.upper(pg_catalog.btrim(c.unidade_destino)) = v_destino;
    IF v_n > 1 THEN
      RAISE EXCEPTION 'Há fatores de conversão conflitantes para o SKU: % → %.', v_origem, v_destino;
    END IF;
  END IF;

  IF COALESCE(v_n, 0) = 0 OR v_fator IS NULL OR v_fator <= 0 THEN
    RETURN NULL;
  END IF;
  RETURN v_fator;
END;
$$;

COMMENT ON FUNCTION public.est_entrada_fator_conversao(uuid, uuid, text, text) IS
  'Fator de conversão da entrada: linha do SKU prevalece sobre a genérica. Uso interno.';

CREATE OR REPLACE FUNCTION public.est_entrada_resolver_lote_produto(
  p_empresa uuid,
  p_sku uuid,
  p_lote_produto_id uuid,
  p_numero_lote text,
  p_data_validade date,
  p_data_fabricacao date,
  p_exige_validade boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_id uuid;
  v_numero text := NULLIF(pg_catalog.btrim(COALESCE(p_numero_lote, '')), '');
  v_validade date;
BEGIN
  IF p_lote_produto_id IS NOT NULL THEN
    SELECT l.id, l.data_validade
      INTO v_id, v_validade
    FROM public.est_lotes_produto l
    WHERE l.id = p_lote_produto_id
      AND l.empresa_id = p_empresa
      AND l.sku_id = p_sku;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Lote de produto inválido para este SKU.';
    END IF;
    IF p_exige_validade AND v_validade IS NULL AND p_data_validade IS NULL THEN
      RAISE EXCEPTION 'VALIDADE_OBRIGATORIA: data de validade é obrigatória para este SKU.';
    END IF;
    RETURN v_id;
  END IF;

  IF v_numero IS NULL THEN
    RAISE EXCEPTION 'LOTE_OBRIGATORIO: número do lote é obrigatório.';
  END IF;
  IF p_exige_validade AND p_data_validade IS NULL THEN
    RAISE EXCEPTION 'VALIDADE_OBRIGATORIA: data de validade é obrigatória para este SKU.';
  END IF;

  INSERT INTO public.est_lotes_produto (
    empresa_id, sku_id, numero_lote, data_validade, data_fabricacao
  ) VALUES (
    p_empresa, p_sku, v_numero, p_data_validade, p_data_fabricacao
  )
  ON CONFLICT (empresa_id, sku_id, numero_lote)
  DO UPDATE SET
    data_validade = COALESCE(public.est_lotes_produto.data_validade, EXCLUDED.data_validade),
    data_fabricacao = COALESCE(public.est_lotes_produto.data_fabricacao, EXCLUDED.data_fabricacao),
    updated_at = pg_catalog.now()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.est_entrada_resolver_lote_produto(uuid, uuid, uuid, text, date, date, boolean) IS
  'Resolve ou cria o lote de produto da entrada, no mesmo critério da tela. Uso interno.';

CREATE OR REPLACE FUNCTION public.est_processar_entrada_atomica(
  p_pessoa_id uuid,
  p_local_id uuid,
  p_itens jsonb,
  p_documento text DEFAULT NULL,
  p_nfe_chave text DEFAULT NULL,
  p_nfe_xml_nome text DEFAULT NULL,
  p_observacao text DEFAULT NULL,
  p_movimento_em timestamptz DEFAULT NULL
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
  v_chave text := NULLIF(pg_catalog.btrim(COALESCE(p_nfe_chave, '')), '');
  v_doc text := NULLIF(pg_catalog.btrim(COALESCE(p_documento, '')), '');
  v_obs text := NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '');
  v_xml text := NULLIF(pg_catalog.btrim(COALESCE(p_nfe_xml_nome, '')), '');
  v_existente text;
  v_lote uuid;
  v_numero text;
  v_item jsonb;
  v_rec record;
  v_linha integer;
  v_codigo text;
  v_sku uuid;
  v_sku_informado uuid;
  v_sku_codigo text;
  v_um_origem text;
  v_um_estoque text;
  v_qtd_origem numeric;
  v_fator numeric;
  v_qtd_estoque numeric;
  v_just text;
  v_numero_lote text;
  v_validade date;
  v_fabricacao date;
  v_lote_produto uuid;
  v_serie_txt text;
  v_series text[];
  v_serie text;
  v_controla_lote boolean;
  v_controla_serie boolean;
  v_exige_validade boolean;
  v_ativo boolean;
  v_controla_estoque boolean;
  v_item_id uuid;
  v_res jsonb;
  v_movimento uuid;
  v_motivo text;
  v_n integer;
  v_ok integer := 0;
  v_inicio timestamptz := pg_catalog.clock_timestamp();
  v_vistos integer[] := ARRAY[]::integer[];
BEGIN
  v_ctx := public.est_entrada_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_pessoa_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.crm_leads l
    WHERE l.id = p_pessoa_id AND l.empresa_id = v_empresa
  ) THEN
    RAISE EXCEPTION 'Fornecedor não cadastrado em Cadastros → Pessoas.';
  END IF;

  IF p_local_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cad_locais_estoque loc
    WHERE loc.id = p_local_id
      AND loc.empresa_id = v_empresa
      AND COALESCE(loc.ativo, true)
  ) THEN
    RAISE EXCEPTION 'Local de estoque inválido ou inativo.';
  END IF;

  IF p_itens IS NULL OR pg_catalog.jsonb_typeof(p_itens) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'A NF-e não possui itens para entrada.';
  END IF;

  IF v_chave IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(v_empresa::text || ':NFE:' || v_chave)
    );
    SELECT l.numero
      INTO v_existente
    FROM public.est_entrada_lotes l
    WHERE l.empresa_id = v_empresa
      AND l.nfe_chave = v_chave
      AND l.status IN ('processando', 'concluido', 'parcial')
    LIMIT 1;
    IF v_existente IS NOT NULL THEN
      RAISE EXCEPTION 'A chave NFe já foi processada no lote %.', v_existente;
    END IF;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS tmp_est_entrada_itens (
    linha integer PRIMARY KEY,
    codigo_parceiro text,
    sku_id uuid NOT NULL,
    unidade_origem text NOT NULL,
    quantidade_origem numeric NOT NULL,
    unidade_estoque text NOT NULL,
    quantidade_estoque numeric NOT NULL,
    fator_conversao numeric NOT NULL,
    justificativa text,
    numero_lote text,
    numero_serie text,
    data_validade date,
    data_fabricacao date,
    lote_produto_id uuid,
    controla_lote boolean NOT NULL,
    controla_serie boolean NOT NULL,
    exige_validade boolean NOT NULL
  ) ON COMMIT DROP;
  DELETE FROM tmp_est_entrada_itens;

  FOR v_item IN
    SELECT value FROM pg_catalog.jsonb_array_elements(p_itens)
  LOOP
    v_linha := NULLIF(v_item->>'linha', '')::integer;
    IF v_linha IS NULL OR v_linha <= 0 THEN
      RAISE EXCEPTION 'Há item sem número de linha válido.';
    END IF;
    IF v_linha = ANY (v_vistos) THEN
      RAISE EXCEPTION 'A linha % está repetida no lote.', v_linha;
    END IF;
    v_vistos := pg_catalog.array_append(v_vistos, v_linha);

    v_codigo := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'codigo_parceiro', '')), '');
    BEGIN
      v_sku_informado := NULLIF(v_item->>'sku_id', '')::uuid;
    EXCEPTION
      WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Linha %: SKU informado é inválido.', v_linha;
    END;
    v_sku := v_sku_informado;

    IF v_sku IS NULL AND v_codigo IS NOT NULL THEN
      SELECT d.sku_id
        INTO v_sku
      FROM public.cad_sku_depara d
      WHERE d.empresa_id = v_empresa
        AND d.pessoa_id = p_pessoa_id
        AND COALESCE(d.ativo, true)
        AND pg_catalog.upper(pg_catalog.btrim(d.codigo_parceiro)) = pg_catalog.upper(v_codigo)
      LIMIT 1;
    END IF;

    IF v_sku IS NULL THEN
      RAISE EXCEPTION 'Linha %: o código do parceiro "%" não possui de-para cadastrado para este fornecedor.',
        v_linha, COALESCE(v_codigo, '');
    END IF;

    v_sku_codigo := NULL;
    SELECT s.codigo,
           pg_catalog.upper(pg_catalog.btrim(COALESCE(s.unidade_estoque, 'UN'))),
           COALESCE(s.ativo, true),
           COALESCE(s.controla_estoque, false),
           COALESCE(s.controla_lote, false),
           COALESCE(s.controla_serie, false),
           COALESCE(s.exige_validade, false)
      INTO v_sku_codigo, v_um_estoque, v_ativo, v_controla_estoque,
           v_controla_lote, v_controla_serie, v_exige_validade
    FROM public.cad_skus s
    WHERE s.id = v_sku
      AND s.empresa_id = v_empresa;

    IF v_sku_codigo IS NULL THEN
      RAISE EXCEPTION 'Linha %: o SKU associado não foi encontrado ou não pertence a esta empresa.', v_linha;
    END IF;
    IF v_ativo IS NOT TRUE THEN
      RAISE EXCEPTION 'Linha %: o SKU "%" está inativo.', v_linha, v_sku_codigo;
    END IF;
    IF v_controla_estoque IS NOT TRUE THEN
      RAISE EXCEPTION 'Linha %: o SKU "%" não controla estoque.', v_linha, v_sku_codigo;
    END IF;

    BEGIN
      v_qtd_origem := NULLIF(v_item->>'quantidade_origem', '')::numeric;
    EXCEPTION
      WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Linha %: a quantidade deve ser maior que zero.', v_linha;
    END;
    IF v_qtd_origem IS NULL OR v_qtd_origem <= 0 THEN
      RAISE EXCEPTION 'Linha %: a quantidade deve ser maior que zero.', v_linha;
    END IF;

    v_um_origem := pg_catalog.upper(pg_catalog.btrim(COALESCE(NULLIF(v_item->>'unidade_origem', ''), v_um_estoque, 'UN')));
    v_fator := public.est_entrada_fator_conversao(v_empresa, v_sku, v_um_origem, v_um_estoque);
    IF v_fator IS NULL THEN
      RAISE EXCEPTION 'Linha %: unidade de origem "%" difere da unidade de estoque "%" do SKU "%" e não há conversão cadastrada.',
        v_linha, v_um_origem, v_um_estoque, v_sku_codigo;
    END IF;
    v_qtd_estoque := pg_catalog.round(v_qtd_origem * v_fator, 4);
    IF v_qtd_estoque <= 0 THEN
      RAISE EXCEPTION 'Linha %: a quantidade convertida é inválida.', v_linha;
    END IF;

    v_just := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'justificativa', '')), '');
    v_numero_lote := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'numero_lote', '')), '');
    BEGIN
      v_validade := NULLIF(v_item->>'data_validade', '')::date;
      v_fabricacao := NULLIF(v_item->>'data_fabricacao', '')::date;
      v_lote_produto := NULLIF(v_item->>'lote_produto_id', '')::uuid;
    EXCEPTION
      WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
        RAISE EXCEPTION 'Linha %: data ou lote de produto inválido.', v_linha;
    END;
    v_serie_txt := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'numero_serie', '')), '');

    IF v_controla_lote AND v_numero_lote IS NULL AND v_lote_produto IS NULL THEN
      RAISE EXCEPTION 'Linha %: o SKU "%" exige número de lote.', v_linha, v_sku_codigo;
    END IF;
    IF v_controla_lote AND v_exige_validade AND v_validade IS NULL AND v_lote_produto IS NULL THEN
      RAISE EXCEPTION 'Linha %: o SKU "%" exige data de validade no lote.', v_linha, v_sku_codigo;
    END IF;

    IF v_controla_serie THEN
      SELECT COALESCE(pg_catalog.array_agg(s.numero), ARRAY[]::text[])
        INTO v_series
      FROM (
        SELECT pg_catalog.btrim(x) AS numero
        FROM pg_catalog.unnest(
          pg_catalog.regexp_split_to_array(COALESCE(v_serie_txt, ''), E'[\\n,;]+')
        ) AS x
        WHERE pg_catalog.btrim(x) <> ''
      ) s;
      IF v_qtd_estoque <> pg_catalog.trunc(v_qtd_estoque) OR v_qtd_estoque < 1 THEN
        RAISE EXCEPTION 'Linha %: cada série é uma unidade. A quantidade precisa ser um número inteiro maior que zero.', v_linha;
      END IF;
      IF COALESCE(pg_catalog.array_length(v_series, 1), 0) <> v_qtd_estoque::integer THEN
        RAISE EXCEPTION 'Linha %: informe uma série para cada unidade.', v_linha;
      END IF;
      IF (
        SELECT pg_catalog.count(*) FROM pg_catalog.unnest(v_series) n
      ) <> (
        SELECT pg_catalog.count(DISTINCT pg_catalog.lower(n)) FROM pg_catalog.unnest(v_series) n
      ) THEN
        RAISE EXCEPTION 'Linha %: há série repetida nesta entrada.', v_linha;
      END IF;
    ELSE
      v_serie_txt := NULL;
    END IF;

    IF NOT v_controla_lote THEN
      v_lote_produto := NULL;
      v_numero_lote := NULL;
    END IF;

    INSERT INTO tmp_est_entrada_itens (
      linha, codigo_parceiro, sku_id, unidade_origem, quantidade_origem,
      unidade_estoque, quantidade_estoque, fator_conversao, justificativa,
      numero_lote, numero_serie, data_validade, data_fabricacao, lote_produto_id,
      controla_lote, controla_serie, exige_validade
    ) VALUES (
      v_linha, v_codigo, v_sku, v_um_origem, v_qtd_origem,
      v_um_estoque, v_qtd_estoque, v_fator, v_just,
      v_numero_lote, v_serie_txt, v_validade, v_fabricacao, v_lote_produto,
      v_controla_lote, v_controla_serie, v_exige_validade
    );
  END LOOP;

  SELECT pg_catalog.count(*) INTO v_n FROM tmp_est_entrada_itens;
  IF v_n <> pg_catalog.jsonb_array_length(p_itens) THEN
    RAISE EXCEPTION 'Nem todos os itens da NF-e puderam ser validados.';
  END IF;

  BEGIN
    INSERT INTO public.est_entrada_lotes (
      empresa_id, origem, status, pessoa_id, local_id, documento, nfe_chave,
      nfe_xml_nome, observacao, usuario_id, movimento_em
    ) VALUES (
      v_empresa, 'nfe_xml', 'processando', p_pessoa_id, p_local_id, v_doc, v_chave,
      v_xml, v_obs, v_usuario, COALESCE(p_movimento_em, pg_catalog.now())
    ) RETURNING id, numero INTO v_lote, v_numero;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'A chave NFe já foi processada em outro lote.';
  END;

  FOR v_rec IN
    SELECT *
    FROM tmp_est_entrada_itens
    ORDER BY linha
  LOOP
    v_lote_produto := v_rec.lote_produto_id;
    IF v_rec.controla_lote THEN
      v_lote_produto := public.est_entrada_resolver_lote_produto(
        v_empresa,
        v_rec.sku_id,
        v_rec.lote_produto_id,
        v_rec.numero_lote,
        v_rec.data_validade,
        v_rec.data_fabricacao,
        v_rec.exige_validade
      );
    ELSE
      v_lote_produto := NULL;
    END IF;

    INSERT INTO public.est_entrada_itens (
      empresa_id, lote_id, linha, codigo_parceiro, sku_id, unidade_origem,
      quantidade_origem, unidade_estoque, quantidade_estoque, fator_conversao,
      justificativa, numero_lote, numero_serie, data_validade, data_fabricacao,
      lote_produto_id, status
    ) VALUES (
      v_empresa, v_lote, v_rec.linha, v_rec.codigo_parceiro, v_rec.sku_id, v_rec.unidade_origem,
      v_rec.quantidade_origem, v_rec.unidade_estoque, v_rec.quantidade_estoque, v_rec.fator_conversao,
      v_rec.justificativa, v_rec.numero_lote, v_rec.numero_serie, v_rec.data_validade, v_rec.data_fabricacao,
      v_lote_produto, 'ok'
    ) RETURNING id INTO v_item_id;

    v_motivo := CASE
      WHEN v_rec.justificativa IS NOT NULL THEN 'Entrada manual — ' || v_rec.justificativa
      ELSE COALESCE(v_obs, 'Entrada ' || v_numero)
    END;

    IF v_rec.controla_serie THEN
      SELECT COALESCE(pg_catalog.array_agg(s.numero), ARRAY[]::text[])
        INTO v_series
      FROM (
        SELECT pg_catalog.btrim(x) AS numero
        FROM pg_catalog.unnest(
          pg_catalog.regexp_split_to_array(COALESCE(v_rec.numero_serie, ''), E'[\\n,;]+')
        ) AS x
        WHERE pg_catalog.btrim(x) <> ''
      ) s;
    ELSE
      v_series := ARRAY[NULL]::text[];
    END IF;

    v_movimento := NULL;
    FOREACH v_serie IN ARRAY v_series
    LOOP
      v_res := public.est_registrar_movimento_atomico(
        p_empresa_id => v_empresa,
        p_tipo => 'entrada',
        p_sku_id => v_rec.sku_id,
        p_local_id => p_local_id,
        p_quantidade => CASE WHEN v_rec.controla_serie THEN 1 ELSE v_rec.quantidade_estoque END,
        p_documento => COALESCE(v_doc, v_numero),
        p_pessoa_id => p_pessoa_id,
        p_origem => 'nfe_xml',
        p_lote_entrada_id => v_lote,
        p_motivo => CASE
          WHEN v_serie IS NOT NULL THEN v_motivo || ' · série ' || v_serie
          ELSE v_motivo
        END,
        p_usuario_id => v_usuario,
        p_permitir_saldo_negativo => false,
        p_lote_produto_id => v_lote_produto,
        p_numero_serie => v_serie
      );

      v_movimento := NULLIF(v_res->>'movimento_id', '')::uuid;
      IF COALESCE(v_res->>'success', '') IS DISTINCT FROM 'true'
         OR v_movimento IS NULL
         OR NULLIF(v_res->>'empresa_id', '')::uuid IS DISTINCT FROM v_empresa
         OR NULLIF(v_res->>'sku_id', '')::uuid IS DISTINCT FROM v_rec.sku_id
         OR NOT EXISTS (
           SELECT 1
           FROM public.est_movimentos m
           WHERE m.id = v_movimento
             AND m.empresa_id = v_empresa
             AND m.sku_id = v_rec.sku_id
             AND m.tipo = 'entrada'
             AND m.lote_entrada_id = v_lote
             AND m.quantidade = CASE WHEN v_rec.controla_serie THEN 1 ELSE v_rec.quantidade_estoque END
         ) THEN
        RAISE EXCEPTION 'Linha %: movimento de estoque não confirmado. A entrada foi cancelada.', v_rec.linha;
      END IF;
    END LOOP;

    UPDATE public.est_entrada_itens
    SET movimento_id = v_movimento,
        lote_produto_id = v_lote_produto,
        updated_at = pg_catalog.now()
    WHERE id = v_item_id
      AND empresa_id = v_empresa;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Linha %: o item mudou durante a efetivação. A entrada foi cancelada.', v_rec.linha;
    END IF;

    v_ok := v_ok + 1;
  END LOOP;

  IF v_ok <> v_n THEN
    RAISE EXCEPTION 'A efetivação não cobriu todos os itens. A entrada foi cancelada.';
  END IF;

  UPDATE public.est_entrada_lotes
  SET status = 'concluido',
      erro_resumo = NULL,
      updated_at = pg_catalog.now()
  WHERE id = v_lote
    AND empresa_id = v_empresa;

  RETURN pg_catalog.jsonb_build_object(
    'sucesso', true,
    'loteId', v_lote,
    'numero', v_numero,
    'status', 'concluido',
    'itensValidos', v_ok,
    'itensComErro', 0,
    'mensagem', 'Lote ' || v_numero || ' efetivado com sucesso com ' || v_ok::text || ' item(ns).',
    'erroResumo', NULL,
    'duracao_ms', pg_catalog.round(
      (EXTRACT(EPOCH FROM (pg_catalog.clock_timestamp() - v_inicio)) * 1000)::numeric,
      3
    )
  );
END;
$$;

COMMENT ON FUNCTION public.est_processar_entrada_atomica(uuid, uuid, jsonb, text, text, text, text, timestamptz) IS
  'Efetiva a entrada XML da NF-e em uma transação: valida, grava lote e itens, movimenta o estoque e conclui o lote.';

REVOKE ALL ON FUNCTION public.est_entrada_exigir_acesso() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_entrada_fator_conversao(uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_entrada_resolver_lote_produto(uuid, uuid, uuid, text, date, date, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.est_processar_entrada_atomica(uuid, uuid, jsonb, text, text, text, text, timestamptz) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_exigir_acesso() FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_fator_conversao(uuid, uuid, text, text) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_resolver_lote_produto(uuid, uuid, uuid, text, date, date, boolean) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_processar_entrada_atomica(uuid, uuid, jsonb, text, text, text, text, timestamptz) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_exigir_acesso() FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_fator_conversao(uuid, uuid, text, text) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_resolver_lote_produto(uuid, uuid, uuid, text, date, date, boolean) FROM authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.est_processar_entrada_atomica(uuid, uuid, jsonb, text, text, text, text, timestamptz) TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_exigir_acesso() FROM service_role';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_fator_conversao(uuid, uuid, text, text) FROM service_role';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_entrada_resolver_lote_produto(uuid, uuid, uuid, text, date, date, boolean) FROM service_role';
    EXECUTE 'REVOKE ALL ON FUNCTION public.est_processar_entrada_atomica(uuid, uuid, jsonb, text, text, text, text, timestamptz) FROM service_role';
  END IF;
END $$;
