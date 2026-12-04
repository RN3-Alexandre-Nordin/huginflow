-- Pacote 4.3.1. Solicitação de fechamento e decisão sobre divergências.
-- Não altera status da caixa, não cria recebimento, lote nem movimento.

CREATE TABLE public.com_caixa_fechamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  caixa_id uuid NOT NULL REFERENCES public.com_caixas (id) ON DELETE RESTRICT,
  pedido_id uuid NOT NULL,
  status text NOT NULL,
  solicitante_id uuid NOT NULL,
  solicitada_em timestamptz NOT NULL DEFAULT pg_catalog.now(),
  decisao text NULL,
  decisor_id uuid NULL,
  decidida_em timestamptz NULL,
  observacao text NULL,
  assinatura text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT com_caixa_fechamentos_status_check
    CHECK (status IN ('em_analise', 'aprovada', 'rejeitada', 'invalidada')),
  CONSTRAINT com_caixa_fechamentos_decisao_check
    CHECK (decisao IS NULL OR decisao IN ('aprovada', 'rejeitada', 'sem_divergencia')),
  CONSTRAINT com_caixa_fechamentos_decisao_consistente_check
    CHECK (
      (status = 'em_analise' AND decisao IS NULL AND decisor_id IS NULL AND decidida_em IS NULL)
      OR (status = 'aprovada' AND decisao IN ('aprovada', 'sem_divergencia') AND decisor_id IS NOT NULL AND decidida_em IS NOT NULL)
      OR (status = 'rejeitada' AND decisao = 'rejeitada' AND decisor_id IS NOT NULL AND decidida_em IS NOT NULL)
      OR (status = 'invalidada')
    )
);

CREATE UNIQUE INDEX com_caixa_fechamentos_analise_uq
  ON public.com_caixa_fechamentos (empresa_id, caixa_id)
  WHERE status = 'em_analise';

CREATE UNIQUE INDEX com_caixa_fechamentos_aprovada_uq
  ON public.com_caixa_fechamentos (empresa_id, caixa_id)
  WHERE status = 'aprovada';

CREATE INDEX com_caixa_fechamentos_caixa_idx
  ON public.com_caixa_fechamentos (empresa_id, caixa_id, solicitada_em DESC);

COMMENT ON TABLE public.com_caixa_fechamentos IS
  'Tentativa de fechamento de uma caixa. Cada solicitação tem identidade própria. Rejeição e invalidação permanecem no histórico.';

CREATE TABLE public.com_caixa_fechamento_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  fechamento_id uuid NOT NULL REFERENCES public.com_caixa_fechamentos (id) ON DELETE RESTRICT,
  tipo text NOT NULL,
  caixa_item_id uuid NULL REFERENCES public.com_caixa_itens (id) ON DELETE RESTRICT,
  pedido_item_id uuid NULL,
  quantidade_prevista numeric NULL,
  quantidade_encontrada numeric NULL,
  diferenca numeric NULL,
  codigo_lido text NULL,
  codigo_normalizado text NULL,
  descricao_informada text NULL,
  sku_id uuid NULL,
  observacao text NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT com_caixa_fechamento_itens_tipo_check
    CHECK (tipo IN ('falta', 'sobra', 'produto_diferente')),
  CONSTRAINT com_caixa_fechamento_itens_qtd_check
    CHECK (
      (tipo = 'produto_diferente' AND quantidade_encontrada IS NOT NULL AND quantidade_encontrada > 0 AND quantidade_prevista IS NULL)
      OR (tipo IN ('falta', 'sobra') AND quantidade_prevista IS NOT NULL AND quantidade_encontrada IS NOT NULL AND diferenca IS NOT NULL AND diferenca > 0)
    ),
  CONSTRAINT com_caixa_fechamento_itens_produto_check
    CHECK (
      tipo <> 'produto_diferente'
      OR (pg_catalog.btrim(COALESCE(codigo_lido, '')) <> '' OR pg_catalog.btrim(COALESCE(descricao_informada, '')) <> '')
    )
);

CREATE UNIQUE INDEX com_caixa_fechamento_itens_composicao_uq
  ON public.com_caixa_fechamento_itens (fechamento_id, pedido_item_id)
  WHERE tipo IN ('falta', 'sobra') AND pedido_item_id IS NOT NULL;

CREATE UNIQUE INDEX com_caixa_fechamento_itens_codigo_uq
  ON public.com_caixa_fechamento_itens (fechamento_id, codigo_normalizado)
  WHERE tipo = 'produto_diferente' AND codigo_normalizado IS NOT NULL AND codigo_normalizado <> '';

