-- B05.10.2-R2. Aplica a quantidade operacional nos objetos já instalados.
-- Idempotente: se o objeto já usa com_leitura_quantidade_operacional, não altera de novo.

DO $patch$
DECLARE
  src text;
  expr text := 'public.com_leitura_quantidade_operacional(r.quantidade, r.quantidade_recebida, r.quantidade_excedente, r.quantidade_revertida)';
BEGIN
  src := pg_get_viewdef('public.com_vw_conferencia_caixa'::regclass, true);
  IF src LIKE '%com_leitura_quantidade_operacional(r.quantidade%' THEN
    RETURN;
  END IF;
  IF src NOT LIKE '%sum(r.quantidade) AS quantidade_conferida%' THEN
    RAISE EXCEPTION 'A view de conferência não contém a soma física esperada.';
  END IF;
  src := pg_catalog.replace(src, 'sum(r.quantidade) AS quantidade_conferida', 'sum(' || expr || ') AS quantidade_conferida');
  EXECUTE 'CREATE OR REPLACE VIEW public.com_vw_conferencia_caixa WITH (security_invoker = true) AS ' || src;
  EXECUTE 'COMMENT ON VIEW public.com_vw_conferencia_caixa IS ''Conferência por caixa. quantidade_conferida é a quantidade operacional (aceita líquida ou leitura pendente). security_invoker.''';
  EXECUTE 'REVOKE ALL ON public.com_vw_conferencia_caixa FROM PUBLIC, anon, service_role';
  EXECUTE 'GRANT SELECT ON public.com_vw_conferencia_caixa TO authenticated';
END;
$patch$;

DO $patch$
DECLARE
  src text;
  expr text := 'public.com_leitura_quantidade_operacional(r.quantidade, r.quantidade_recebida, r.quantidade_excedente, r.quantidade_revertida)';
BEGIN
  src := pg_get_functiondef('public.com_identificar_codigo_caixa(uuid,uuid,text)'::regprocedure);
  IF src LIKE '%com_leitura_quantidade_operacional(r.quantidade%' THEN
    RETURN;
  END IF;
  IF src NOT LIKE '%SUM(r.quantidade) AS quantidade_conferida%' THEN
    RAISE EXCEPTION 'A identificação da caixa não contém a soma física esperada.';
  END IF;
  src := pg_catalog.replace(src, 'SUM(r.quantidade) AS quantidade_conferida', 'SUM(' || expr || ') AS quantidade_conferida');
  EXECUTE src;
END;
$patch$;

DO $patch$
DECLARE
  src text;
  expr text := 'public.com_leitura_quantidade_operacional(l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida)';
BEGIN
  src := pg_get_functiondef('public.com_confirmar_leitura_caixa_importada(uuid,uuid,uuid,text,numeric,uuid,boolean,text[],text,boolean)'::regprocedure);
  IF src LIKE '%com_leitura_quantidade_operacional(l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida)), 0)%' THEN
    RETURN;
  END IF;
  IF src NOT LIKE '%COALESCE(SUM(l.quantidade), 0)%' OR src NOT LIKE '%COALESCE(l.quantidade_recebida, l.quantidade)%' THEN
    RAISE EXCEPTION 'A confirmação da leitura não contém os saldos físicos esperados.';
  END IF;
  src := pg_catalog.replace(src, 'COALESCE(SUM(l.quantidade), 0)', 'COALESCE(SUM(' || expr || '), 0)');
  src := pg_catalog.replace(src, 'COALESCE(SUM(COALESCE(l.quantidade_recebida, l.quantidade)), 0)', 'COALESCE(SUM(' || expr || '), 0)');
  EXECUTE src;
END;
$patch$;

DO $patch$
DECLARE
  src text;
  expr text := 'public.com_leitura_quantidade_operacional(l.quantidade, l.quantidade_recebida, l.quantidade_excedente, l.quantidade_revertida)';
BEGIN
  src := pg_get_functiondef('public.com_caixa_plano_fechamento(uuid,uuid,uuid,text,uuid)'::regprocedure);
  IF src LIKE '%com_leitura_quantidade_operacional(l.quantidade%' THEN
    RETURN;
  END IF;
  IF src NOT LIKE '%pg_catalog.sum(l.quantidade), 0) INTO v_fisica%' THEN
    RAISE EXCEPTION 'O plano de fechamento não contém a quantidade física esperada.';
  END IF;
  src := pg_catalog.replace(
    src,
    'COALESCE(pg_catalog.sum(l.quantidade), 0) INTO v_fisica',
    'COALESCE(pg_catalog.sum(' || expr || '), 0) INTO v_fisica'
  );
  EXECUTE src;
END;
$patch$;

DO $patch$
DECLARE
  src text;
BEGIN
  src := pg_get_functiondef('public.com_caixa_assinatura_conferencia(uuid,uuid)'::regprocedure);
  IF src LIKE '%quantidade_revertida%' THEN
    RETURN;
  END IF;
  IF src NOT LIKE '%l.quantidade::text%' THEN
    RAISE EXCEPTION 'A assinatura da conferência não está no formato esperado para incluir a reversão.';
  END IF;
  src := pg_catalog.replace(
    src,
    'SELECT md5(',
    'SELECT md5(COALESCE((SELECT c.ciclo_conferencia::text FROM public.com_caixas c WHERE c.id = p_caixa AND c.empresa_id = p_empresa), '''') || ''#'' ||'
  );
  src := pg_catalog.replace(
    src,
    'l.id::text || '':'' || l.pedido_item_id::text || '':'' || l.quantidade::text',
    'l.id::text || '':'' || l.pedido_item_id::text || '':'' || l.quantidade::text || '':'' || COALESCE(l.quantidade_revertida, 0)::text'
  );
  EXECUTE src;
END;
$patch$;
