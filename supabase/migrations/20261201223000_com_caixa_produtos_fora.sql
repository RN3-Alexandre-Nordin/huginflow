-- DIV-01B: ocorrências de produto fora da composição, durante a conferência.
-- Não grava leitura, não abre fechamento e não movimenta estoque.

CREATE TABLE public.com_caixa_produtos_fora (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  caixa_id uuid NOT NULL REFERENCES public.com_caixas (id) ON DELETE RESTRICT,
  pedido_id uuid NOT NULL REFERENCES public.com_pedidos (id) ON DELETE RESTRICT,
  requisicao_id uuid NOT NULL,
  sku_id uuid NOT NULL REFERENCES public.cad_skus (id) ON DELETE RESTRICT,
  codigo_lido text NOT NULL,
  codigo_normalizado text NOT NULL,
  descricao_sku text NOT NULL,
  unidade text NOT NULL,
  quantidade numeric(14, 4) NOT NULL,
  origem text NOT NULL,
  usuario_id uuid NOT NULL REFERENCES public.usuarios (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  retirada_em timestamptz NULL,
  retirada_usuario_id uuid NULL REFERENCES public.usuarios (id) ON DELETE RESTRICT,
  CONSTRAINT com_caixa_produtos_fora_quantidade_check CHECK (
    quantidade > 0
    AND quantidade <> 'NaN'::numeric
    AND quantidade < 10000000000
    AND quantidade = pg_catalog.round(quantidade, 4)
  ),
  CONSTRAINT com_caixa_produtos_fora_origem_check CHECK (
    origem IN ('sku', 'alternativo', 'ocr', 'manual')
  ),
  CONSTRAINT com_caixa_produtos_fora_codigo_check CHECK (
    pg_catalog.btrim(codigo_lido) <> ''
    AND pg_catalog.btrim(codigo_normalizado) <> ''
    AND pg_catalog.btrim(descricao_sku) <> ''
    AND pg_catalog.btrim(unidade) <> ''
  ),
  CONSTRAINT com_caixa_produtos_fora_retirada_check CHECK (
    (retirada_em IS NULL AND retirada_usuario_id IS NULL)
    OR (retirada_em IS NOT NULL AND retirada_usuario_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX com_caixa_produtos_fora_requisicao_uq
  ON public.com_caixa_produtos_fora (empresa_id, requisicao_id);

CREATE INDEX com_caixa_produtos_fora_caixa_idx
  ON public.com_caixa_produtos_fora (empresa_id, caixa_id, created_at)
  WHERE retirada_em IS NULL;

COMMENT ON TABLE public.com_caixa_produtos_fora IS
  'Produto cadastrado encontrado fora da composição da caixa, antes do fechamento. Retirada é lógica. Não é leitura nem recebimento.';

ALTER TABLE public.com_caixa_produtos_fora ENABLE ROW LEVEL SECURITY;

CREATE POLICY com_caixa_produtos_fora_select ON public.com_caixa_produtos_fora
  FOR SELECT TO authenticated
  USING (
    empresa_id = public.current_user_empresa_id()
    AND (
      public.current_user_is_superadmin()
      OR public.check_permission('compras_conferencia', 'view')
      OR public.check_permission('compras_pedidos', 'view')
    )
  );

REVOKE ALL ON TABLE public.com_caixa_produtos_fora FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.com_caixa_produtos_fora TO authenticated;

ALTER TABLE public.com_caixa_fechamento_itens
  ADD COLUMN IF NOT EXISTS unidade text NULL;

COMMENT ON COLUMN public.com_caixa_fechamento_itens.unidade IS
  'Unidade histórica da divergência. Em produto fora da composição, é a unidade do cadastro no momento do registro. Não usar observacao para isso.';

CREATE OR REPLACE FUNCTION public.com_caixa_produtos_fora_integridade()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_pedido uuid;
  v_ativo boolean;
BEGIN
  SELECT c.pedido_id
    INTO v_pedido
  FROM public.com_caixas c
  WHERE c.id = NEW.caixa_id
    AND c.empresa_id = NEW.empresa_id;
  IF NOT FOUND OR v_pedido IS DISTINCT FROM NEW.pedido_id THEN
    RAISE EXCEPTION 'A caixa não pertence a este pedido nesta empresa.';
  END IF;

  SELECT COALESCE(s.ativo, true)
    INTO v_ativo
  FROM public.cad_skus s
  WHERE s.id = NEW.sku_id
    AND s.empresa_id = NEW.empresa_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O SKU informado não pertence a esta empresa.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_ativo THEN
      RAISE EXCEPTION 'O SKU está inativo.';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.com_caixa_itens ci
      JOIN public.com_pedido_itens i
        ON i.id = ci.pedido_item_id
       AND i.empresa_id = ci.empresa_id
      WHERE ci.empresa_id = NEW.empresa_id
        AND ci.caixa_id = NEW.caixa_id
        AND i.sku_id = NEW.sku_id
    ) THEN
      RAISE EXCEPTION 'O SKU pertence à composição desta caixa.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.com_caixa_produtos_fora_integridade() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER com_caixa_produtos_fora_integridade
  BEFORE INSERT OR UPDATE OF empresa_id, caixa_id, pedido_id, sku_id
  ON public.com_caixa_produtos_fora
  FOR EACH ROW
  EXECUTE FUNCTION public.com_caixa_produtos_fora_integridade();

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
    || COALESCE((
      SELECT '#' || pg_catalog.string_agg(
        f.id::text || ':' || f.sku_id::text || ':' || f.quantidade::text || ':' || f.requisicao_id::text,
        '|' ORDER BY f.created_at, f.id
      )
      FROM public.com_caixa_produtos_fora f
      WHERE f.empresa_id = p_empresa
        AND f.caixa_id = p_caixa
        AND f.retirada_em IS NULL
    ), '')
  );
$$;

COMMENT ON FUNCTION public.com_caixa_assinatura_conferencia(uuid, uuid) IS
  'Assinatura da composição, das leituras e das ocorrências ativas fora da composição. Sem ocorrência, o texto coincide com a assinatura anterior.';

REVOKE ALL ON FUNCTION public.com_caixa_assinatura_conferencia(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER com_caixa_produtos_fora_invalidar_fechamento
  AFTER INSERT OR UPDATE OR DELETE ON public.com_caixa_produtos_fora
  FOR EACH ROW
  EXECUTE FUNCTION public.com_caixa_trg_invalidar_fechamento();

CREATE OR REPLACE FUNCTION public.com_caixa_sku_json(p_empresa uuid, p_sku uuid, p_origem text, p_status text, p_mensagem text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'status', p_status,
    'origem', p_origem,
    'mensagem', p_mensagem,
    'sku_id', s.id,
    'codigo_sku', s.codigo,
    'descricao', COALESCE(NULLIF(pg_catalog.btrim(s.descricao), ''), NULLIF(pg_catalog.btrim(s.nome), ''), s.codigo),
    'unidade', s.unidade_estoque
  )
  FROM public.cad_skus s
  WHERE s.id = p_sku
    AND s.empresa_id = p_empresa;
$$;

REVOKE ALL ON FUNCTION public.com_caixa_sku_json(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.com_identificar_codigo_caixa(
  p_pedido_id uuid,
  p_caixa_id uuid,
  p_codigo text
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
  v_forn uuid;
  v_norm text;
  v_depara uuid[];
  v_oficial uuid[];
  v_sku uuid;
  v_origem text;
  v_ativo boolean;
  v_unidade_sku text;
  v_n integer;
  v_linha record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão sem autenticação.';
  END IF;
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx ->> 'empresa_id')::uuid;
  v_norm := public.hugin_normalizar_codigo_etiqueta(p_codigo);
  IF v_norm IS NULL OR v_norm = '' THEN
    RAISE EXCEPTION 'Informe o código do item.';
  END IF;

  SELECT p.fornecedor_id
    INTO v_forn
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id
    AND p.empresa_id = v_empresa;
  IF NOT FOUND OR v_forn IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.com_caixas c
    WHERE c.id = p_caixa_id
      AND c.empresa_id = v_empresa
      AND c.pedido_id = p_pedido_id
  ) THEN
    RAISE EXCEPTION 'A caixa não pertence a este pedido nesta empresa.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT d.sku_id), ARRAY[]::uuid[])
    INTO v_depara
  FROM public.cad_sku_depara d
  JOIN public.cad_skus s
    ON s.id = d.sku_id
   AND s.empresa_id = d.empresa_id
  WHERE d.empresa_id = v_empresa
    AND d.pessoa_id = v_forn
    AND COALESCE(d.ativo, true)
    AND public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro) = v_norm;

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) > 1 THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'ambiguo',
      'mensagem', 'O código corresponde a mais de um SKU deste fornecedor.'
    );
  END IF;

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) = 1 THEN
    v_sku := v_depara[1];
    v_origem := 'alternativo';
  ELSE
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT s.id), ARRAY[]::uuid[])
      INTO v_oficial
    FROM public.cad_skus s
    WHERE s.empresa_id = v_empresa
      AND (
        public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
        OR (
          NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
          AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
        )
      );
    IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) > 1 THEN
      RETURN pg_catalog.jsonb_build_object(
        'status', 'ambiguo',
        'mensagem', 'O código corresponde a mais de um SKU oficial.'
      );
    END IF;
    IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) = 1 THEN
      v_sku := v_oficial[1];
      v_origem := 'sku';
    ELSE
      RETURN pg_catalog.jsonb_build_object(
        'status', 'desconhecido',
        'mensagem', 'Este código não está cadastrado. Cadastre o produto antes de registrar a ocorrência.'
      );
    END IF;
  END IF;

  SELECT COALESCE(s.ativo, true), NULLIF(pg_catalog.btrim(s.unidade_estoque), '')
    INTO v_ativo, v_unidade_sku
  FROM public.cad_skus s
  WHERE s.id = v_sku
    AND s.empresa_id = v_empresa;

  IF NOT COALESCE(v_ativo, false) THEN
    RETURN public.com_caixa_sku_json(v_empresa, v_sku, v_origem, 'inativo', 'O SKU está inativo.');
  END IF;

  SELECT COUNT(DISTINCT ci.pedido_item_id)
    INTO v_n
  FROM public.com_caixa_itens ci
  JOIN public.com_caixas c
    ON c.id = ci.caixa_id
   AND c.empresa_id = ci.empresa_id
  JOIN public.com_pedidos p
    ON p.id = c.pedido_id
   AND p.empresa_id = ci.empresa_id
  JOIN public.com_pedido_itens i
    ON i.id = ci.pedido_item_id
   AND i.empresa_id = ci.empresa_id
   AND i.pedido_id = c.pedido_id
  WHERE ci.empresa_id = v_empresa
    AND c.pedido_id = p_pedido_id
    AND ci.caixa_id = p_caixa_id
    AND i.sku_id = v_sku
    AND p.fornecedor_id = v_forn;

  IF v_n > 1 THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'ambiguo',
      'mensagem', 'O código corresponde a mais de um item desta caixa.'
    );
  END IF;

  IF v_n = 0 THEN
    IF v_unidade_sku IS NULL THEN
      RETURN pg_catalog.jsonb_build_object(
        'status', 'sem_unidade',
        'origem', v_origem,
        'sku_id', v_sku,
        'mensagem', 'O SKU não possui unidade de estoque. Regularize o cadastro antes de registrar a ocorrência.'
      );
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.com_caixa_itens ci
      JOIN public.com_caixas c
        ON c.id = ci.caixa_id
       AND c.empresa_id = ci.empresa_id
      JOIN public.com_pedidos p
        ON p.id = c.pedido_id
       AND p.empresa_id = ci.empresa_id
      JOIN public.com_pedido_itens i
        ON i.id = ci.pedido_item_id
       AND i.empresa_id = ci.empresa_id
       AND i.pedido_id = c.pedido_id
      WHERE ci.empresa_id = v_empresa
        AND c.pedido_id = p_pedido_id
        AND ci.caixa_id IS DISTINCT FROM p_caixa_id
        AND i.sku_id = v_sku
        AND p.fornecedor_id = v_forn
    ) THEN
      RETURN public.com_caixa_sku_json(
        v_empresa, v_sku, v_origem, 'outra_caixa',
        'Este código pertence a outra caixa deste pedido.'
      );
    END IF;
    RETURN public.com_caixa_sku_json(
      v_empresa, v_sku, v_origem, 'fora',
      'O SKU não pertence a esta caixa.'
    );
  END IF;

  SELECT i.id AS pedido_item_id,
         s.id AS sku_id,
         s.codigo AS codigo_sku,
         COALESCE(NULLIF(pg_catalog.btrim(s.descricao), ''), NULLIF(pg_catalog.btrim(s.nome), ''), i.descricao) AS descricao,
         i.descricao AS descricao_fornecedor,
         i.unidade,
         ci.quantidade AS quantidade_prevista,
         COALESCE(l.quantidade_conferida, 0) AS quantidade_conferida,
         loc.codigo AS local_padrao
    INTO v_linha
  FROM public.com_caixa_itens ci
  JOIN public.com_caixas c
    ON c.id = ci.caixa_id
   AND c.empresa_id = ci.empresa_id
  JOIN public.com_pedidos p
    ON p.id = c.pedido_id
   AND p.empresa_id = ci.empresa_id
  JOIN public.com_pedido_itens i
    ON i.id = ci.pedido_item_id
   AND i.empresa_id = ci.empresa_id
   AND i.pedido_id = c.pedido_id
  JOIN public.cad_skus s
    ON s.id = i.sku_id
   AND s.empresa_id = i.empresa_id
  LEFT JOIN public.cad_locais_estoque loc
    ON loc.id = s.local_padrao_id
   AND loc.empresa_id = s.empresa_id
  LEFT JOIN LATERAL (
    SELECT SUM(r.quantidade) AS quantidade_conferida
    FROM public.com_importado_leituras r
    WHERE r.empresa_id = ci.empresa_id
      AND r.caixa_id = ci.caixa_id
      AND r.pedido_item_id = ci.pedido_item_id
  ) l ON true
  WHERE ci.empresa_id = v_empresa
    AND c.pedido_id = p_pedido_id
    AND ci.caixa_id = p_caixa_id
    AND i.sku_id = v_sku
    AND p.fornecedor_id = v_forn
  LIMIT 1;

  RETURN pg_catalog.jsonb_build_object(
    'status', CASE
      WHEN v_linha.quantidade_prevista IS NOT NULL
       AND v_linha.quantidade_conferida >= v_linha.quantidade_prevista THEN 'integral'
      ELSE 'unico'
    END,
    'origem', v_origem,
    'pedido_item_id', v_linha.pedido_item_id,
    'sku_id', v_linha.sku_id,
    'codigo_sku', v_linha.codigo_sku,
    'descricao', v_linha.descricao,
    'descricao_fornecedor', v_linha.descricao_fornecedor,
    'unidade', v_linha.unidade,
    'quantidade_prevista', v_linha.quantidade_prevista,
    'quantidade_conferida', v_linha.quantidade_conferida,
    'local_padrao', v_linha.local_padrao
  );