CREATE INDEX com_caixa_fechamento_itens_fechamento_idx
  ON public.com_caixa_fechamento_itens (empresa_id, fechamento_id);

COMMENT ON TABLE public.com_caixa_fechamento_itens IS
  'Divergência de uma tentativa. Falta e sobra nascem da composição persistida. Produto diferente não é leitura nem item recebido.';

ALTER TABLE public.com_caixa_fechamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.com_caixa_fechamento_itens ENABLE ROW LEVEL SECURITY;

CREATE POLICY com_caixa_fechamentos_select ON public.com_caixa_fechamentos
  FOR SELECT TO authenticated
  USING (
    empresa_id = public.current_user_empresa_id()
    AND (
      public.current_user_is_superadmin()
      OR public.check_permission('compras_conferencia', 'view')
      OR public.check_permission('compras_pedidos', 'view')
    )
  );

CREATE POLICY com_caixa_fechamento_itens_select ON public.com_caixa_fechamento_itens
  FOR SELECT TO authenticated
  USING (
    empresa_id = public.current_user_empresa_id()
    AND (
      public.current_user_is_superadmin()
      OR public.check_permission('compras_conferencia', 'view')
      OR public.check_permission('compras_pedidos', 'view')
    )
  );

REVOKE ALL ON public.com_caixa_fechamentos FROM PUBLIC, anon;
REVOKE ALL ON public.com_caixa_fechamento_itens FROM PUBLIC, anon;
GRANT SELECT ON public.com_caixa_fechamentos TO authenticated;
GRANT SELECT ON public.com_caixa_fechamento_itens TO authenticated;

CREATE OR REPLACE FUNCTION public.com_caixa_assinatura_conferencia(
  p_empresa uuid,
  p_caixa uuid
)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT md5(
    COALESCE((
      SELECT pg_catalog.string_agg(
        ci.id::text || ':' || ci.pedido_item_id::text || ':' || COALESCE(ci.quantidade::text, 'null'),
        '|' ORDER BY ci.id
      )
      FROM public.com_caixa_itens ci
      WHERE ci.empresa_id = p_empresa
        AND ci.caixa_id = p_caixa
    ), '')
    || '#' ||
    COALESCE((
      SELECT pg_catalog.string_agg(
        l.id::text || ':' || l.pedido_item_id::text || ':' || l.quantidade::text,
        '|' ORDER BY l.id
      )
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.caixa_id = p_caixa
    ), '')
  );
$$;

COMMENT ON FUNCTION public.com_caixa_assinatura_conferencia(uuid, uuid) IS
  'Assinatura da composição e das leituras da caixa. Uso interno para invalidar análise desatualizada.';

REVOKE ALL ON FUNCTION public.com_caixa_assinatura_conferencia(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.com_caixa_invalidar_fechamento_desatualizado(
  p_empresa uuid,
  p_caixa uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_assinatura text;
BEGIN
  IF p_caixa IS NULL THEN
    RETURN;
  END IF;
  v_assinatura := public.com_caixa_assinatura_conferencia(p_empresa, p_caixa);
  UPDATE public.com_caixa_fechamentos f
  SET status = 'invalidada'
  WHERE f.empresa_id = p_empresa
    AND f.caixa_id = p_caixa
    AND f.status IN ('em_analise', 'aprovada')
    AND f.assinatura IS DISTINCT FROM v_assinatura;
END;
$$;

REVOKE ALL ON FUNCTION public.com_caixa_invalidar_fechamento_desatualizado(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.com_caixa_trg_invalidar_fechamento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_caixa uuid;
  v_empresa uuid;
BEGIN
  v_caixa := COALESCE(NEW.caixa_id, OLD.caixa_id);
  v_empresa := COALESCE(NEW.empresa_id, OLD.empresa_id);
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_caixa);
  IF TG_OP = 'UPDATE'
     AND OLD.caixa_id IS DISTINCT FROM NEW.caixa_id THEN
    PERFORM public.com_caixa_invalidar_fechamento_desatualizado(OLD.empresa_id, OLD.caixa_id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS com_caixa_itens_invalidar_fechamento ON public.com_caixa_itens;
CREATE TRIGGER com_caixa_itens_invalidar_fechamento
  AFTER INSERT OR UPDATE OR DELETE ON public.com_caixa_itens
  FOR EACH ROW
  EXECUTE FUNCTION public.com_caixa_trg_invalidar_fechamento();

DROP TRIGGER IF EXISTS com_importado_leituras_invalidar_fechamento ON public.com_importado_leituras;
CREATE TRIGGER com_importado_leituras_invalidar_fechamento
  AFTER INSERT OR UPDATE OR DELETE ON public.com_importado_leituras
  FOR EACH ROW
  EXECUTE FUNCTION public.com_caixa_trg_invalidar_fechamento();

CREATE OR REPLACE FUNCTION public.com_caixa_fechamento_json(p_id uuid, p_empresa uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', f.id,
    'caixa_id', f.caixa_id,
    'pedido_id', f.pedido_id,
    'status', f.status,
    'solicitada_em', f.solicitada_em,
    'decisao', f.decisao,
    'decidida_em', f.decidida_em,
    'observacao', f.observacao,
    'proxima_etapa', f.status = 'aprovada',
    'itens', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', i.id,
        'tipo', i.tipo,
        'pedido_item_id', i.pedido_item_id,
        'quantidade_prevista', i.quantidade_prevista,
        'quantidade_encontrada', i.quantidade_encontrada,
        'diferenca', i.diferenca,
        'codigo_lido', i.codigo_lido,
        'descricao_informada', i.descricao_informada,
        'sku_id', i.sku_id,
        'sku_codigo', s.codigo,
        'observacao', i.observacao
      ) ORDER BY i.created_at)
      FROM public.com_caixa_fechamento_itens i
      LEFT JOIN public.cad_skus s
        ON s.id = i.sku_id
       AND s.empresa_id = i.empresa_id
      WHERE i.fechamento_id = f.id
        AND i.empresa_id = f.empresa_id
    ), '[]'::jsonb)
  )
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_id
    AND f.empresa_id = p_empresa;
