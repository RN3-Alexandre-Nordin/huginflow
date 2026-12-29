-- Motor transacional de reversão de recebimento.
-- Histórico comercial e movimentações originais permanecem.
-- Estoque só muda por est_registrar_movimento_atomico (saída compensatória).

ALTER TABLE public.com_recebimento_itens
  ADD COLUMN IF NOT EXISTS quantidade_revertida numeric NOT NULL DEFAULT 0;

ALTER TABLE public.com_recebimento_itens
  DROP CONSTRAINT IF EXISTS com_recebimento_itens_revertida_check;

ALTER TABLE public.com_recebimento_itens
  ADD CONSTRAINT com_recebimento_itens_revertida_check
  CHECK (quantidade_revertida >= 0 AND quantidade_revertida <= quantidade);

ALTER TABLE public.com_importado_leituras
  ADD COLUMN IF NOT EXISTS quantidade_revertida numeric NOT NULL DEFAULT 0;

ALTER TABLE public.com_importado_leituras
  DROP CONSTRAINT IF EXISTS com_importado_leituras_revertida_check;

ALTER TABLE public.com_importado_leituras
  ADD CONSTRAINT com_importado_leituras_revertida_check
  CHECK (
    quantidade_revertida >= 0
    AND (quantidade_recebida IS NULL OR quantidade_revertida <= quantidade_recebida)
  );

ALTER TABLE public.com_caixas
  ADD COLUMN IF NOT EXISTS ciclo_conferencia integer NOT NULL DEFAULT 1;

ALTER TABLE public.com_caixas
  DROP CONSTRAINT IF EXISTS com_caixas_ciclo_check;

ALTER TABLE public.com_caixas
  ADD CONSTRAINT com_caixas_ciclo_check CHECK (ciclo_conferencia >= 1);

ALTER TABLE public.com_caixa_efetivacoes
  ADD COLUMN IF NOT EXISTS ciclo integer NOT NULL DEFAULT 1;

ALTER TABLE public.com_caixa_efetivacoes
  DROP CONSTRAINT IF EXISTS com_caixa_efetivacoes_ciclo_check;

ALTER TABLE public.com_caixa_efetivacoes
  ADD CONSTRAINT com_caixa_efetivacoes_ciclo_check CHECK (ciclo >= 1);

DROP INDEX IF EXISTS public.com_caixa_efetivacoes_caixa_uq;

CREATE UNIQUE INDEX IF NOT EXISTS com_caixa_efetivacoes_caixa_ciclo_uq
  ON public.com_caixa_efetivacoes (empresa_id, caixa_id, ciclo);

COMMENT ON COLUMN public.com_recebimento_itens.quantidade_revertida IS
  'Quantidade comercial revertida. A quantidade líquida é quantidade - quantidade_revertida. O registro original não é apagado.';

COMMENT ON COLUMN public.com_caixas.ciclo_conferencia IS
  'Ciclo de conferência. A efetivação antiga permanece no ciclo anterior e não pode ser reexecutada.';

CREATE TABLE IF NOT EXISTS public.com_recebimento_reversoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  solicitacao_id uuid NOT NULL,
  pedido_id uuid NOT NULL,
  tipo text NOT NULL,
  recebimento_item_id uuid,
  caixa_id uuid,
  motivo text NOT NULL,
  operador_usuario_id uuid,
  status_anterior text NOT NULL,
  status_posterior text NOT NULL,
  resultado jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT com_recebimento_reversoes_tipo_check
    CHECK (tipo IN ('sku', 'caixa', 'pedido')),
  CONSTRAINT com_recebimento_reversoes_solicitacao_uq UNIQUE (empresa_id, solicitacao_id)
);

CREATE TABLE IF NOT EXISTS public.com_recebimento_reversao_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reversao_id uuid NOT NULL REFERENCES public.com_recebimento_reversoes (id),
  empresa_id uuid NOT NULL,
  recebimento_id uuid NOT NULL,
  recebimento_item_id uuid NOT NULL,
  leitura_id uuid,
  pedido_item_id uuid NOT NULL,
  caixa_id uuid,
  quantidade_comercial numeric NOT NULL,
  quantidade_estoque numeric,
  unidade_estoque text,
  local_id uuid,
  movimento_original_id uuid,
  movimento_compensatorio_id uuid,
  cenario text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT com_recebimento_reversao_itens_cenario_check
    CHECK (cenario IN ('sem_estoque', 'com_estoque')),
  CONSTRAINT com_recebimento_reversao_itens_qtd_check
    CHECK (quantidade_comercial > 0 AND (quantidade_estoque IS NULL OR quantidade_estoque > 0))
);

CREATE UNIQUE INDEX IF NOT EXISTS com_recebimento_reversao_movimento_uq
  ON public.com_recebimento_reversao_itens (empresa_id, movimento_original_id)
  WHERE movimento_original_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS com_recebimento_reversoes_pedido_idx
  ON public.com_recebimento_reversoes (empresa_id, pedido_id, created_at DESC);