END;
$$;

COMMENT ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) IS
  'Identifica um código na conferência da caixa. Fora da composição devolve o SKU da própria empresa, sem gravar de-para.';

REVOKE ALL ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_identificar_codigo_caixa(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_registrar_produto_fora_caixa(
  p_caixa_id uuid,
  p_sku_id uuid,
  p_codigo_lido text,
  p_quantidade numeric,
  p_requisicao_id uuid,
  p_origem text DEFAULT 'sku',
  p_termo text DEFAULT NULL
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
  v_lido text;
  v_norm text;
  v_existente public.com_caixa_produtos_fora%ROWTYPE;
  v_caixa public.com_caixas%ROWTYPE;
  v_pedido_status text;
  v_descricao text;
  v_unidade text;
  v_codigo text;
  v_forn uuid;
  v_depara uuid[];
  v_oficial uuid[];
  v_origem text;
  v_termo text;
  v_candidatos integer;
  v_resolvido uuid;
  v_resolvido_ativo boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão sem autenticação.';
  END IF;
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx ->> 'empresa_id')::uuid;
  v_usuario := (v_ctx ->> 'usuario_id')::uuid;

  IF p_requisicao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da requisição.';
  END IF;
  IF p_sku_id IS NULL THEN
    RAISE EXCEPTION 'Informe o SKU cadastrado.';
  END IF;
  IF p_quantidade IS NULL
     OR p_quantidade = 'NaN'::numeric
     OR p_quantidade <= 0
     OR p_quantidade >= 10000000000
     OR p_quantidade IS DISTINCT FROM pg_catalog.round(p_quantidade, 4) THEN
    RAISE EXCEPTION 'Informe uma quantidade maior que zero, finita e compatível com numeric(14,4).';
  END IF;
  v_origem := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_origem, 'sku')));
  IF v_origem NOT IN ('sku', 'alternativo', 'ocr', 'manual') THEN
    RAISE EXCEPTION 'Origem de identificação inválida.';
  END IF;
  v_termo := NULLIF(pg_catalog.btrim(COALESCE(p_termo, '')), '');
  v_lido := pg_catalog.btrim(COALESCE(p_codigo_lido, ''));
  v_norm := public.hugin_normalizar_codigo_etiqueta(v_lido);
  IF v_norm IS NULL OR v_norm = '' THEN
    RAISE EXCEPTION 'Informe o código do item.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-leitura:' || p_requisicao_id::text)
  );

  SELECT *
    INTO v_existente
  FROM public.com_caixa_produtos_fora f
  WHERE f.empresa_id = v_empresa
    AND f.requisicao_id = p_requisicao_id;

  IF FOUND THEN
    IF v_existente.caixa_id IS DISTINCT FROM p_caixa_id
       OR v_existente.sku_id IS DISTINCT FROM p_sku_id
       OR v_existente.codigo_normalizado IS DISTINCT FROM v_norm
       OR v_existente.quantidade IS DISTINCT FROM p_quantidade
       OR v_existente.origem IS DISTINCT FROM v_origem THEN
      RAISE EXCEPTION 'Esta requisição já foi usada com dados diferentes.';
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'id', v_existente.id,
      'sku_id', v_existente.sku_id,
      'codigo_lido', v_existente.codigo_lido,
      'descricao', v_existente.descricao_sku,
      'unidade', v_existente.unidade,
      'quantidade', v_existente.quantidade,
      'origem', v_existente.origem,
      'retirada', v_existente.retirada_em IS NOT NULL,
      'retirada_em', v_existente.retirada_em
    );
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || p_caixa_id::text)
  );

  SELECT *
    INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id
    AND c.empresa_id = v_empresa
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caixa não encontrada.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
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

  SELECT s.codigo,
         COALESCE(NULLIF(pg_catalog.btrim(s.descricao), ''), NULLIF(pg_catalog.btrim(s.nome), ''), s.codigo),
         NULLIF(pg_catalog.btrim(s.unidade_estoque), '')
    INTO v_codigo, v_descricao, v_unidade
  FROM public.cad_skus s
  WHERE s.id = p_sku_id
    AND s.empresa_id = v_empresa
    AND COALESCE(s.ativo, true);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'O SKU informado não está ativo nesta empresa.';
  END IF;
  IF v_unidade IS NULL THEN
    RAISE EXCEPTION 'O SKU não possui unidade de estoque. Regularize o cadastro antes de registrar a ocorrência.';
  END IF;

  SELECT p.fornecedor_id
    INTO v_forn
  FROM public.com_pedidos p
  WHERE p.id = v_caixa.pedido_id
    AND p.empresa_id = v_empresa;
  IF v_forn IS NULL THEN
    RAISE EXCEPTION 'O pedido não tem fornecedor.';
  END IF;

  IF v_origem = 'manual' THEN
    IF v_termo IS NULL OR pg_catalog.char_length(v_termo) < 2 THEN
      RAISE EXCEPTION 'Informe o termo da identificação manual.';
    END IF;

    -- Mesma prioridade de com_identificar_codigo_caixa: de-para ativo do fornecedor, depois código oficial.
    -- O termo não substitui a identidade do código originalmente bipado. Não grava de-para.
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT d.sku_id), ARRAY[]::uuid[])
      INTO v_depara
    FROM public.cad_sku_depara d
    JOIN public.cad_skus s
      ON s.id = d.sku_id
     AND s.empresa_id = d.empresa_id
    WHERE d.empresa_id = v_empresa
      AND d.pessoa_id = v_forn
      AND COALESCE(d.ativo, true)
      AND public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro) = v_norm;

    IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) > 1 THEN
      RAISE EXCEPTION 'O código corresponde a mais de um SKU deste fornecedor.';
    END IF;

    IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) = 1 THEN
      v_resolvido := v_depara[1];
    ELSE
      SELECT COALESCE(pg_catalog.array_agg(DISTINCT s.id), ARRAY[]::uuid[])
        INTO v_oficial
      FROM public.cad_skus s
      WHERE s.empresa_id = v_empresa
        AND (
          public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
          OR (
            NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
            AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
          )
        );
      IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) > 1 THEN
        RAISE EXCEPTION 'O código corresponde a mais de um SKU oficial.';
      END IF;
      IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) = 1 THEN
        v_resolvido := v_oficial[1];
      END IF;
    END IF;

    IF v_resolvido IS NOT NULL THEN
      SELECT COALESCE(s.ativo, true)
        INTO v_resolvido_ativo
      FROM public.cad_skus s
      WHERE s.id = v_resolvido
        AND s.empresa_id = v_empresa;
      IF NOT COALESCE(v_resolvido_ativo, false) THEN
        RAISE EXCEPTION 'O código lido identifica um SKU inativo.';
      END IF;
      IF v_resolvido IS DISTINCT FROM p_sku_id THEN
        RAISE EXCEPTION 'O código lido não corresponde ao SKU informado nesta empresa.';
      END IF;
    ELSE
      SELECT COUNT(*)
        INTO v_candidatos
      FROM public.cad_skus s
      WHERE s.empresa_id = v_empresa
        AND COALESCE(s.ativo, true)
        AND s.id = p_sku_id
        AND (
          public.hugin_normalizar_codigo_etiqueta(s.codigo) = public.hugin_normalizar_codigo_etiqueta(v_termo)
          OR (
            NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
            AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = public.hugin_normalizar_codigo_etiqueta(v_termo)
          )
          OR pg_catalog.strpos(pg_catalog.lower(COALESCE(s.descricao, '')), pg_catalog.lower(v_termo)) > 0
          OR pg_catalog.strpos(pg_catalog.lower(COALESCE(s.nome, '')), pg_catalog.lower(v_termo)) > 0
        );
      IF v_candidatos IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'A identificação manual não autoriza este SKU. Não há gravação de de-para.';
      END IF;
    END IF;
  ELSE
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT d.sku_id), ARRAY[]::uuid[])
    INTO v_depara
  FROM public.cad_sku_depara d
  JOIN public.cad_skus s
    ON s.id = d.sku_id
   AND s.empresa_id = d.empresa_id
  WHERE d.empresa_id = v_empresa
    AND d.pessoa_id = v_forn
    AND COALESCE(d.ativo, true)
    AND public.hugin_normalizar_codigo_etiqueta(d.codigo_parceiro) = v_norm;

  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) > 1 THEN
    RAISE EXCEPTION 'O código corresponde a mais de um SKU deste fornecedor.';
  END IF;
  IF COALESCE(pg_catalog.array_length(v_depara, 1), 0) = 1 THEN
    IF v_depara[1] IS DISTINCT FROM p_sku_id THEN
      RAISE EXCEPTION 'O código lido não corresponde ao SKU informado nesta empresa.';
    END IF;
  ELSE
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT s.id), ARRAY[]::uuid[])
      INTO v_oficial
    FROM public.cad_skus s
    WHERE s.empresa_id = v_empresa
      AND (
        public.hugin_normalizar_codigo_etiqueta(s.codigo) = v_norm
        OR (
          NULLIF(pg_catalog.btrim(s.codigo_barras), '') IS NOT NULL
          AND public.hugin_normalizar_codigo_etiqueta(s.codigo_barras) = v_norm
        )
      );
    IF COALESCE(pg_catalog.array_length(v_oficial, 1), 0) IS DISTINCT FROM 1
       OR v_oficial[1] IS DISTINCT FROM p_sku_id THEN
      RAISE EXCEPTION 'O código lido não corresponde ao SKU informado nesta empresa.';
    END IF;
  END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.com_caixa_itens ci
    JOIN public.com_pedido_itens i
      ON i.id = ci.pedido_item_id
     AND i.empresa_id = ci.empresa_id
    WHERE ci.empresa_id = v_empresa
      AND ci.caixa_id = v_caixa.id
      AND i.sku_id = p_sku_id
  ) THEN
    RAISE EXCEPTION 'O SKU pertence à composição desta caixa.';
  END IF;

  INSERT INTO public.com_caixa_produtos_fora (
    empresa_id, caixa_id, pedido_id, requisicao_id, sku_id,
    codigo_lido, codigo_normalizado, descricao_sku, unidade, quantidade, origem, usuario_id
  ) VALUES (
    v_empresa, v_caixa.id, v_caixa.pedido_id, p_requisicao_id, p_sku_id,
    v_lido, v_norm, v_descricao, v_unidade, p_quantidade, v_origem, v_usuario
  )
  RETURNING * INTO v_existente;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'id', v_existente.id,
    'sku_id', v_existente.sku_id,
    'codigo_sku', v_codigo,
    'codigo_lido', v_existente.codigo_lido,
    'descricao', v_existente.descricao_sku,
    'unidade', v_existente.unidade,
    'quantidade', v_existente.quantidade,
    'origem', v_existente.origem,
    'retirada', false,
    'retirada_em', NULL
  );
