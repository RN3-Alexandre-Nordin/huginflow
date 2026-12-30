-- V04: exclusão de dashboard inativo da empresa da sessão.
-- Associações saem pelo ON DELETE CASCADE já existente em
-- dash_usuario_configuracoes. Modelos HuginFlow não são registros.

DROP POLICY IF EXISTS dash_configuracoes_delete_admin ON public.dash_configuracoes;
CREATE POLICY dash_configuracoes_delete_admin
  ON public.dash_configuracoes
  FOR DELETE
  TO authenticated
  USING (
    public.dash_eh_admin_empresa_ativa()
    AND empresa_id = public.current_empresa_id()
    AND ativo = false
  );

GRANT DELETE ON TABLE public.dash_configuracoes TO authenticated;
