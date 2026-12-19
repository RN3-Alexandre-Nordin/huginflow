-- B05.4-D2-A: fila mínima de impressão.
-- template atc-100x40 v1 permanece. ATC-0578.zpl não está no repositório;
-- fields recebe o snapshot da leitura, sem ZPL e sem coordenadas de layout.
-- enviado não significa saída física da etiqueta.

CREATE TABLE public.zpa_trabalhos_impressao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  leitura_id uuid NOT NULL,
  pedido_id uuid NOT NULL,
  caixa_id uuid NOT NULL,
  pedido_item_id uuid NOT NULL,
  operador_usuario_id uuid NOT NULL,
  estacao_id uuid,
  sessao_id uuid,
  impressora_id uuid,
  template_id text NOT NULL DEFAULT 'atc-100x40',
  template_version integer NOT NULL DEFAULT 1,
  payload jsonb NOT NULL,
  status text NOT NULL,
  idempotency_key text NOT NULL,
  tentativa_atual integer NOT NULL DEFAULT 1,
  motivo_falha text,
  reservado_por uuid,
  reservado_em timestamptz,
  reservado_ate timestamptz,
  em_execucao_em timestamptz,
  execucao_ate timestamptz,
  enviado_em timestamptz,
  falha_em timestamptz,
  criado_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zpa_trabalhos_impressao_status_chk CHECK (
    status IN ('disponivel', 'reservado', 'em_execucao', 'enviado', 'falha_segura', 'indeterminado')
  ),
  CONSTRAINT zpa_trabalhos_impressao_template_chk CHECK (
    template_id = 'atc-100x40' AND template_version = 1
  ),
  CONSTRAINT zpa_trabalhos_impressao_idem_key UNIQUE (empresa_id, idempotency_key),
  CONSTRAINT zpa_trabalhos_impressao_leitura_tpl UNIQUE (empresa_id, leitura_id, template_id, template_version)
);

CREATE UNIQUE INDEX zpa_trabalhos_impressao_impressora_ativa_uidx
  ON public.zpa_trabalhos_impressao (impressora_id)
  WHERE status IN ('reservado', 'em_execucao');

CREATE INDEX zpa_trabalhos_impressao_fila_idx
  ON public.zpa_trabalhos_impressao (empresa_id, estacao_id, criado_em)
  WHERE status = 'disponivel';

CREATE TABLE public.zpa_trabalhos_impressao_tentativas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  trabalho_id uuid NOT NULL REFERENCES public.zpa_trabalhos_impressao (id),
  numero integer NOT NULL,
  resultado text,
  criada_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zpa_trabalhos_tentativa_num UNIQUE (trabalho_id, numero)
);

CREATE TABLE public.zpa_etiquetas_decisoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  leitura_id uuid NOT NULL,
  trabalho_id uuid NOT NULL REFERENCES public.zpa_trabalhos_impressao (id),
  tentativa_id uuid REFERENCES public.zpa_trabalhos_impressao_tentativas (id),
  operador_usuario_id uuid NOT NULL,
  decisao text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zpa_etiquetas_decisoes_chk CHECK (
    decisao IN ('prosseguir_sem_imprimir', 'confirmacao_fisica_impressa', 'confirmacao_fisica_nao_confirmada')
  )
);

ALTER TABLE public.zpa_trabalhos_impressao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zpa_trabalhos_impressao_tentativas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zpa_etiquetas_decisoes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.zpa_trabalhos_impressao FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.zpa_trabalhos_impressao_tentativas FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.zpa_etiquetas_decisoes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zpa_trabalhos_impressao TO service_role;
GRANT ALL ON public.zpa_trabalhos_impressao_tentativas TO service_role;
GRANT ALL ON public.zpa_etiquetas_decisoes TO service_role;