ALTER TABLE public.com_recebimento_reversoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.com_recebimento_reversao_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS com_recebimento_reversoes_select ON public.com_recebimento_reversoes;
CREATE POLICY com_recebimento_reversoes_select ON public.com_recebimento_reversoes
  FOR SELECT TO authenticated
  USING (
    empresa_id = public.current_user_empresa_id()
    AND public.check_permission('compras_conferencia', 'view')
  );

DROP POLICY IF EXISTS com_recebimento_reversao_itens_select ON public.com_recebimento_reversao_itens;
CREATE POLICY com_recebimento_reversao_itens_select ON public.com_recebimento_reversao_itens
  FOR SELECT TO authenticated
  USING (
    empresa_id = public.current_user_empresa_id()
    AND public.check_permission('compras_conferencia', 'view')
  );

REVOKE ALL ON public.com_recebimento_reversoes FROM PUBLIC, anon;
REVOKE ALL ON public.com_recebimento_reversao_itens FROM PUBLIC, anon;
GRANT SELECT ON public.com_recebimento_reversoes TO authenticated;
GRANT SELECT ON public.com_recebimento_reversao_itens TO authenticated;

CREATE OR REPLACE FUNCTION public.com_reversao_exigir_acesso()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_auth uuid := auth.uid();
  v_usuario uuid;
  v_empresa uuid;
  v_role text;
  v_ativo boolean;
