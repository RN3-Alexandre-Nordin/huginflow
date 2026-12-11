CREATE OR REPLACE FUNCTION public.zpa_prosseguir_sem_imprimir(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_trabalho_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.zpa_trabalhos_impressao%ROWTYPE;
  v_tentativa uuid;
  v_decisao text;
BEGIN
  SELECT * INTO v_job
  FROM public.zpa_trabalhos_impressao
  WHERE id = p_trabalho_id AND empresa_id = p_empresa_id AND operador_usuario_id = p_operador_usuario_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trabalho_inexistente';
  END IF;
  IF v_job.status IN ('em_execucao', 'enviado') THEN
    RAISE EXCEPTION 'decisao_nao_permitida';
  END IF;

  SELECT id INTO v_tentativa
  FROM public.zpa_trabalhos_impressao_tentativas
  WHERE trabalho_id = v_job.id AND empresa_id = p_empresa_id AND numero = v_job.tentativa_atual;

  v_decisao := CASE
    WHEN v_job.status = 'indeterminado' THEN 'confirmacao_fisica_nao_confirmada'
    ELSE 'prosseguir_sem_imprimir'
  END;

  IF v_job.status <> 'indeterminado' THEN
    UPDATE public.zpa_trabalhos_impressao
    SET status = 'falha_segura',
        motivo_falha = 'operador_prosseguiu',
        falha_em = COALESCE(falha_em, now()),
        reservado_em = NULL,
        reservado_ate = NULL,
        reservado_por = NULL,
        updated_at = now()
    WHERE id = v_job.id;
  END IF;

  INSERT INTO public.zpa_etiquetas_decisoes (
    empresa_id, leitura_id, trabalho_id, tentativa_id, operador_usuario_id, decisao
  ) VALUES (
    p_empresa_id, v_job.leitura_id, v_job.id, v_tentativa, p_operador_usuario_id, v_decisao
  );

  RETURN jsonb_build_object('ok', true, 'trabalho_id', v_job.id, 'leitura_id', v_job.leitura_id);
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_prosseguir_sem_imprimir(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_prosseguir_sem_imprimir(uuid, uuid, uuid) TO service_role;