$$;

REVOKE ALL ON FUNCTION public.com_caixa_fechamento_json(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.com_obter_fechamento_caixa(p_caixa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_id uuid;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, p_caixa_id);
  SELECT f.id
    INTO v_id
  FROM public.com_caixa_fechamentos f
  WHERE f.empresa_id = v_empresa
    AND f.caixa_id = p_caixa_id
    AND f.status IN ('em_analise', 'aprovada')
  ORDER BY CASE f.status WHEN 'em_analise' THEN 0 ELSE 1 END
  LIMIT 1;
  IF v_id IS NULL THEN
    SELECT f.id
      INTO v_id
    FROM public.com_caixa_fechamentos f
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = p_caixa_id
    ORDER BY f.solicitada_em DESC
    LIMIT 1;
  END IF;
  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.com_caixa_fechamento_json(v_id, v_empresa);
END;
$$;

COMMENT ON FUNCTION public.com_obter_fechamento_caixa(uuid) IS
  'Devolve a tentativa vigente da caixa da sessão. Invalida análise cuja composição ou leitura mudou.';

CREATE OR REPLACE FUNCTION public.com_solicitar_fechamento_caixa(p_caixa_id uuid)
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
  v_pedido_status text;
  v_assinatura text;
  v_id uuid;
  v_status text;
  v_prevista numeric;
  v_encontrada numeric;
  v_item record;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || p_caixa_id::text));

  SELECT *
    INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id
    AND c.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrada.';
  END IF;
  IF v_caixa.status IS DISTINCT FROM 'aberta' THEN
    RAISE EXCEPTION 'Esta caixa não está aberta para conferência.';
  END IF;

  SELECT p.status
    INTO v_pedido_status
  FROM public.com_pedidos p
  WHERE p.id = v_caixa.pedido_id
    AND p.empresa_id = v_empresa;
  IF v_pedido_status IS NULL OR v_pedido_status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Este pedido não está em conferência.';
  END IF;

  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, p_caixa_id);
  v_assinatura := public.com_caixa_assinatura_conferencia(v_empresa, p_caixa_id);

  SELECT f.id, f.status
    INTO v_id, v_status
  FROM public.com_caixa_fechamentos f
  WHERE f.empresa_id = v_empresa
    AND f.caixa_id = p_caixa_id
    AND f.status IN ('em_analise', 'aprovada')
    AND f.assinatura = v_assinatura
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    RETURN public.com_caixa_fechamento_json(v_id, v_empresa);
  END IF;

  INSERT INTO public.com_caixa_fechamentos (
    empresa_id, caixa_id, pedido_id, status, solicitante_id, assinatura
  ) VALUES (
    v_empresa, v_caixa.id, v_caixa.pedido_id, 'em_analise', v_usuario, v_assinatura
  )
  RETURNING id INTO v_id;

  FOR v_item IN
    SELECT ci.id, ci.pedido_item_id, ci.quantidade
    FROM public.com_caixa_itens ci
    WHERE ci.empresa_id = v_empresa
      AND ci.caixa_id = v_caixa.id
      AND ci.quantidade IS NOT NULL
  LOOP
    SELECT COALESCE(pg_catalog.sum(l.quantidade), 0)
      INTO v_encontrada
    FROM public.com_importado_leituras l
    WHERE l.empresa_id = v_empresa
      AND l.caixa_id = v_caixa.id
      AND l.pedido_item_id = v_item.pedido_item_id;
    v_prevista := v_item.quantidade;
    IF v_encontrada < v_prevista THEN
      INSERT INTO public.com_caixa_fechamento_itens (
        empresa_id, fechamento_id, tipo, caixa_item_id, pedido_item_id,
        quantidade_prevista, quantidade_encontrada, diferenca
      ) VALUES (
        v_empresa, v_id, 'falta', v_item.id, v_item.pedido_item_id,
        v_prevista, v_encontrada, v_prevista - v_encontrada
      );
    ELSIF v_encontrada > v_prevista THEN
      INSERT INTO public.com_caixa_fechamento_itens (
        empresa_id, fechamento_id, tipo, caixa_item_id, pedido_item_id,
        quantidade_prevista, quantidade_encontrada, diferenca
      ) VALUES (
        v_empresa, v_id, 'sobra', v_item.id, v_item.pedido_item_id,
        v_prevista, v_encontrada, v_encontrada - v_prevista
      );
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM public.com_caixa_fechamento_itens i
    WHERE i.fechamento_id = v_id
      AND i.empresa_id = v_empresa
  ) THEN
    UPDATE public.com_caixa_fechamentos
    SET status = 'aprovada',
        decisao = 'sem_divergencia',
        decisor_id = v_usuario,
        decidida_em = pg_catalog.now()
    WHERE id = v_id
      AND empresa_id = v_empresa;
  END IF;

  IF public.com_caixa_assinatura_conferencia(v_empresa, p_caixa_id) IS DISTINCT FROM v_assinatura THEN
    RAISE EXCEPTION 'A conferência mudou durante a análise. Solicite novamente.';
  END IF;

  RETURN public.com_caixa_fechamento_json(v_id, v_empresa);