END;
$$;

COMMENT ON FUNCTION public.com_registrar_produto_fora_caixa(uuid, uuid, text, numeric, uuid, text, text) IS
  'Registra produto cadastrado fora da composição. Idempotente por requisição e devolve o estado, inclusive se já retirada. Origem manual resolve o código bipado na mesma prioridade da identificação: o mesmo SKU passa; outro SKU, SKU inativo ou código ambíguo são recusados; código desconhecido exige termo e SKU ativo, sem gravar de-para. Não grava leitura, recebimento nem estoque.';

REVOKE ALL ON FUNCTION public.com_registrar_produto_fora_caixa(uuid, uuid, text, numeric, uuid, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_registrar_produto_fora_caixa(uuid, uuid, text, numeric, uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_retirar_produto_fora_caixa(
  p_caixa_id uuid,
  p_ocorrencia_id uuid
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
  v_row public.com_caixa_produtos_fora%ROWTYPE;
  v_status text;
  v_pedido uuid;
  v_pedido_status text;
  v_ja_retirada boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão sem autenticação.';
  END IF;
  IF p_caixa_id IS NULL OR p_ocorrencia_id IS NULL THEN
    RAISE EXCEPTION 'Informe a caixa e a ocorrência.';
  END IF;
  v_ctx := public.com_importado_exigir_acesso();
  v_empresa := (v_ctx ->> 'empresa_id')::uuid;
  v_usuario := (v_ctx ->> 'usuario_id')::uuid;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':caixa-fechamento:' || p_caixa_id::text)
  );

  SELECT *
    INTO v_row
  FROM public.com_caixa_produtos_fora f
  WHERE f.id = p_ocorrencia_id
    AND f.empresa_id = v_empresa
    AND f.caixa_id = p_caixa_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ocorrência não encontrada nesta caixa.';
  END IF;
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);

  SELECT c.status, c.pedido_id
    INTO v_status, v_pedido
  FROM public.com_caixas c
  WHERE c.id = p_caixa_id
    AND c.empresa_id = v_empresa
    AND c.pedido_id = v_row.pedido_id
  FOR UPDATE;
  IF NOT FOUND OR v_pedido IS DISTINCT FROM v_row.pedido_id THEN
    RAISE EXCEPTION 'A caixa não pertence a este pedido nesta empresa.';
  END IF;
  IF v_status IS DISTINCT FROM 'aberta' THEN
    RAISE EXCEPTION 'Esta caixa não está aberta para conferência.';
  END IF;

  SELECT p.status
    INTO v_pedido_status
  FROM public.com_pedidos p
  WHERE p.id = v_pedido
    AND p.empresa_id = v_empresa;
  IF v_pedido_status IS NULL OR v_pedido_status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Este pedido não está em conferência.';
  END IF;

  v_ja_retirada := v_row.retirada_em IS NOT NULL;
  IF NOT v_ja_retirada THEN
    UPDATE public.com_caixa_produtos_fora
    SET retirada_em = pg_catalog.now(),
        retirada_usuario_id = v_usuario
    WHERE id = v_row.id
      AND empresa_id = v_empresa
      AND caixa_id = p_caixa_id
      AND retirada_em IS NULL
    RETURNING * INTO v_row;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', v_ja_retirada,
    'id', v_row.id,
    'retirada', true,
    'retirada_em', v_row.retirada_em
  );
