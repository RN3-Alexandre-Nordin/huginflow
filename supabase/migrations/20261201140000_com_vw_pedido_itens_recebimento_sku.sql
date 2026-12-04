-- H04: complementa a view H01 com o SKU oficial.
-- Colunas, tipos e filtros anteriores permanecem. sku_id é 0..1 por item.

CREATE OR REPLACE VIEW public.com_vw_pedido_itens_recebimento
WITH (security_invoker = true) AS
SELECT
  i.empresa_id,
  i.pedido_id,
  i.id AS pedido_item_id,
  i.descricao,
  i.quantidade,
  i.unidade,
  i.preco_unitario,
  COALESCE(r.quantidade_recebida, 0) AS quantidade_recebida,
  (i.quantidade - COALESCE(r.quantidade_recebida, 0)) AS quantidade_pendente,
  i.sku_id,
  s.codigo AS sku_codigo
FROM public.com_pedido_itens i
LEFT JOIN LATERAL (
  SELECT SUM(ri.quantidade) AS quantidade_recebida
  FROM public.com_recebimento_itens ri
  WHERE ri.empresa_id = i.empresa_id
    AND ri.pedido_item_id = i.id
) r ON true
LEFT JOIN public.cad_skus s
  ON s.id = i.sku_id
 AND s.empresa_id = i.empresa_id
WHERE i.empresa_id = public.current_user_empresa_id()
  AND public.check_permission('compras_pedidos', 'view');

COMMENT ON VIEW public.com_vw_pedido_itens_recebimento IS
  'Item comercial do pedido com quantidade recebida (SUM de com_recebimento_itens), pendente, sku_id e código oficial. security_invoker preserva o RLS. Só a empresa autenticada e compras_pedidos/view. Uma linha por item. Não gravar por esta view.';

REVOKE ALL ON public.com_vw_pedido_itens_recebimento FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.com_vw_pedido_itens_recebimento TO authenticated;
