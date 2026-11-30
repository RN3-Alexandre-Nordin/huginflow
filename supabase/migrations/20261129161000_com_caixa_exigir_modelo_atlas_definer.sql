-- O helper da conferência por caixa lê com_config da empresa já resolvida pela RPC chamadora.
-- SECURITY INVOKER herdaria a RLS e poderia recusar a própria empresa Atlas.
-- Continua sem EXECUTE para os papéis da aplicação.

CREATE OR REPLACE FUNCTION public.com_caixa_exigir_modelo_atlas(p_empresa uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.com_config cfg
    WHERE cfg.empresa_id = p_empresa
      AND cfg.planilha_pedido_modelo = 'atlas'
  ) THEN
    RAISE EXCEPTION 'Esta conferência de caixa só está disponível quando o modelo de planilha da empresa é Atlas.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.com_caixa_exigir_modelo_atlas(uuid) IS
  'Uso interno das RPCs exclusivas da conferência por caixa. Não concede execução aos papéis da aplicação.';

REVOKE ALL ON FUNCTION public.com_caixa_exigir_modelo_atlas(uuid) FROM PUBLIC, anon, authenticated, service_role;
