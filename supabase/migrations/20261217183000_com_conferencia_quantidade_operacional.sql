-- B05.10.2-R2. Quantidade operacional da conferência após reversão.
-- Leitura classificada ocupa só a aceita líquida (quantidade_recebida - quantidade_revertida).
-- Leitura pendente ocupa a quantidade física. Excedente já classificado não volta a pendente.

CREATE OR REPLACE FUNCTION public.com_leitura_quantidade_operacional(
  p_quantidade numeric,
  p_quantidade_recebida numeric,
  p_quantidade_excedente numeric,
  p_quantidade_revertida numeric
)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p_quantidade_recebida IS NOT NULL OR p_quantidade_excedente IS NOT NULL THEN
      GREATEST(COALESCE(p_quantidade_recebida, 0) - COALESCE(p_quantidade_revertida, 0), 0)
    ELSE COALESCE(p_quantidade, 0)
  END;
$$;

COMMENT ON FUNCTION public.com_leitura_quantidade_operacional(numeric, numeric, numeric, numeric) IS
  'Quantidade que ocupa a conferência. Classificada: aceita líquida. Pendente: quantidade física. Não usa quantidade - revertida em leitura com excedente.';

REVOKE ALL ON FUNCTION public.com_leitura_quantidade_operacional(numeric, numeric, numeric, numeric) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_leitura_quantidade_operacional(numeric, numeric, numeric, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.com_conferencia_caixa_indicadores(
  p_empresa uuid,
  p_caixa uuid,
  p_item uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'pedido_item_id', p_item,
    'quantidade_prevista', (
      SELECT ci.quantidade
      FROM public.com_caixa_itens ci
      WHERE ci.empresa_id = p_empresa
        AND ci.caixa_id = p_caixa
        AND ci.pedido_item_id = p_item
    ),
    'quantidade_conferida', (
      SELECT COALESCE(SUM(public.com_leitura_quantidade_operacional(l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida)), 0)
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.caixa_id = p_caixa
        AND l.pedido_item_id = p_item
    ),
    'itens_conferidos', (
      SELECT COUNT(*)
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.caixa_id = p_caixa
        AND public.com_leitura_quantidade_operacional(l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida) > 0
    ),
    'unidades_conferidas', (
      SELECT COALESCE(SUM(public.com_leitura_quantidade_operacional(l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida)), 0)
      FROM public.com_importado_leituras l
      WHERE l.empresa_id = p_empresa
        AND l.caixa_id = p_caixa
    )
  );
$$;

REVOKE ALL ON FUNCTION public.com_conferencia_caixa_indicadores(uuid, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_conferencia_caixa_indicadores(uuid, uuid, uuid) TO authenticated;
