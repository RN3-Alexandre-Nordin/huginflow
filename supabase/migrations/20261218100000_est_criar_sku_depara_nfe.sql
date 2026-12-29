-- Criação atômica de SKU + de-para + conversão de UM a partir da NF-e.
-- Não altera RLS. A função é SECURITY DEFINER e repete o gate da entrada
-- (estoque / estoque_entradas / compras_notas), com empresa_id do usuário autenticado.
-- Código informado não recebe sufixo. Falha em qualquer etapa desfaz a transação.

CREATE OR REPLACE FUNCTION public.est_criar_sku_depara_nfe(
  p_pessoa_id uuid,
  p_codigo_parceiro text,
  p_descricao text,
  p_unidade_origem text,
  p_unidade_estoque text,
  p_fator numeric,
  p_ncm text,
  p_cest text,
  p_codigo_barras text,
  p_valor_unitario numeric,
  p_codigo_sku text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_empresa uuid;
  v_codigo text;
  v_nome text;
  v_origem text;
  v_estoque text;
  v_parceiro text;
  v_sku uuid;
  v_constraint text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sessão ausente.');
  END IF;

  IF NOT (
    public.check_permission('estoque_entradas', 'create')
    OR public.check_permission('estoque', 'edit')
    OR public.check_permission('estoque', 'create')
    OR public.check_permission('compras_notas', 'create')
    OR public.check_permission('compras_notas', 'edit')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sem permissão.');
  END IF;

  SELECT u.empresa_id
    INTO v_empresa
  FROM public.usuarios u
  WHERE u.auth_user_id = auth.uid()
    AND COALESCE(u.ativo, true)
  LIMIT 1;

  IF v_empresa IS NULL OR p_pessoa_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Fornecedor inválido para esta empresa.');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_leads l
    WHERE l.id = p_pessoa_id
      AND l.empresa_id = v_empresa
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Fornecedor inválido para esta empresa.');
  END IF;

  v_parceiro := btrim(COALESCE(p_codigo_parceiro, ''));
  v_codigo := btrim(COALESCE(p_codigo_sku, ''));
  v_nome := left(btrim(COALESCE(p_descricao, '')), 200);
  v_origem := upper(btrim(COALESCE(p_unidade_origem, '')));
  v_estoque := upper(btrim(COALESCE(p_unidade_estoque, '')));

  IF v_parceiro = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Código do fornecedor ausente.');
  END IF;
  IF v_codigo = '' OR char_length(v_codigo) > 60 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Informe o código do SKU (até 60 caracteres).');
  END IF;
  IF v_nome = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Descrição do item ausente.');
  END IF;
  IF v_origem = '' OR char_length(v_origem) > 12 OR v_estoque = '' OR char_length(v_estoque) > 12 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Confirme a unidade de estoque.');
  END IF;
  IF v_origem <> v_estoque AND (p_fator IS NULL OR p_fator <= 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Informe o fator de conversão (UM da NF-e → UM de estoque).');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.cad_skus s
    WHERE s.empresa_id = v_empresa
      AND s.codigo = v_codigo
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', format('Já existe um SKU com o código %s nesta empresa. Informe outro código ou vincule o SKU existente.', v_codigo)
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.cad_sku_depara d
    WHERE d.empresa_id = v_empresa
      AND d.pessoa_id = p_pessoa_id
      AND d.codigo_parceiro = v_parceiro
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Já existe de-para deste fornecedor para o código informado. Vincule o SKU existente.'
    );
  END IF;

  INSERT INTO public.cad_skus (
    empresa_id,
    codigo,
    nome,
    nome_fiscal,
    tipo,
    natureza,
    codigo_barras,
    unidade_venda,
    unidade_compra,
    unidade_estoque,
    preco_custo,
    controla_estoque,
    ncm,
    cest,
    fornecedor_padrao_id,
    ativo,
    updated_at
  ) VALUES (
    v_empresa,
    v_codigo,
    v_nome,
    v_nome,
    'produto',
    'fisico',
    NULLIF(btrim(COALESCE(p_codigo_barras, '')), ''),
    v_estoque,
    v_origem,
    v_estoque,
    p_valor_unitario,
    true,
    NULLIF(btrim(COALESCE(p_ncm, '')), ''),
    NULLIF(btrim(COALESCE(p_cest, '')), ''),
    p_pessoa_id,
    true,
    pg_catalog.now()
  )
  RETURNING id INTO v_sku;

  IF v_origem <> v_estoque THEN
    INSERT INTO public.cad_sku_unidade_conversao (
      empresa_id,
      sku_id,
      unidade_origem,
      unidade_destino,
      fator_conversao,
      updated_at
    ) VALUES (
      v_empresa,
      v_sku,
      v_origem,
      v_estoque,
      p_fator,
      pg_catalog.now()
    );
  END IF;

  INSERT INTO public.cad_sku_depara (
    empresa_id,
    pessoa_id,
    sku_id,
    codigo_parceiro,
    observacao,
    ativo,
    updated_at
  ) VALUES (
    v_empresa,
    p_pessoa_id,
    v_sku,
    v_parceiro,
    left(CASE
      WHEN btrim(COALESCE(p_descricao, '')) <> '' THEN 'NF-e: ' || btrim(p_descricao)
      ELSE 'Criado na entrada por XML NF-e'
    END, 240),
    true,
    pg_catalog.now()
  );

  RETURN jsonb_build_object(
    'ok', true,
    'sku', jsonb_build_object(
      'id', v_sku,
      'codigo', v_codigo,
      'nome', v_nome,
      'unidade_estoque', v_estoque
    )
  );
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'cad_skus_empresa_codigo_uq' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', format('Já existe um SKU com o código %s nesta empresa. Informe outro código ou vincule o SKU existente.', v_codigo)
      );
    END IF;
    IF v_constraint IN ('cad_sku_depara_pessoa_codigo_uq', 'cad_sku_depara_sku_pessoa_uq') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'Já existe de-para conflitante para este SKU/parceiro. Nada foi gravado.'
      );
    END IF;
    IF v_constraint = 'cad_sku_um_conv_par_uq' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'Já existe conversão desta unidade para o SKU. Nada foi gravado.'
      );
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'Conflito ao gravar o SKU. Nada foi gravado.');
  WHEN check_violation THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Dados inválidos para o SKU ou para a conversão de unidade. Nada foi gravado.'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.est_criar_sku_depara_nfe(
  uuid, text, text, text, text, numeric, text, text, text, numeric, text
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.est_criar_sku_depara_nfe(
  uuid, text, text, text, text, numeric, text, text, text, numeric, text
) TO authenticated;