END;
$$;

COMMENT ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) IS
  'Abre uma tentativa de fechamento e calcula falta e sobra. Sem divergência, libera a próxima etapa. Não fecha a caixa nem movimenta estoque.';

CREATE OR REPLACE FUNCTION public.com_registrar_produto_diferente_caixa(
  p_fechamento_id uuid,
  p_codigo text,
  p_descricao text,
  p_sku_id uuid,
  p_quantidade numeric,
  p_observacao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_codigo text;
  v_norm text;
  v_descricao text;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_codigo := pg_catalog.btrim(COALESCE(p_codigo, ''));
  v_descricao := NULLIF(pg_catalog.btrim(COALESCE(p_descricao, '')), '');
  v_norm := public.hugin_normalizar_codigo_etiqueta(v_codigo);

  IF p_quantidade IS NULL OR p_quantidade <= 0 THEN
    RAISE EXCEPTION 'Informe a quantidade encontrada.';
  END IF;
  IF v_codigo = '' AND v_descricao IS NULL THEN
    RAISE EXCEPTION 'Informe o código ou a descrição do produto encontrado.';
  END IF;
  IF p_sku_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.cad_skus s
    WHERE s.id = p_sku_id AND s.empresa_id = v_empresa
  ) THEN
    RAISE EXCEPTION 'O SKU informado não pertence a esta empresa.';
  END IF;

  SELECT *
    INTO v_fechamento
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_fechamento_id
    AND f.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Análise não encontrada.';
  END IF;
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_fechamento.caixa_id);
  IF v_fechamento.status IS DISTINCT FROM 'em_analise'
     OR v_fechamento.assinatura IS DISTINCT FROM public.com_caixa_assinatura_conferencia(v_empresa, v_fechamento.caixa_id) THEN
    RAISE EXCEPTION 'Esta análise não está mais em aberto. Solicite o fechamento de novo.';
  END IF;

  BEGIN
    INSERT INTO public.com_caixa_fechamento_itens (
      empresa_id, fechamento_id, tipo, quantidade_encontrada,
      codigo_lido, codigo_normalizado, descricao_informada, sku_id, observacao
    ) VALUES (
      v_empresa, v_fechamento.id, 'produto_diferente', p_quantidade,
      NULLIF(v_codigo, ''), NULLIF(v_norm, ''), v_descricao, p_sku_id,
      NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
    );
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Esta ocorrência já está nesta análise.';
  END;

  RETURN public.com_caixa_fechamento_json(v_fechamento.id, v_empresa);
