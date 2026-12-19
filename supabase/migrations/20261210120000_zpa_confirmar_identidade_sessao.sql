-- B05.4-D1: confirmação física da sessão operacional.
-- Somente zpa_confirmar_identidade_sessao pode gravar identidade_fisica_ok.
-- Não cria fila nem altera o transporte serial.

ALTER TABLE public.zpa_sessoes
  ADD COLUMN identidade_validada_em timestamptz NULL;

CREATE OR REPLACE FUNCTION public.zpa_sessao_identidade_inicial()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.identidade_fisica_ok IS TRUE OR NEW.identidade_validada_em IS NOT NULL THEN
      RAISE EXCEPTION 'identidade_fisica_nao_verificada';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.identidade_fisica_ok IS NOT DISTINCT FROM OLD.identidade_fisica_ok
     AND NEW.identidade_validada_em IS NOT DISTINCT FROM OLD.identidade_validada_em THEN
    RETURN NEW;
  END IF;
  IF current_setting('zpa.identity_confirm', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'identidade_fisica_nao_verificada';
  END IF;
  IF NEW.identidade_fisica_ok IS TRUE AND NEW.identidade_validada_em IS NULL THEN
    RAISE EXCEPTION 'identidade_fisica_nao_verificada';
  END IF;
  IF NEW.identidade_fisica_ok IS NOT TRUE AND NEW.identidade_validada_em IS NOT NULL THEN
    RAISE EXCEPTION 'identidade_fisica_nao_verificada';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS zpa_sessoes_identidade_inicial ON public.zpa_sessoes;

CREATE TRIGGER zpa_sessoes_identidade_inicial
  BEFORE INSERT OR UPDATE OF identidade_fisica_ok, identidade_validada_em ON public.zpa_sessoes
  FOR EACH ROW EXECUTE FUNCTION public.zpa_sessao_identidade_inicial();

CREATE OR REPLACE FUNCTION public.zpa_confirmar_identidade_sessao(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_sessao_id uuid,
  p_impressora_id uuid,
  p_mac text,
  p_hi_ok boolean,
  p_hs_ok boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
  v_mac text;
  v_cadastrado text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-sessao:' || p_empresa_id::text, 0));

  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE id = p_credencial_id
      AND empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND ativa IS TRUE
      AND revogada_em IS NULL
  ) THEN
    RAISE EXCEPTION 'credencial_revogada';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacoes
    WHERE id = p_estacao_id
      AND empresa_id = p_empresa_id
      AND ativo IS TRUE
      AND revogada_em IS NULL
  ) THEN
    RAISE EXCEPTION 'estacao_revogada';
  END IF;

  PERFORM public.zpa_consolidar_sessoes_expiradas(p_empresa_id);

  SELECT * INTO v_sess
  FROM public.zpa_sessoes
  WHERE id = p_sessao_id
    AND empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
  FOR UPDATE;

  IF NOT FOUND OR v_sess.status <> 'ativa' THEN
    RAISE EXCEPTION 'sessao_inexistente';
  END IF;
  IF v_sess.reserva_ate <= now() THEN
    RAISE EXCEPTION 'sessao_expirada';
  END IF;
  IF v_sess.impressora_id <> p_impressora_id THEN
    RAISE EXCEPTION 'impressora_divergente';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND estado IN ('solicitada', 'em_conexao', 'falha')
      AND impressora_nova_id = p_impressora_id
  ) THEN
    RAISE EXCEPTION 'troca_pendente';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_impressoras
    WHERE id = p_impressora_id
      AND empresa_id = p_empresa_id
      AND ativo IS TRUE
  ) THEN
    RAISE EXCEPTION 'impressora_inativa';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras
    WHERE empresa_id = p_empresa_id
      AND estacao_id = p_estacao_id
      AND impressora_id = p_impressora_id
      AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'impressora_desautorizada';
  END IF;

  v_mac := public.zpa_mac_bluetooth(p_mac);
  SELECT mac_bluetooth INTO v_cadastrado
  FROM public.zpa_impressoras
  WHERE id = p_impressora_id AND empresa_id = p_empresa_id;
  IF v_mac IS DISTINCT FROM v_cadastrado THEN
    RAISE EXCEPTION 'mac_divergente';
  END IF;

  IF v_sess.identidade_fisica_ok IS TRUE THEN
    RETURN jsonb_build_object(
      'session_id', v_sess.id,
      'printer_id', v_sess.impressora_id,
      'physical_identity_validated', true,
      'validated_at', v_sess.identidade_validada_em,
      'duplicate', true
    );
  END IF;

  PERFORM set_config('zpa.identity_confirm', '1', true);
  UPDATE public.zpa_sessoes
  SET identidade_fisica_ok = true,
      identidade_validada_em = now(),
      updated_at = now()
  WHERE id = v_sess.id
    AND empresa_id = p_empresa_id
  RETURNING * INTO v_sess;

  RETURN jsonb_build_object(
    'session_id', v_sess.id,
    'printer_id', v_sess.impressora_id,
    'physical_identity_validated', v_sess.identidade_fisica_ok,
    'validated_at', v_sess.identidade_validada_em,
    'duplicate', false,
    'ready_for_jobs', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_confirmar_identidade_sessao(uuid, uuid, uuid, uuid, uuid, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_confirmar_identidade_sessao(uuid, uuid, uuid, uuid, uuid, text, boolean, boolean) TO service_role;
