-- A prévia pública não devolve identificadores internos usados só na assinatura e na efetivação.

CREATE OR REPLACE FUNCTION public.com_prever_fechamento_caixa(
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
  v_ctx jsonb;
  v_plano jsonb;
BEGIN
  v_ctx := public.com_importado_exigir_acesso();
  v_plano := public.com_caixa_plano_fechamento(
    (v_ctx->>'empresa_id')::uuid, p_caixa_id, p_tentativa_id, p_modalidade, p_local_id
  );
  v_plano := v_plano || pg_catalog.jsonb_build_object('linhas', COALESCE((
    SELECT pg_catalog.jsonb_agg(
      linha - 'sku_id' - 'saldo_comercial' - 'local_destino_id' - 'local_padrao_ativo' - 'ativo' - 'quantidade_prevista'
      ORDER BY linha->>'pedido_item_id'
    )
    FROM pg_catalog.jsonb_array_elements(v_plano->'linhas') linha
  ), '[]'::jsonb));
  RETURN v_plano - 'leituras' - 'assinatura' - 'pedido_id' - 'quantidade_recebivel_itens';
END;
$body$;

COMMENT ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) IS
  'Prévia somente leitura do fechamento da tentativa informada, com assinatura_previa e totais por unidade de estoque.';

REVOKE ALL ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.com_prever_fechamento_caixa(uuid, uuid, text, uuid) TO authenticated;
