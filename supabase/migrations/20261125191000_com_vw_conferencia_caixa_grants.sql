-- A view security_invoker executa as funções com o usuário autenticado.
-- com_importado_exigir_acesso só devolve o contexto da própria sessão ou recusa.
-- hugin_normalizar_codigo_etiqueta não lê tabela empresarial.

GRANT EXECUTE ON FUNCTION public.com_importado_exigir_acesso() TO authenticated;
GRANT EXECUTE ON FUNCTION public.hugin_normalizar_codigo_etiqueta(text) TO authenticated;
