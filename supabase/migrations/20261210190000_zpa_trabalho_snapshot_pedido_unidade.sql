-- B05.4-D2-B1: complementa print-payload/1 com pedido_numero e unidade.
-- Não altera schema, estados, reserva, idempotência nem trabalhos já gravados.
-- pedido_numero: com_pedidos.numero do pedido da leitura, na mesma empresa.
-- unidade: cad_skus.unidade_estoque do SKU do item, na mesma empresa.
-- Texto vazio quando o cadastro não informa a unidade; nenhum default é inventado.

CREATE OR REPLACE FUNCTION public.zpa_trabalho_snapshot(
  p_leitura public.com_importado_leituras,
  p_sku text,
  p_descricao text,
  p_local text,
  p_caixa text
) RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'payload_schema', 'print-payload/1',
    'template_id', 'atc-100x40',
    'template_version', 1,
    'quantity', 1,
    'label_ref', p_leitura.id::text,
    'correlation_id', p_leitura.id::text,
    'fields', jsonb_build_object(
      'sku', p_sku,
      'descricao', p_descricao,
      'quantidade', regexp_replace(trim(to_char(p_leitura.quantidade, 'FM999999990.9999')), '\.$', ''),
      'localizacao', COALESCE(p_local, ''),
      'data', to_jsonb(p_leitura.created_at),
      'codigo_caixa', COALESCE(p_caixa, ''),
      'codigo_lido', p_leitura.codigo_lido,
      'pedido_numero', COALESCE((
        SELECT NULLIF(btrim(p.numero), '')
        FROM public.com_pedidos p
        WHERE p.id = p_leitura.pedido_id
          AND p.empresa_id = p_leitura.empresa_id
      ), ''),
      'unidade', COALESCE((
        SELECT NULLIF(btrim(s.unidade_estoque), '')
        FROM public.com_pedido_itens i
        JOIN public.cad_skus s
          ON s.id = i.sku_id
         AND s.empresa_id = i.empresa_id
        WHERE i.id = p_leitura.pedido_item_id
          AND i.empresa_id = p_leitura.empresa_id
          AND i.pedido_id = p_leitura.pedido_id
      ), '')
    )
  );
$$;

REVOKE ALL ON FUNCTION public.zpa_trabalho_snapshot(public.com_importado_leituras, text, text, text, text) FROM PUBLIC, anon, authenticated;
