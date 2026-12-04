-- Formato padrão da planilha de requisições (código do adaptador, por empresa)

ALTER TABLE public.est_config
  ADD COLUMN IF NOT EXISTS req_planilha_adapter text NOT NULL DEFAULT 'hugin_padrao';

ALTER TABLE public.est_config
  DROP CONSTRAINT IF EXISTS est_config_req_planilha_adapter_check;

ALTER TABLE public.est_config
  ADD CONSTRAINT est_config_req_planilha_adapter_check
  CHECK (req_planilha_adapter IN ('hugin_padrao', 'cliente_atc_legado'));

COMMENT ON COLUMN public.est_config.req_planilha_adapter IS
  'Código do adaptador de planilha selecionado ao abrir a importação de requisições. Valores: hugin_padrao, cliente_atc_legado.';