END;
$$;

COMMENT ON FUNCTION public.com_retirar_produto_fora_caixa(uuid, uuid) IS
  'Retira logicamente a ocorrência da caixa informada. A repetição devolve o mesmo estado, sem reativar a linha.';

REVOKE ALL ON FUNCTION public.com_retirar_produto_fora_caixa(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_retirar_produto_fora_caixa(uuid, uuid) TO authenticated;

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
  PERFORM public.com_caixa_exigir_modelo_atlas(v_empresa);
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

  IF EXISTS (
    SELECT 1
    FROM public.com_caixa_produtos_fora f
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa.id
      AND f.retirada_em IS NULL
    GROUP BY f.sku_id
    HAVING COUNT(DISTINCT pg_catalog.btrim(f.unidade)) > 1
        OR BOOL_OR(NULLIF(pg_catalog.btrim(f.unidade), '') IS NULL)
  ) THEN
    RAISE EXCEPTION 'O mesmo SKU foi registrado com unidades incompatíveis ou sem unidade. Regularize o cadastro antes de solicitar o fechamento.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.com_caixa_produtos_fora f
    JOIN public.com_caixa_fechamento_itens i
      ON i.fechamento_id = v_id
     AND i.empresa_id = v_empresa
     AND i.tipo = 'produto_diferente'
     AND pg_catalog.lower(i.codigo_normalizado) = pg_catalog.lower('sku:' || f.sku_id::text)
     AND i.sku_id IS DISTINCT FROM f.sku_id
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa.id
      AND f.retirada_em IS NULL
  ) THEN
    RAISE EXCEPTION 'A identidade canônica do SKU colide com um produto diferente já registrado. Regularize o código.';
  END IF;

  INSERT INTO public.com_caixa_fechamento_itens (
    empresa_id, fechamento_id, tipo, quantidade_encontrada,
    codigo_lido, codigo_normalizado, descricao_informada, sku_id, unidade
  )
  SELECT v_empresa,
         v_id,
         'produto_diferente',
         g.quantidade,
         g.codigo_lido,
         'sku:' || g.sku_id::text,
         g.descricao_sku,
         g.sku_id,
         g.unidade
  FROM (
    SELECT DISTINCT ON (f.sku_id)
           f.sku_id,
           f.codigo_lido,
           f.descricao_sku,
           f.unidade,
           pg_catalog.sum(f.quantidade) OVER (PARTITION BY f.sku_id) AS quantidade
    FROM public.com_caixa_produtos_fora f
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa.id
      AND f.retirada_em IS NULL
    ORDER BY f.sku_id, f.created_at, f.id
  ) g;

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
  'Abre a análise da caixa. Soma ocorrências ativas do mesmo SKU só quando a unidade histórica é a mesma e grava essa unidade em campo próprio.';

