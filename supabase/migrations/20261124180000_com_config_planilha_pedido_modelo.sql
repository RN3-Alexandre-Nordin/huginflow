ALTER TABLE public.com_config
  ADD COLUMN IF NOT EXISTS planilha_pedido_modelo text NOT NULL DEFAULT 'hugin_padrao';

COMMENT ON COLUMN public.com_config.planilha_pedido_modelo IS
  'Layout da planilha de importação de pedidos desta empresa. Catálogo no código (não é addon).';
