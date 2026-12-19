-- B05.2-B: heartbeat HTTPS. Intervalo mínimo de 5 s por estação (no máximo 12 atualizações/min).
-- Relógio do PostgreSQL. Não regride ultimo_heartbeat_em. service_role apenas.

CREATE OR REPLACE FUNCTION public.zpa_registrar_heartbeat(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_agente_versao text,
  p_sistema_operacional text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_ultimo timestamptz;
  v_ativo boolean;
  v_revogada timestamptz;
  v_empresa_ativa boolean;
  v_credencial_ativa boolean;
  v_retry integer;
BEGIN
  IF p_empresa_id IS NULL OR p_estacao_id IS NULL OR p_credencial_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized');
  END IF;
  IF p_agente_versao IS NULL OR length(p_agente_versao) < 1 OR length(p_agente_versao) > 40
     OR p_sistema_operacional IS NULL OR length(p_sistema_operacional) < 1 OR length(p_sistema_operacional) > 64 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_body');
  END IF;

  SELECT e.ativo, e.revogada_em, e.ultimo_heartbeat_em, emp.ativo, c.ativa
    INTO v_ativo, v_revogada, v_ultimo, v_empresa_ativa, v_credencial_ativa
  FROM public.zpa_estacoes e
  JOIN public.empresas emp ON emp.id = e.empresa_id
  JOIN public.zpa_credenciais c
    ON c.id = p_credencial_id
   AND c.empresa_id = e.empresa_id
   AND c.estacao_id = e.id
  WHERE e.id = p_estacao_id
    AND e.empresa_id = p_empresa_id
  FOR UPDATE OF e;

  IF NOT FOUND OR v_credencial_ativa IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthorized');
  END IF;
  IF v_ativo IS NOT TRUE OR v_revogada IS NOT NULL OR v_empresa_ativa IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'station_inactive');
  END IF;

  IF v_ultimo IS NOT NULL AND v_ultimo > v_now - interval '5 seconds' THEN
    v_retry := CEIL(EXTRACT(EPOCH FROM (v_ultimo + interval '5 seconds' - v_now)))::integer;
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'rate_limited',
      'retry_after_seconds', GREATEST(v_retry, 1)
    );
  END IF;

  UPDATE public.zpa_estacoes
  SET ultimo_heartbeat_em = CASE
        WHEN ultimo_heartbeat_em IS NULL THEN v_now
        WHEN ultimo_heartbeat_em > v_now THEN ultimo_heartbeat_em
        ELSE v_now
      END,
      agente_versao = p_agente_versao,
      sistema_operacional = p_sistema_operacional,
      updated_at = v_now
  WHERE id = p_estacao_id
    AND empresa_id = p_empresa_id;

  RETURN jsonb_build_object('ok', true, 'server_time', v_now);
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_registrar_heartbeat(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_registrar_heartbeat(uuid, uuid, uuid, text, text) TO service_role;