END;
$$;

COMMENT ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) IS
  'Registra produto encontrado fora da composição. Não cria SKU, leitura, recebimento nem movimento.';

CREATE OR REPLACE FUNCTION public.com_anotar_divergencia_caixa(
  p_item_id uuid,
  p_observacao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_ctx jsonb;
  v_empresa uuid;
  v_fechamento_id uuid;
  v_caixa uuid;
  v_status text;
  v_assinatura text;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;

  SELECT i.fechamento_id, f.caixa_id, f.status, f.assinatura
    INTO v_fechamento_id, v_caixa, v_status, v_assinatura
  FROM public.com_caixa_fechamento_itens i
  JOIN public.com_caixa_fechamentos f
    ON f.id = i.fechamento_id
   AND f.empresa_id = i.empresa_id
  WHERE i.id = p_item_id
    AND i.empresa_id = v_empresa
  FOR UPDATE OF f;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Divergência não encontrada.';
  END IF;
  PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_caixa);
  IF v_status IS DISTINCT FROM 'em_analise'
     OR v_assinatura IS DISTINCT FROM public.com_caixa_assinatura_conferencia(v_empresa, v_caixa) THEN
    RAISE EXCEPTION 'Esta análise não está mais em aberto. Solicite o fechamento de novo.';
  END IF;

  UPDATE public.com_caixa_fechamento_itens
  SET observacao = NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
  WHERE id = p_item_id
    AND empresa_id = v_empresa;

  RETURN public.com_caixa_fechamento_json(v_fechamento_id, v_empresa);
END;
$$;

CREATE OR REPLACE FUNCTION public.com_decidir_fechamento_caixa(
  p_fechamento_id uuid,
  p_decisao text,
  p_observacao text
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
  v_fechamento public.com_caixa_fechamentos%ROWTYPE;
  v_assinatura text;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx->>'empresa_id')::uuid;
  v_usuario := (v_ctx->>'usuario_id')::uuid;

  IF p_decisao IS DISTINCT FROM 'aprovar' AND p_decisao IS DISTINCT FROM 'rejeitar' THEN
    RAISE EXCEPTION 'Informe a decisão.';
  END IF;

  SELECT *
    INTO v_fechamento
  FROM public.com_caixa_fechamentos f
  WHERE f.id = p_fechamento_id
    AND f.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Análise não encontrada.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || v_fechamento.caixa_id::text)
  );
  v_assinatura := public.com_caixa_assinatura_conferencia(v_empresa, v_fechamento.caixa_id);
  IF v_fechamento.assinatura IS DISTINCT FROM v_assinatura THEN
    PERFORM public.com_caixa_invalidar_fechamento_desatualizado(v_empresa, v_fechamento.caixa_id);
    RAISE EXCEPTION 'A conferência mudou. Solicite o fechamento de novo.';
  END IF;
  IF v_fechamento.status IS DISTINCT FROM 'em_analise' THEN
    RAISE EXCEPTION 'Esta análise já foi decidida.';
  END IF;

  UPDATE public.com_caixa_fechamentos
  SET status = CASE WHEN p_decisao = 'aprovar' THEN 'aprovada' ELSE 'rejeitada' END,
      decisao = CASE WHEN p_decisao = 'aprovar' THEN 'aprovada' ELSE 'rejeitada' END,
      decisor_id = v_usuario,
      decidida_em = pg_catalog.now(),
      observacao = NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '')
  WHERE id = v_fechamento.id
    AND empresa_id = v_empresa;

  RETURN public.com_caixa_fechamento_json(v_fechamento.id, v_empresa);
END;
$$;

COMMENT ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) IS
  'Registra aprovação ou rejeição da tentativa. Aprovação libera a escolha de destino e não fecha a caixa. Rejeição devolve a conferência e preserva o histórico.';

REVOKE ALL ON FUNCTION public.com_obter_fechamento_caixa(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.com_obter_fechamento_caixa(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_registrar_produto_diferente_caixa(uuid, text, text, uuid, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_anotar_divergencia_caixa(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_decidir_fechamento_caixa(uuid, text, text) TO authenticated;