CREATE OR REPLACE FUNCTION public.zpa_trabalho_snapshot(
  p_leitura public.com_importado_leituras,
  p_sku text,
  p_descricao text,
  p_local text,
  p_caixa text
) RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'payload_schema', 'print-payload/1',
    'template_id', 'atc-100x40',
    'template_version', 1,
    'quantity', 1,
    'label_ref', p_leitura.id::text,
    'correlation_id', p_leitura.id::text,
    'fields', jsonb_build_object(
      'sku', p_sku,
      'descricao', p_descricao,
      'quantidade', regexp_replace(trim(to_char(p_leitura.quantidade, 'FM999999990.9999')), '\.$', ''),
      'localizacao', COALESCE(p_local, ''),
      'data', to_jsonb(p_leitura.created_at),
      'codigo_caixa', COALESCE(p_caixa, ''),
      'codigo_lido', p_leitura.codigo_lido
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.zpa_criar_trabalho_impressao(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_leitura_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_leitura public.com_importado_leituras%ROWTYPE;
  v_exist public.zpa_trabalhos_impressao%ROWTYPE;
  v_sess public.zpa_sessoes%ROWTYPE;
  v_sku text;
  v_descricao text;
  v_local text;
  v_caixa text;
  v_motivo text;
  v_status text;
  v_id uuid;
  v_tentativa uuid;
  v_key text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_operador_usuario_id AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;

  SELECT * INTO v_leitura
  FROM public.com_importado_leituras
  WHERE id = p_leitura_id AND empresa_id = p_empresa_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'leitura_inexistente';
  END IF;
  IF v_leitura.caixa_id IS NULL OR v_leitura.pedido_id IS NULL THEN
    RAISE EXCEPTION 'leitura_sem_caixa';
  END IF;

  v_key := v_leitura.id::text || ':atc-100x40:1';
  SELECT * INTO v_exist
  FROM public.zpa_trabalhos_impressao
  WHERE empresa_id = p_empresa_id AND idempotency_key = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'trabalho_id', v_exist.id,
      'leitura_id', v_exist.leitura_id,
      'status', v_exist.status,
      'motivo_falha', v_exist.motivo_falha,
      'tentativa_atual', v_exist.tentativa_atual
    );
  END IF;

  SELECT c.codigo INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = v_leitura.caixa_id
    AND c.empresa_id = p_empresa_id
    AND c.pedido_id = v_leitura.pedido_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'caixa_divergente';
  END IF;

  SELECT s.codigo,
         COALESCE(NULLIF(btrim(s.descricao), ''), NULLIF(btrim(s.nome), ''), i.descricao),
         loc.codigo
    INTO v_sku, v_descricao, v_local
  FROM public.com_pedido_itens i
  JOIN public.cad_skus s ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
  LEFT JOIN public.cad_locais_estoque loc
    ON loc.id = s.local_padrao_id AND loc.empresa_id = s.empresa_id
  WHERE i.id = v_leitura.pedido_item_id
    AND i.empresa_id = p_empresa_id
    AND i.pedido_id = v_leitura.pedido_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'item_divergente';
  END IF;

  SELECT * INTO v_sess
  FROM public.zpa_sessoes
  WHERE empresa_id = p_empresa_id
    AND operador_usuario_id = p_operador_usuario_id
    AND status = 'ativa'
  ORDER BY iniciada_em DESC
  LIMIT 1;

  v_motivo := NULL;
  IF NOT FOUND OR v_sess.reserva_ate <= now() THEN
    v_motivo := 'sessao_indisponivel';
  ELSIF v_sess.identidade_fisica_ok IS NOT TRUE THEN
    v_motivo := 'identidade_nao_confirmada';
  ELSIF v_sess.lease_renovado_em IS NULL OR v_sess.lease_renovado_em < now() - interval '40 seconds' THEN
    v_motivo := 'lease_invalido';
  ELSIF EXISTS (
    SELECT 1 FROM public.zpa_trocas t
    WHERE t.empresa_id = p_empresa_id
      AND t.estacao_id = v_sess.estacao_id
      AND public.zpa_troca_aberta(t.estado)
  ) THEN
    v_motivo := 'troca_aberta';
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacoes e
    WHERE e.id = v_sess.estacao_id AND e.empresa_id = p_empresa_id AND e.ativo IS TRUE AND e.revogada_em IS NULL
  ) THEN
    v_motivo := 'estacao_inativa';
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.zpa_impressoras i
    WHERE i.id = v_sess.impressora_id
      AND i.empresa_id = p_empresa_id
      AND i.ativo IS TRUE
      AND (
        i.bloqueio_envio_em IS NULL
        OR (i.bloqueio_liberado_em IS NOT NULL AND i.bloqueio_liberado_em >= i.bloqueio_envio_em)
      )
  ) THEN
    v_motivo := 'impressora_bloqueada';
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.zpa_estacao_impressoras ei
    WHERE ei.empresa_id = p_empresa_id
      AND ei.estacao_id = v_sess.estacao_id
      AND ei.impressora_id = v_sess.impressora_id
      AND ei.ativa IS TRUE
  ) THEN
    v_motivo := 'impressora_nao_autorizada';
  END IF;

  v_status := CASE WHEN v_motivo IS NULL THEN 'disponivel' ELSE 'falha_segura' END;

  INSERT INTO public.zpa_trabalhos_impressao (
    empresa_id, leitura_id, pedido_id, caixa_id, pedido_item_id, operador_usuario_id,
    estacao_id, sessao_id, impressora_id, template_id, template_version, payload,
    status, idempotency_key, tentativa_atual, motivo_falha, falha_em
  ) VALUES (
    p_empresa_id, v_leitura.id, v_leitura.pedido_id, v_leitura.caixa_id, v_leitura.pedido_item_id,
    p_operador_usuario_id,
    CASE WHEN v_sess.id IS NULL THEN NULL ELSE v_sess.estacao_id END,
    CASE WHEN v_sess.id IS NULL THEN NULL ELSE v_sess.id END,
    CASE WHEN v_sess.id IS NULL THEN NULL ELSE v_sess.impressora_id END,
    'atc-100x40', 1,
    public.zpa_trabalho_snapshot(v_leitura, v_sku, COALESCE(v_descricao, ''), v_local, v_caixa),
    v_status, v_key, 1, v_motivo,
    CASE WHEN v_motivo IS NULL THEN NULL ELSE now() END
  )
  RETURNING id INTO v_id;

  INSERT INTO public.zpa_trabalhos_impressao_tentativas (empresa_id, trabalho_id, numero, resultado)
  VALUES (p_empresa_id, v_id, 1, v_status)
  RETURNING id INTO v_tentativa;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'trabalho_id', v_id,
    'tentativa_id', v_tentativa,
    'leitura_id', v_leitura.id,
    'pedido_id', v_leitura.pedido_id,
    'caixa_id', v_leitura.caixa_id,
    'pedido_item_id', v_leitura.pedido_item_id,
    'codigo_lido', v_leitura.codigo_lido,
    'sku', v_sku,
    'descricao', COALESCE(v_descricao, ''),
    'quantidade', v_leitura.quantidade,
    'localizacao', COALESCE(v_local, ''),
    'data_leitura', v_leitura.created_at,
    'codigo_caixa', v_caixa,
    'status', v_status,
    'motivo_falha', v_motivo,
    'tentativa_atual', 1
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_reimprimir_trabalho_impressao(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_trabalho_id uuid,
  p_confirmado boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.zpa_trabalhos_impressao%ROWTYPE;
  v_tentativa uuid;
BEGIN
  IF p_confirmado IS NOT TRUE THEN
    RAISE EXCEPTION 'confirmacao_ausente';
  END IF;
  SELECT * INTO v_job
  FROM public.zpa_trabalhos_impressao
  WHERE id = p_trabalho_id AND empresa_id = p_empresa_id AND operador_usuario_id = p_operador_usuario_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trabalho_inexistente';
  END IF;
  IF v_job.status <> 'falha_segura' THEN
    RAISE EXCEPTION 'reimpressao_nao_permitida';
  END IF;
  IF v_job.estacao_id IS NULL OR v_job.impressora_id IS NULL THEN
    RAISE EXCEPTION 'impressora_indisponivel';
  END IF;

  UPDATE public.zpa_trabalhos_impressao
  SET status = 'disponivel',
      tentativa_atual = tentativa_atual + 1,
      motivo_falha = NULL,
      falha_em = NULL,
      reservado_em = NULL,
      reservado_ate = NULL,
      reservado_por = NULL,
      em_execucao_em = NULL,
      execucao_ate = NULL,
      updated_at = now()
  WHERE id = v_job.id
  RETURNING * INTO v_job;

  INSERT INTO public.zpa_trabalhos_impressao_tentativas (empresa_id, trabalho_id, numero, resultado)
  VALUES (p_empresa_id, v_job.id, v_job.tentativa_atual, 'disponivel')
  RETURNING id INTO v_tentativa;

  RETURN jsonb_build_object(
    'ok', true,
    'trabalho_id', v_job.id,
    'tentativa_id', v_tentativa,
    'tentativa_atual', v_job.tentativa_atual,
    'status', v_job.status
  );
END;
$$;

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
  IF v_job.status = 'indeterminado' THEN
    SELECT id INTO v_tentativa
    FROM public.zpa_trabalhos_impressao_tentativas
    WHERE trabalho_id = v_job.id AND empresa_id = p_empresa_id AND numero = v_job.tentativa_atual;
    INSERT INTO public.zpa_etiquetas_decisoes (
      empresa_id, leitura_id, trabalho_id, tentativa_id, operador_usuario_id, decisao
    ) VALUES (
      p_empresa_id, v_job.leitura_id, v_job.id, v_tentativa, p_operador_usuario_id, 'confirmacao_fisica_nao_confirmada'
    );
    RETURN jsonb_build_object('ok', true, 'trabalho_id', v_job.id, 'leitura_id', v_job.leitura_id, 'indeterminado', true);
  END IF;

  SELECT id INTO v_tentativa
  FROM public.zpa_trabalhos_impressao_tentativas
  WHERE trabalho_id = v_job.id AND empresa_id = p_empresa_id AND numero = v_job.tentativa_atual;

  UPDATE public.zpa_trabalhos_impressao
  SET status = 'falha_segura',
      motivo_falha = 'operador_prosseguiu',
      falha_em = COALESCE(falha_em, now()),
      reservado_em = NULL,
      reservado_ate = NULL,
      reservado_por = NULL,
      updated_at = now()
  WHERE id = v_job.id;

  INSERT INTO public.zpa_etiquetas_decisoes (
    empresa_id, leitura_id, trabalho_id, tentativa_id, operador_usuario_id, decisao
  ) VALUES (
    p_empresa_id, v_job.leitura_id, v_job.id, v_tentativa, p_operador_usuario_id, 'prosseguir_sem_imprimir'
  );

  RETURN jsonb_build_object('ok', true, 'trabalho_id', v_job.id, 'leitura_id', v_job.leitura_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_confirmar_fisica_etiqueta(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_trabalho_id uuid,
  p_impressa boolean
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
  WHERE id = p_trabalho_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trabalho_inexistente';
  END IF;
  IF v_job.operador_usuario_id <> p_operador_usuario_id THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;
  SELECT id INTO v_tentativa
  FROM public.zpa_trabalhos_impressao_tentativas
  WHERE trabalho_id = v_job.id AND numero = v_job.tentativa_atual AND empresa_id = p_empresa_id;
  v_decisao := CASE WHEN p_impressa IS TRUE THEN 'confirmacao_fisica_impressa' ELSE 'confirmacao_fisica_nao_confirmada' END;
  INSERT INTO public.zpa_etiquetas_decisoes (
    empresa_id, leitura_id, trabalho_id, tentativa_id, operador_usuario_id, decisao
  ) VALUES (
    p_empresa_id, v_job.leitura_id, v_job.id, v_tentativa, p_operador_usuario_id, v_decisao
  );
  RETURN jsonb_build_object('ok', true, 'decisao', v_decisao);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_agente_preparar_fila(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sess public.zpa_sessoes%ROWTYPE;
  v_job uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.zpa_credenciais
    WHERE id = p_credencial_id AND empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND ativa IS TRUE
  ) THEN
    RAISE EXCEPTION 'credencial_invalida';
  END IF;

  SELECT * INTO v_sess
  FROM public.zpa_sessoes
  WHERE empresa_id = p_empresa_id AND estacao_id = p_estacao_id AND status = 'ativa'
  ORDER BY iniciada_em DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND OR v_sess.reserva_ate <= now() THEN
    RAISE EXCEPTION 'sessao_indisponivel';
  END IF;
  IF v_sess.identidade_fisica_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'identidade_nao_confirmada';
  END IF;
  IF v_sess.lease_renovado_em IS NULL OR v_sess.lease_renovado_em < now() - interval '40 seconds' THEN
    RAISE EXCEPTION 'lease_invalido';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.zpa_trocas t
    WHERE t.empresa_id = p_empresa_id AND t.estacao_id = p_estacao_id AND public.zpa_troca_aberta(t.estado)
  ) THEN
    RAISE EXCEPTION 'troca_aberta';
  END IF;

  UPDATE public.zpa_trabalhos_impressao
  SET status = 'disponivel', reservado_em = NULL, reservado_ate = NULL, reservado_por = NULL, updated_at = now()
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND status = 'reservado'
    AND reservado_ate IS NOT NULL
    AND reservado_ate < now();

  UPDATE public.zpa_trabalhos_impressao
  SET status = 'indeterminado', updated_at = now(), motivo_falha = 'execucao_interrompida'
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND status = 'em_execucao'
    AND execucao_ate IS NOT NULL
    AND execucao_ate < now();

  SELECT id INTO v_job
  FROM public.zpa_trabalhos_impressao
  WHERE empresa_id = p_empresa_id
    AND estacao_id = p_estacao_id
    AND impressora_id = v_sess.impressora_id
    AND status = 'disponivel'
  ORDER BY criado_em
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF v_job IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.zpa_trabalhos_impressao
  SET status = 'reservado',
      reservado_em = now(),
      reservado_ate = now() + interval '45 seconds',
      reservado_por = p_credencial_id,
      updated_at = now()
  WHERE id = v_job;

  RETURN v_job;
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_reservar_proximo_trabalho(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_job public.zpa_trabalhos_impressao%ROWTYPE;
BEGIN
  v_id := public.zpa_agente_preparar_fila(p_empresa_id, p_estacao_id, p_credencial_id);
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('job', NULL);
  END IF;
  SELECT * INTO v_job FROM public.zpa_trabalhos_impressao WHERE id = v_id AND empresa_id = p_empresa_id;
  RETURN jsonb_build_object(
    'job', jsonb_build_object(
      'id', v_job.id,
      'reservation_expires_at', v_job.reservado_ate,
      'template_id', v_job.template_id,
      'template_version', v_job.template_version,
      'payload', v_job.payload
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_transicionar_trabalho(
  p_empresa_id uuid,
  p_estacao_id uuid,
  p_credencial_id uuid,
  p_trabalho_id uuid,
  p_acao text,
  p_motivo text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.zpa_trabalhos_impressao%ROWTYPE;
BEGIN
  IF p_acao NOT IN ('start', 'sent', 'fail', 'indeterminate') THEN
    RAISE EXCEPTION 'acao_invalida';
  END IF;
  SELECT * INTO v_job
  FROM public.zpa_trabalhos_impressao
  WHERE id = p_trabalho_id AND empresa_id = p_empresa_id AND estacao_id = p_estacao_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trabalho_inexistente';
  END IF;
  IF v_job.reservado_por IS DISTINCT FROM p_credencial_id THEN
    RAISE EXCEPTION 'reserva_alheia';
  END IF;

  IF p_acao = 'start' THEN
    IF v_job.status <> 'reservado' OR v_job.reservado_ate IS NULL OR v_job.reservado_ate < now() THEN
      RAISE EXCEPTION 'reserva_invalida';
    END IF;
    UPDATE public.zpa_trabalhos_impressao
    SET status = 'em_execucao', em_execucao_em = now(), execucao_ate = now() + interval '60 seconds', updated_at = now()
    WHERE id = v_job.id;
  ELSIF p_acao = 'sent' THEN
    IF v_job.status <> 'em_execucao' THEN
      RAISE EXCEPTION 'execucao_ausente';
    END IF;
    UPDATE public.zpa_trabalhos_impressao
    SET status = 'enviado', enviado_em = now(), updated_at = now()
    WHERE id = v_job.id;
    UPDATE public.zpa_trabalhos_impressao_tentativas
    SET resultado = 'enviado'
    WHERE trabalho_id = v_job.id AND numero = v_job.tentativa_atual;
  ELSIF p_acao = 'fail' THEN
    IF v_job.status NOT IN ('reservado', 'em_execucao') THEN
      RAISE EXCEPTION 'falha_nao_permitida';
    END IF;
    UPDATE public.zpa_trabalhos_impressao
    SET status = 'falha_segura', falha_em = now(), motivo_falha = COALESCE(NULLIF(btrim(p_motivo), ''), 'falha_segura'), updated_at = now()
    WHERE id = v_job.id;
    UPDATE public.zpa_trabalhos_impressao_tentativas
    SET resultado = 'falha_segura'
    WHERE trabalho_id = v_job.id AND numero = v_job.tentativa_atual;
  ELSE
    IF v_job.status <> 'em_execucao' THEN
      RAISE EXCEPTION 'indeterminado_nao_permitido';
    END IF;
    UPDATE public.zpa_trabalhos_impressao
    SET status = 'indeterminado', motivo_falha = 'resultado_indeterminado', updated_at = now()
    WHERE id = v_job.id;
    UPDATE public.zpa_trabalhos_impressao_tentativas
    SET resultado = 'indeterminado'
    WHERE trabalho_id = v_job.id AND numero = v_job.tentativa_atual;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_job.id, 'status', (
    SELECT status FROM public.zpa_trabalhos_impressao WHERE id = v_job.id
  ));
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_consultar_trabalho_impressao(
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
BEGIN
  SELECT * INTO v_job
  FROM public.zpa_trabalhos_impressao
  WHERE id = p_trabalho_id AND empresa_id = p_empresa_id AND operador_usuario_id = p_operador_usuario_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trabalho_inexistente';
  END IF;
  RETURN jsonb_build_object(
    'trabalho_id', v_job.id,
    'leitura_id', v_job.leitura_id,
    'status', v_job.status,
    'tentativa_atual', v_job.tentativa_atual,
    'motivo_falha', v_job.motivo_falha
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_trabalho_snapshot(public.com_importado_leituras, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_criar_trabalho_impressao(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_reimprimir_trabalho_impressao(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_prosseguir_sem_imprimir(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_confirmar_fisica_etiqueta(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_agente_preparar_fila(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_reservar_proximo_trabalho(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_transicionar_trabalho(uuid, uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_consultar_trabalho_impressao(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.zpa_criar_trabalho_impressao(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_reimprimir_trabalho_impressao(uuid, uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_prosseguir_sem_imprimir(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_confirmar_fisica_etiqueta(uuid, uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_agente_preparar_fila(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_reservar_proximo_trabalho(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_transicionar_trabalho(uuid, uuid, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_consultar_trabalho_impressao(uuid, uuid, uuid) TO service_role;