REVOKE ALL ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_solicitar_fechamento_caixa(uuid) TO authenticated;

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
        'unidade', i.unidade,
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

COMMENT ON FUNCTION public.com_caixa_fechamento_json(uuid, uuid) IS
  'JSON do fechamento. A unidade histórica vai no campo unidade. Registros antigos podem tê-la só no prefixo da observacao.';

REVOKE ALL ON FUNCTION public.com_caixa_fechamento_json(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.com_caixa_fechamento_item_identidade()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NEW.tipo = 'produto_diferente'
     AND NEW.codigo_normalizado IS NOT NULL
     AND NEW.codigo_normalizado ~* '^sku:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     AND (
       NEW.sku_id IS NULL
       OR pg_catalog.lower(NEW.codigo_normalizado) IS DISTINCT FROM pg_catalog.lower('sku:' || NEW.sku_id::text)
     ) THEN
    RAISE EXCEPTION 'O código colide com a identidade canônica de um SKU. Regularize o código antes de registrar.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.com_caixa_fechamento_item_identidade() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS com_caixa_fechamento_item_identidade ON public.com_caixa_fechamento_itens;
CREATE TRIGGER com_caixa_fechamento_item_identidade
  BEFORE INSERT OR UPDATE OF codigo_normalizado, sku_id, tipo
  ON public.com_caixa_fechamento_itens
  FOR EACH ROW
  EXECUTE FUNCTION public.com_caixa_fechamento_item_identidade();
