ALTER TABLE public.com_config
  ADD COLUMN IF NOT EXISTS fornecedor_importacao_id uuid REFERENCES public.crm_leads(id);

COMMENT ON COLUMN public.com_config.fornecedor_importacao_id IS
  'Fornecedor desta empresa usado na importação de pedidos importados. A importação não pede seleção repetida e não aceita lead de outro tenant.';