BEGIN
  IF v_auth IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  END IF;
  SELECT u.id, u.empresa_id, u.role_global, COALESCE(u.ativo, true)
    INTO STRICT v_usuario, v_empresa, v_role, v_ativo
  FROM public.usuarios u
  WHERE u.auth_user_id = v_auth;
  IF v_ativo IS NOT TRUE OR v_empresa IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  END IF;
  IF v_role IS DISTINCT FROM 'superadmin' THEN
    IF NOT (
      public.check_permission('compras_conferencia', 'delete')
      OR public.check_permission('compras_conferencia', 'edit')
    ) THEN
      RAISE EXCEPTION 'Sem permissão para reversão de recebimento.';
    END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('usuario_id', v_usuario, 'empresa_id', v_empresa);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.com_recebimento_recalcular_status(p_empresa uuid, p_pedido uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_status text;
  v_algum boolean := false;
  v_integral boolean := true;
  v_item record;
  v_qtd numeric;
BEGIN
  SELECT p.status INTO v_status
  FROM public.com_pedidos p
  WHERE p.id = p_pedido AND p.empresa_id = p_empresa
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_status = 'cancelado' THEN
    RAISE EXCEPTION 'Pedido cancelado não entra na reversão de recebimento.';
  END IF;
  FOR v_item IN
    SELECT i.id, i.quantidade
    FROM public.com_pedido_itens i
    WHERE i.empresa_id = p_empresa AND i.pedido_id = p_pedido
    ORDER BY i.id
  LOOP
    SELECT COALESCE(SUM(ri.quantidade - ri.quantidade_revertida), 0)
      INTO v_qtd
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = p_empresa AND ri.pedido_item_id = v_item.id;
    IF v_qtd > 0 THEN
      v_algum := true;
    END IF;
    IF v_item.quantidade - v_qtd > 0.0000001 THEN
      v_integral := false;
    END IF;
  END LOOP;
  v_status := CASE
    WHEN NOT v_algum THEN 'aprovado'
    WHEN v_integral THEN 'recebido'
    ELSE 'recebido_parcial'
  END;
  UPDATE public.com_pedidos
  SET status = v_status
  WHERE id = p_pedido AND empresa_id = p_empresa
    AND status IN ('aprovado', 'recebido_parcial', 'recebido');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A situação do pedido não permite reversão de recebimento.';
  END IF;
  RETURN v_status;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.com_resolver_reversao_recebimento(
  p_empresa uuid,
  p_tipo text,
  p_pedido_id uuid,
  p_recebimento_item_id uuid,
  p_caixa_id uuid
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
  v_linhas jsonb := '[]'::jsonb;
  v_impedimentos text[] := ARRAY[]::text[];
  v_com numeric;
  v_est numeric;
  v_cenario text;
  v_saldo numeric;
  v_entradas numeric;
  v_um text;
  v_sku uuid;
  v_local uuid;
  v_caixas jsonb := '[]'::jsonb;
  v_status text;
  v_algum boolean;
  v_integral boolean;
  v_qtd numeric;
  v_pedido_item record;
  v_soma_leituras numeric;
  v_liquida numeric;
BEGIN
  IF p_tipo NOT IN ('sku', 'caixa', 'pedido') THEN
    RAISE EXCEPTION 'Tipo de reversão de recebimento inválido.';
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
  IF p_tipo = 'caixa' THEN
    IF p_caixa_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.com_caixas c
      WHERE c.id = p_caixa_id AND c.empresa_id = p_empresa AND c.pedido_id = v_pedido.id
    ) THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Caixa não encontrada neste pedido.');
    END IF;
  END IF;

  FOR v_item IN
    SELECT ri.id, ri.recebimento_id, ri.pedido_item_id,
           (ri.quantidade - ri.quantidade_revertida) AS liquida,
           i.sku_id, i.unidade, s.unidade_estoque, s.codigo AS sku_codigo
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
      AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida > 0;

    IF v_soma_leituras = 0 THEN
      v_linhas := v_linhas || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'recebimento_item_id', v_item.id,
        'recebimento_id', v_item.recebimento_id,
        'pedido_item_id', v_item.pedido_item_id,
        'sku_id', v_item.sku_id,
        'leitura_id', NULL,
        'caixa_id', NULL,
        'quantidade_comercial', v_item.liquida,
        'quantidade_estoque', NULL,
        'unidade_estoque', NULL,
        'unidade_comercial', v_item.unidade,
        'local_id', NULL,
        'movimento_original_id', NULL,
        'lote_produto_id', NULL,
        'serie_id', NULL,
        'cenario', 'sem_estoque'
      ));
      CONTINUE;
    END IF;

    IF p_tipo <> 'caixa' AND abs(v_soma_leituras - v_item.liquida) > 0.0000001 THEN
      v_impedimentos := pg_catalog.array_append(
        v_impedimentos,
        'Rastreabilidade insuficiente: a quantidade comercial do item não fecha com as leituras.'
      );
      CONTINUE;
    END IF;

    v_liquida := 0;
    FOR v_leitura IN
      SELECT l.*
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.recebimento_id = v_item.recebimento_id
        AND l.pedido_item_id = v_item.pedido_item_id
        AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida > 0
        AND (p_tipo <> 'caixa' OR l.caixa_id = p_caixa_id)
      ORDER BY l.id
    LOOP
      v_com := COALESCE(v_leitura.quantidade_recebida, 0) - v_leitura.quantidade_revertida;
      v_liquida := v_liquida + v_com;
      v_cenario := NULL;
      v_mov := NULL;
      v_est := NULL;
      v_um := NULL;
      v_local := v_leitura.local_id;
      v_sku := v_item.sku_id;

      IF v_leitura.movimento_id IS NULL AND v_leitura.lote_entrada_id IS NULL THEN
        SELECT e.modalidade INTO v_modalidade
        FROM public.com_caixa_efetivacoes e
        WHERE e.empresa_id = p_empresa AND e.recebimento_id = v_item.recebimento_id
        ORDER BY e.created_at DESC
        LIMIT 1;
        IF v_modalidade = 'nenhum' THEN
          v_cenario := 'sem_estoque';
        ELSE
          v_impedimentos := pg_catalog.array_append(
            v_impedimentos,
            'Rastreabilidade insuficiente: a leitura não tem movimentação e o recebimento não é sem entrada de estoque.'
          );
          CONTINUE;
        END IF;
      ELSIF v_leitura.movimento_id IS NULL THEN
        v_impedimentos := pg_catalog.array_append(
          v_impedimentos,
          'Rastreabilidade insuficiente: há lote de entrada sem movimentação vinculada à leitura.'
        );
        CONTINUE;
      ELSE
        SELECT * INTO v_mov
        FROM public.est_movimentos m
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
        v_est := v_mov.quantidade;
        v_um := COALESCE(NULLIF(pg_catalog.btrim(v_entrada.unidade_estoque), ''), NULLIF(pg_catalog.btrim(v_item.unidade_estoque), ''));
        IF v_um IS NULL OR v_est IS NULL OR v_est <= 0 THEN
          v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: unidade ou quantidade de estoque ausente.');
          CONTINUE;
        END IF;
        IF abs((v_com * COALESCE(v_entrada.fator_conversao, 1)) - v_est) > 0.0001
           AND v_entrada.fator_conversao IS NOT NULL THEN
          v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: a conversão de unidade não confere com a movimentação original.');
          CONTINUE;
        END IF;
        v_local := v_mov.local_id;
        SELECT s.quantidade INTO v_saldo
        FROM public.est_saldos s
        WHERE s.empresa_id = p_empresa
          AND s.sku_id = v_mov.sku_id
          AND s.local_id = v_mov.local_id
          AND s.lote_produto_id IS NOT DISTINCT FROM v_mov.lote_produto_id
          AND s.serie_id IS NOT DISTINCT FROM v_mov.serie_id;
        v_saldo := COALESCE(v_saldo, 0);
        SELECT COALESCE(SUM(m.quantidade), 0) INTO v_entradas
        FROM public.est_movimentos m
        WHERE m.empresa_id = p_empresa
          AND m.tipo = 'entrada'
          AND m.sku_id = v_mov.sku_id
          AND m.local_id = v_mov.local_id
          AND m.lote_produto_id IS NOT DISTINCT FROM v_mov.lote_produto_id
          AND m.serie_id IS NOT DISTINCT FROM v_mov.serie_id
          AND NOT EXISTS (
            SELECT 1 FROM public.com_recebimento_reversao_itens ri
            WHERE ri.empresa_id = p_empresa AND ri.movimento_original_id = m.id
          );
        IF v_saldo < v_est OR v_saldo < v_entradas THEN
          v_impedimentos := pg_catalog.array_append(
            v_impedimentos,
            'Saldo insuficiente para reverter a quantidade original sem consumir estoque de outro recebimento.'
          );
          CONTINUE;
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.com_recebimento_reversao_itens ri
          WHERE ri.empresa_id = p_empresa AND ri.movimento_original_id = v_mov.id
        ) THEN
          v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Esta movimentação já possui saída compensatória.');
          CONTINUE;
        END IF;
        v_cenario := 'com_estoque';
      END IF;

      IF v_cenario IS NULL THEN
        CONTINUE;
      END IF;

      v_linhas := v_linhas || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'recebimento_item_id', v_item.id,
        'recebimento_id', v_item.recebimento_id,
        'pedido_item_id', v_item.pedido_item_id,
        'sku_id', v_sku,
        'leitura_id', v_leitura.id,
        'caixa_id', v_leitura.caixa_id,
        'quantidade_comercial', v_com,
        'quantidade_estoque', v_est,
        'unidade_estoque', v_um,
        'unidade_comercial', v_item.unidade,
        'local_id', v_local,
        'movimento_original_id', v_leitura.movimento_id,
        'lote_produto_id', v_mov.lote_produto_id,
        'serie_id', v_mov.serie_id,
        'cenario', v_cenario
      ));
    END LOOP;

    IF p_tipo = 'caixa' AND v_liquida > v_item.liquida + 0.0000001 THEN
      v_impedimentos := pg_catalog.array_append(v_impedimentos, 'Rastreabilidade insuficiente: as leituras da caixa excedem a quantidade líquida do item.');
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

  v_algum := false;
  v_integral := true;
  FOR v_pedido_item IN
    SELECT i.id, i.quantidade
    FROM public.com_pedido_itens i
    WHERE i.empresa_id = p_empresa AND i.pedido_id = v_pedido.id
  LOOP
    SELECT COALESCE(SUM(ri.quantidade - ri.quantidade_revertida), 0) INTO v_qtd
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = p_empresa AND ri.pedido_item_id = v_pedido_item.id;
    v_qtd := v_qtd - COALESCE((
      SELECT SUM((ln->>'quantidade_comercial')::numeric)
      FROM pg_catalog.jsonb_array_elements(v_linhas) ln
      WHERE (ln->>'pedido_item_id')::uuid = v_pedido_item.id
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
      SELECT (ln->>'caixa_id')::uuid
      FROM pg_catalog.jsonb_array_elements(v_linhas) ln
      WHERE ln->>'caixa_id' IS NOT NULL
    );

  RETURN pg_catalog.jsonb_build_object(
    'ok', pg_catalog.cardinality(v_impedimentos) = 0,
    'pedido_id', v_pedido.id,
    'pedido', v_pedido.numero,
    'tipo', p_tipo,
    'status_anterior', v_pedido.status,
    'status_previsto', v_status,
    'caixas', v_caixas,
    'linhas', v_linhas,
    'impedimentos', pg_catalog.to_jsonb(v_impedimentos),
    'etiquetas', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', t.id, 'status', t.status, 'leitura_id', t.leitura_id))
      FROM public.zpa_trabalhos_impressao t
      WHERE t.empresa_id = p_empresa
        AND t.leitura_id IN (
          SELECT (ln->>'leitura_id')::uuid
          FROM pg_catalog.jsonb_array_elements(v_linhas) ln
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
  p_caixa_id uuid DEFAULT NULL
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
    (v_ctx->>'empresa_id')::uuid,
    p_tipo,
    p_pedido_id,
    p_recebimento_item_id,
    p_caixa_id
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.com_reverter_recebimento(
  p_tipo text,
  p_pedido_id uuid,
  p_solicitacao_id uuid,
  p_motivo text,
  p_recebimento_item_id uuid DEFAULT NULL,
  p_caixa_id uuid DEFAULT NULL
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
       OR v_anterior.caixa_id IS DISTINCT FROM p_caixa_id THEN
      RAISE EXCEPTION 'Esta solicitação já foi usada com dados diferentes.';
    END IF;
    RETURN v_anterior.resultado || pg_catalog.jsonb_build_object('idempotente', true);
  END IF;

  PERFORM 1 FROM public.com_pedidos p
  WHERE p.id = p_pedido_id AND p.empresa_id = v_empresa
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;

  PERFORM 1 FROM public.com_pedido_itens i
  WHERE i.empresa_id = v_empresa AND i.pedido_id = p_pedido_id
  ORDER BY i.id
  FOR UPDATE;

  PERFORM 1 FROM public.com_recebimentos r
  WHERE r.empresa_id = v_empresa AND r.pedido_id = p_pedido_id
  ORDER BY r.id
  FOR UPDATE;

  PERFORM 1 FROM public.com_recebimento_itens ri
  WHERE ri.empresa_id = v_empresa
    AND ri.recebimento_id IN (
      SELECT r.id FROM public.com_recebimentos r
      WHERE r.empresa_id = v_empresa AND r.pedido_id = p_pedido_id
    )
  ORDER BY ri.id
  FOR UPDATE;

  PERFORM 1 FROM public.com_caixas c
  WHERE c.empresa_id = v_empresa AND c.pedido_id = p_pedido_id
  ORDER BY c.id
  FOR UPDATE;

  PERFORM 1 FROM public.com_importado_leituras l
  WHERE l.empresa_id = v_empresa AND l.pedido_id = p_pedido_id
  ORDER BY l.id
  FOR UPDATE;

  v_plano := public.com_resolver_reversao_recebimento(
    v_empresa, p_tipo, p_pedido_id, p_recebimento_item_id, p_caixa_id
  );
  IF COALESCE(v_plano->>'ok', 'false') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '%', COALESCE(v_plano->'impedimentos'->>0, 'Reversão de recebimento bloqueada.');
  END IF;

  PERFORM 1 FROM public.zpa_trabalhos_impressao t
  WHERE t.empresa_id = v_empresa
    AND t.leitura_id IN (
      SELECT (ln->>'leitura_id')::uuid
      FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') ln
      WHERE ln->>'leitura_id' IS NOT NULL
    )
  ORDER BY t.id
  FOR UPDATE;

  v_plano := public.com_resolver_reversao_recebimento(
    v_empresa, p_tipo, p_pedido_id, p_recebimento_item_id, p_caixa_id
  );
  IF COALESCE(v_plano->>'ok', 'false') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '%', COALESCE(v_plano->'impedimentos'->>0, 'Reversão de recebimento bloqueada.');
  END IF;

  UPDATE public.zpa_trabalhos_impressao t
  SET status = 'falha_segura',
      falha_em = pg_catalog.now(),
      motivo_falha = 'recebimento_revertido',
      updated_at = pg_catalog.now()
  WHERE t.empresa_id = v_empresa
    AND t.status = 'disponivel'
    AND t.leitura_id IN (
      SELECT (ln->>'leitura_id')::uuid
      FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') ln
      WHERE ln->>'leitura_id' IS NOT NULL
    );

  FOR v_linha IN
    SELECT value FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') AS t(value) ORDER BY value->>'leitura_id', value->>'recebimento_item_id'
  LOOP
    IF v_linha->>'leitura_id' IS NOT NULL THEN
      UPDATE public.com_importado_leituras l
      SET quantidade_revertida = l.quantidade_revertida + (v_linha->>'quantidade_comercial')::numeric
      WHERE l.id = (v_linha->>'leitura_id')::uuid
        AND l.empresa_id = v_empresa
        AND COALESCE(l.quantidade_recebida, 0) - l.quantidade_revertida >= (v_linha->>'quantidade_comercial')::numeric;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'A leitura mudou durante a reversão de recebimento.';
      END IF;
    END IF;

    UPDATE public.com_recebimento_itens ri
    SET quantidade_revertida = ri.quantidade_revertida + (v_linha->>'quantidade_comercial')::numeric
    WHERE ri.id = (v_linha->>'recebimento_item_id')::uuid
      AND ri.empresa_id = v_empresa
      AND ri.quantidade - ri.quantidade_revertida >= (v_linha->>'quantidade_comercial')::numeric;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'O item de recebimento mudou durante a reversão de recebimento.';
    END IF;

    v_mov := NULL;
    IF v_linha->>'cenario' = 'com_estoque' THEN
      SELECT COALESCE(NULLIF(pg_catalog.btrim(p.codigo_fornecedor), ''), p.numero)
        INTO v_doc
      FROM public.com_pedidos p
      WHERE p.id = p_pedido_id AND p.empresa_id = v_empresa;
      v_res := public.est_registrar_movimento_atomico(
        p_empresa_id => v_empresa,
        p_tipo => 'saida',
        p_sku_id => (v_linha->>'sku_id')::uuid,
        p_local_id => (v_linha->>'local_id')::uuid,
        p_quantidade => (v_linha->>'quantidade_estoque')::numeric,
        p_documento => v_doc,
        p_origem => 'lote_tela',
        p_motivo_codigo => 'reversao_recebimento',
        p_motivo => 'Reversão de recebimento. ' || pg_catalog.btrim(p_motivo),
        p_usuario_id => v_usuario,
        p_permitir_saldo_negativo => false,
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
      v_plano,
      '{linhas_executadas}',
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
    SET status = 'aberta',
        recebimento_id = NULL,
        ciclo_conferencia = c.ciclo_conferencia + 1
    WHERE c.id = v_caixa AND c.empresa_id = v_empresa AND c.pedido_id = p_pedido_id;

    UPDATE public.com_caixa_fechamentos f
    SET status = 'invalidada',
        observacao = COALESCE(f.observacao, '') || ' Invalidada pela reversão de recebimento.'
    WHERE f.empresa_id = v_empresa
      AND f.caixa_id = v_caixa
      AND f.status IN ('em_analise', 'aprovada');
  END LOOP;

  v_status := public.com_recebimento_recalcular_status(v_empresa, p_pedido_id);

  v_plano := v_plano || pg_catalog.jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'motivo', pg_catalog.btrim(p_motivo),
    'status_posterior', v_status,
    'operador_usuario_id', v_usuario
  );

  INSERT INTO public.com_recebimento_reversoes (
    empresa_id, solicitacao_id, pedido_id, tipo, recebimento_item_id, caixa_id,
    motivo, operador_usuario_id, status_anterior, status_posterior, resultado
  ) VALUES (
    v_empresa, p_solicitacao_id, p_pedido_id, p_tipo, p_recebimento_item_id, p_caixa_id,
    pg_catalog.btrim(p_motivo), v_usuario, v_plano->>'status_anterior', v_status, v_plano
  ) RETURNING id INTO v_id;

  INSERT INTO public.com_recebimento_reversao_itens (
    reversao_id, empresa_id, recebimento_id, recebimento_item_id, leitura_id, pedido_item_id,
    caixa_id, quantidade_comercial, quantidade_estoque, unidade_estoque, local_id,
    movimento_original_id, movimento_compensatorio_id, cenario
  )
  SELECT
    v_id, v_empresa,
    (ln->>'recebimento_id')::uuid,
    (ln->>'recebimento_item_id')::uuid,
    NULLIF(ln->>'leitura_id', '')::uuid,
    (ln->>'pedido_item_id')::uuid,
    NULLIF(ln->>'caixa_id', '')::uuid,
    (ln->>'quantidade_comercial')::numeric,
    NULLIF(ln->>'quantidade_estoque', '')::numeric,
    NULLIF(ln->>'unidade_estoque', ''),
    NULLIF(ln->>'local_id', '')::uuid,
    NULLIF(ln->>'movimento_original_id', '')::uuid,
    NULLIF(ln->>'movimento_compensatorio_id', '')::uuid,
    ln->>'cenario'
  FROM pg_catalog.jsonb_array_elements(v_plano->'linhas_executadas') ln;

  RETURN v_plano || pg_catalog.jsonb_build_object('reversao_id', v_id);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.com_registrar_recebimento_manual(
  p_pedido_id uuid,
  p_observacao text,
  p_itens jsonb,
  p_solicitacao_id uuid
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
  v_pedido public.com_pedidos%ROWTYPE;
  v_linha jsonb;
  v_item public.com_pedido_itens%ROWTYPE;
  v_ja numeric;
  v_rec uuid;
  v_status text;
  v_anterior public.com_recebimentos%ROWTYPE;
BEGIN
  IF p_solicitacao_id IS NULL THEN
    RAISE EXCEPTION 'Informe o identificador da solicitação.';
  END IF;
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  END IF;
  SELECT u.id, u.empresa_id INTO STRICT v_usuario, v_empresa
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid() AND COALESCE(u.ativo, true);
  IF v_empresa IS NULL THEN
    RAISE EXCEPTION 'Sessão sem empresa.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios u
    WHERE u.id = v_usuario AND u.role_global = 'superadmin'
  ) AND NOT (
    public.check_permission('compras_conferencia', 'create')
    OR public.check_permission('compras_conferencia', 'edit')
  ) THEN
    RAISE EXCEPTION 'Sem permissão para conferir recebimento.';
  END IF;
  v_ctx := pg_catalog.jsonb_build_object('usuario_id', v_usuario, 'empresa_id', v_empresa);

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_empresa::text || ':pedido-recebimento:' || p_pedido_id::text)
  );

  SELECT * INTO v_pedido
  FROM public.com_pedidos p
  WHERE p.id = p_pedido_id AND p.empresa_id = v_empresa
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF v_pedido.status NOT IN ('aprovado', 'recebido_parcial') THEN
    RAISE EXCEPTION 'Só é possível receber pedido aprovado ou com recebimento parcial.';
  END IF;

  SELECT * INTO v_anterior
  FROM public.com_recebimentos r
  WHERE r.empresa_id = v_empresa
    AND r.pedido_id = p_pedido_id
    AND r.observacao LIKE ('%solicitacao:' || p_solicitacao_id::text);
  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', true, 'idempotente', true, 'recebimento_id', v_anterior.id, 'status', v_pedido.status);
  END IF;

  IF pg_catalog.jsonb_typeof(p_itens) IS DISTINCT FROM 'array' OR pg_catalog.jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'Informe a quantidade recebida de ao menos um item.';
  END IF;

  INSERT INTO public.com_recebimentos (empresa_id, pedido_id, usuario_id, observacao)
  VALUES (
    v_empresa, p_pedido_id, v_usuario,
    COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), ''), 'solicitacao:' || p_solicitacao_id::text)
  )
  RETURNING id INTO v_rec;

  IF NULLIF(pg_catalog.btrim(COALESCE(p_observacao, '')), '') IS NOT NULL THEN
    UPDATE public.com_recebimentos
    SET observacao = pg_catalog.btrim(p_observacao) || ' solicitacao:' || p_solicitacao_id::text
    WHERE id = v_rec;
  END IF;

  FOR v_linha IN SELECT value FROM pg_catalog.jsonb_array_elements(p_itens) AS t(value)
  LOOP
    SELECT * INTO v_item
    FROM public.com_pedido_itens i
    WHERE i.id = (v_linha->>'pedido_item_id')::uuid
      AND i.empresa_id = v_empresa
      AND i.pedido_id = p_pedido_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item não pertence a este pedido.';
    END IF;
    IF COALESCE((v_linha->>'quantidade')::numeric, 0) <= 0 THEN
      RAISE EXCEPTION 'Quantidade recebida inválida.';
    END IF;
    SELECT COALESCE(SUM(ri.quantidade - ri.quantidade_revertida), 0) INTO v_ja
    FROM public.com_recebimento_itens ri
    WHERE ri.empresa_id = v_empresa AND ri.pedido_item_id = v_item.id;
    IF (v_linha->>'quantidade')::numeric - (v_item.quantidade - v_ja) > 0.0001 THEN
      RAISE EXCEPTION 'Quantidade recebida maior que o saldo do item.';
    END IF;
    INSERT INTO public.com_recebimento_itens (
      empresa_id, recebimento_id, pedido_item_id, quantidade, preco_nota,
      divergencia_quantidade, divergencia_preco
    ) VALUES (
      v_empresa, v_rec, v_item.id, (v_linha->>'quantidade')::numeric,
      NULLIF(v_linha->>'preco_nota', '')::numeric,
      (v_linha->>'quantidade')::numeric - v_item.quantidade,
      COALESCE(NULLIF(v_linha->>'preco_nota', '')::numeric, 0) - COALESCE(v_item.preco_unitario, 0)
    );
  END LOOP;

  v_status := public.com_recebimento_recalcular_status(v_empresa, p_pedido_id);
  IF v_status = 'aprovado' THEN
    RAISE EXCEPTION 'Informe a quantidade recebida de ao menos um item.';
  END IF;
  RETURN pg_catalog.jsonb_build_object('ok', true, 'idempotente', false, 'recebimento_id', v_rec, 'status', v_status);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.zpa_bloquear_etiqueta_recebimento_revertido()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog
AS $fn$
DECLARE
  v_rev numeric;
  v_rec numeric;
BEGIN
  SELECT l.quantidade_revertida, l.quantidade_recebida
    INTO v_rev, v_rec
  FROM public.com_importado_leituras l
  WHERE l.id = NEW.leitura_id AND l.empresa_id = NEW.empresa_id;
  IF COALESCE(v_rev, 0) > 0 AND COALESCE(v_rev, 0) >= COALESCE(v_rec, 0) AND COALESCE(v_rec, 0) > 0 THEN
    IF TG_OP = 'INSERT'
       OR (
         OLD.status IS DISTINCT FROM NEW.status
         AND NEW.status IN ('disponivel', 'reservado', 'em_execucao', 'enviado')
       ) THEN
      RAISE EXCEPTION 'Reversão de recebimento: etiqueta indisponível para este recebimento.';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS zpa_bloquear_etiqueta_recebimento_revertido ON public.zpa_trabalhos_impressao;
CREATE TRIGGER zpa_bloquear_etiqueta_recebimento_revertido
  BEFORE INSERT OR UPDATE ON public.zpa_trabalhos_impressao
  FOR EACH ROW
  EXECUTE FUNCTION public.zpa_bloquear_etiqueta_recebimento_revertido();

REVOKE ALL ON FUNCTION public.com_simular_reversao_recebimento(text, uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_reverter_recebimento(text, uuid, uuid, text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.com_registrar_recebimento_manual(uuid, text, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.com_simular_reversao_recebimento(text, uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_reverter_recebimento(text, uuid, uuid, text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.com_registrar_recebimento_manual(uuid, text, jsonb, uuid) TO authenticated;

-- Quantidade operacional passa a ser a líquida de reversões.
DO $patch$
DECLARE
  r record;
  src text;
BEGIN
  FOR r IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND pg_get_functiondef(p.oid) LIKE '%ri.quantidade)%'
      AND p.proname IN (
        'com_caixa_plano_fechamento',
        'com_confirmar_leitura_importada',
        'com_confirmar_leitura_caixa_importada',
        'com_efetivar_fechamento_caixa',
        'com_fechar_recebimento_importado',
        'com_prever_etiquetas_importado',
        'com_espelhar_funil_pedido',
        'com_rpc_relatorio'
      )
  LOOP
    src := pg_get_functiondef(r.oid);
    src := pg_catalog.replace(src, 'pg_catalog.sum(ri.quantidade)', 'pg_catalog.sum(ri.quantidade - ri.quantidade_revertida)');
    src := pg_catalog.replace(src, 'sum(ri.quantidade)', 'sum(ri.quantidade - ri.quantidade_revertida)');
    src := pg_catalog.replace(src, 'SUM(ri.quantidade)', 'SUM(ri.quantidade - ri.quantidade_revertida)');
    EXECUTE src;
  END LOOP;
END;
$patch$;

DO $patch$
DECLARE
  src text;
BEGIN
  src := pg_get_functiondef('public.com_efetivar_fechamento_caixa(uuid,uuid,text,uuid,uuid,text)'::regprocedure);
  src := pg_catalog.replace(
    src,
    'IF EXISTS (
    SELECT 1 FROM public.com_caixa_efetivacoes e
    WHERE e.empresa_id = v_empresa AND e.caixa_id = v_caixa.id
  ) THEN
    RAISE EXCEPTION ''Esta caixa já foi efetivada.'';
  END IF;',
    'IF EXISTS (
    SELECT 1 FROM public.com_caixa_efetivacoes e
    WHERE e.empresa_id = v_empresa AND e.caixa_id = v_caixa.id AND e.ciclo = v_caixa.ciclo_conferencia
  ) THEN
    RAISE EXCEPTION ''Esta caixa já foi efetivada.'';
  END IF;'
  );
  src := pg_catalog.replace(
    src,
    'WHERE id = v_caixa.id AND empresa_id = v_empresa AND status = ''aberta'' AND recebimento_id IS NULL;',
    'WHERE id = v_caixa.id AND empresa_id = v_empresa AND status = ''aberta'';'
  );
  src := pg_catalog.replace(
    src,
    'empresa_id, requisicao_id, caixa_id, fechamento_id, modalidade, local_id,
    assinatura, assinatura_previa, recebimento_id, resultado
  ) VALUES (
    v_empresa, p_requisicao_id, v_caixa.id, p_tentativa_id, v_modalidade, v_local_id,',
    'empresa_id, requisicao_id, caixa_id, ciclo, fechamento_id, modalidade, local_id,
    assinatura, assinatura_previa, recebimento_id, resultado
  ) VALUES (
    v_empresa, p_requisicao_id, v_caixa.id, v_caixa.ciclo_conferencia, p_tentativa_id, v_modalidade, v_local_id,'
  );
  src := pg_catalog.replace(
    src,
    'PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || '':caixa-fechamento:'' || p_caixa_id::text));',
    'PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || '':pedido-recebimento:'' || COALESCE((SELECT c.pedido_id::text FROM public.com_caixas c WHERE c.id = p_caixa_id AND c.empresa_id = v_empresa), p_caixa_id::text)));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_empresa::text || '':caixa-fechamento:'' || p_caixa_id::text));'
  );
  EXECUTE src;
END;
$patch$;

DO $patch$
DECLARE
  src text;
BEGIN
  src := pg_get_functiondef('public.com_caixa_plano_fechamento(uuid,uuid,uuid,text,uuid)'::regprocedure);
  src := pg_catalog.replace(
    src,
    'SELECT l.id, l.quantidade, l.quantidade_recebida, l.quantidade_excedente',
    'SELECT l.id, l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida'
  );
  src := pg_catalog.replace(
    src,
    'IF v_leitura.quantidade_recebida IS NOT NULL OR v_leitura.quantidade_excedente IS NOT NULL THEN
        v_bloqueios := pg_catalog.array_append(v_bloqueios, ''A leitura do SKU '' || v_item.codigo || '' já foi classificada.'');
        CONTINUE;
      END IF;',
    'IF v_leitura.quantidade_recebida IS NOT NULL OR v_leitura.quantidade_excedente IS NOT NULL THEN
        IF v_caixa.ciclo_conferencia > 1 THEN
          IF v_item.quantidade_caixa IS NOT NULL THEN
            v_restante_caixa := v_restante_caixa - GREATEST(COALESCE(v_leitura.quantidade_recebida, 0) - COALESCE(v_leitura.quantidade_revertida, 0), 0);
          END IF;
          CONTINUE;
        END IF;
        v_bloqueios := pg_catalog.array_append(v_bloqueios, ''A leitura do SKU '' || v_item.codigo || '' já foi classificada.'');
        CONTINUE;
      END IF;'
  );
  IF src NOT LIKE '%ciclo_conferencia > 1%' THEN
    RAISE EXCEPTION 'O plano de fechamento não foi ajustado para novo ciclo.';
  END IF;
  EXECUTE src;
END;
$patch$;

DO $patch$
DECLARE
  src text;
BEGIN
  src := pg_get_viewdef('public.com_vw_pedido_itens_recebimento'::regclass, true);
  src := pg_catalog.replace(src, 'sum(ri.quantidade)', 'sum(ri.quantidade - ri.quantidade_revertida)');
  src := pg_catalog.replace(src, 'SUM(ri.quantidade)', 'SUM(ri.quantidade - ri.quantidade_revertida)');
  EXECUTE 'CREATE OR REPLACE VIEW public.com_vw_pedido_itens_recebimento WITH (security_invoker = true) AS ' || src;
  EXECUTE 'COMMENT ON VIEW public.com_vw_pedido_itens_recebimento IS ''Quantidade recebida líquida (quantidade - quantidade_revertida). security_invoker.''';
  EXECUTE 'REVOKE ALL ON public.com_vw_pedido_itens_recebimento FROM PUBLIC, anon, authenticated, service_role';
  EXECUTE 'GRANT SELECT ON public.com_vw_pedido_itens_recebimento TO authenticated';

  src := pg_get_viewdef('public.com_vw_pedido_historico_recebimentos'::regclass, true);
  src := pg_catalog.replace(src, 'sum(ri.quantidade)', 'sum(ri.quantidade - ri.quantidade_revertida)');
  src := pg_catalog.replace(src, 'SUM(ri.quantidade)', 'SUM(ri.quantidade - ri.quantidade_revertida)');
  EXECUTE 'CREATE OR REPLACE VIEW public.com_vw_pedido_historico_recebimentos WITH (security_invoker = true) AS ' || src;
  EXECUTE 'REVOKE ALL ON public.com_vw_pedido_historico_recebimentos FROM PUBLIC, anon, authenticated, service_role';
  EXECUTE 'GRANT SELECT ON public.com_vw_pedido_historico_recebimentos TO authenticated';
END;
$patch$;
