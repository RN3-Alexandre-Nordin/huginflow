-- B05.9.2: emissão explícita de etiqueta a partir da consulta de recebimentos.
-- Não altera zpa_criar_trabalho_impressao nem zpa_reimprimir_trabalho_impressao.
-- A unicidade do trabalho original por empresa, leitura e template permanece
-- (trabalho_origem_id nulo). Novas solicitações referenciam o original.

ALTER TABLE public.zpa_trabalhos_impressao
  ADD COLUMN trabalho_origem_id uuid REFERENCES public.zpa_trabalhos_impressao (id),
  ADD COLUMN origem text NOT NULL DEFAULT 'conferencia',
  ADD COLUMN solicitacao_id uuid;

ALTER TABLE public.zpa_trabalhos_impressao
  ADD CONSTRAINT zpa_trabalhos_impressao_origem_chk CHECK (
    origem IN ('conferencia', 'consulta_recebimento')
  ),
  ADD CONSTRAINT zpa_trabalhos_impressao_consulta_chk CHECK (
    (origem = 'conferencia' AND trabalho_origem_id IS NULL AND solicitacao_id IS NULL)
    OR (
      origem = 'consulta_recebimento'
      AND solicitacao_id IS NOT NULL
      AND (
        (trabalho_origem_id IS NULL)
        OR (trabalho_origem_id IS NOT NULL AND trabalho_origem_id <> id)
      )
    )
  );

ALTER TABLE public.zpa_trabalhos_impressao
  DROP CONSTRAINT zpa_trabalhos_impressao_leitura_tpl;

CREATE UNIQUE INDEX zpa_trabalhos_impressao_leitura_tpl
  ON public.zpa_trabalhos_impressao (empresa_id, leitura_id, template_id, template_version)
  WHERE trabalho_origem_id IS NULL;

CREATE UNIQUE INDEX zpa_trabalhos_impressao_solicitacao_uidx
  ON public.zpa_trabalhos_impressao (empresa_id, solicitacao_id)
  WHERE solicitacao_id IS NOT NULL;

CREATE UNIQUE INDEX zpa_trabalhos_impressao_leitura_pendente_uidx
  ON public.zpa_trabalhos_impressao (empresa_id, leitura_id)
  WHERE status IN ('disponivel', 'reservado', 'em_execucao');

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
    AND (
      origem = 'conferencia'
      OR sessao_id = v_sess.id
    )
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

  IF p_acao = 'start' AND v_job.origem = 'consulta_recebimento' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.zpa_sessoes s
      WHERE s.id = v_job.sessao_id
        AND s.empresa_id = p_empresa_id
        AND s.estacao_id = p_estacao_id
        AND s.status = 'ativa'
        AND s.reserva_ate > now()
        AND s.operador_usuario_id = v_job.operador_usuario_id
        AND s.impressora_id IS NOT DISTINCT FROM v_job.impressora_id
    ) THEN
      RAISE EXCEPTION 'sessao_encerrada';
    END IF;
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

CREATE OR REPLACE FUNCTION public.zpa_emitir_etiqueta_consulta(
  p_empresa_id uuid,
  p_operador_usuario_id uuid,
  p_pedido_id uuid,
  p_recebimento_id uuid,
  p_recebimento_item_id uuid,
  p_leitura_id uuid,
  p_solicitacao_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_leitura public.com_importado_leituras%ROWTYPE;
  v_sess public.zpa_sessoes%ROWTYPE;
  v_origem public.zpa_trabalhos_impressao%ROWTYPE;
  v_pendente public.zpa_trabalhos_impressao%ROWTYPE;
  v_exist public.zpa_trabalhos_impressao%ROWTYPE;
  v_sku text;
  v_descricao text;
  v_local text;
  v_caixa text;
  v_pedido text;
  v_motivo text;
  v_key text;
  v_id uuid;
  v_origem_id uuid;
  v_tentativa uuid;
  v_payload jsonb;
BEGIN
  IF p_solicitacao_id IS NULL THEN
    RAISE EXCEPTION 'solicitacao_invalida';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo IS TRUE) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_operador_usuario_id AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'operador_invalido';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_empresa_id::text || ':' || p_leitura_id::text, 0));

  SELECT * INTO v_exist
  FROM public.zpa_trabalhos_impressao
  WHERE empresa_id = p_empresa_id
    AND (
      solicitacao_id = p_solicitacao_id
      OR idempotency_key = p_leitura_id::text || ':atc-100x40:1:solicitacao:' || p_solicitacao_id::text
    )
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'idempotente', true,
      'trabalho_id', v_exist.id,
      'leitura_id', v_exist.leitura_id,
      'status', v_exist.status,
      'motivo_falha', v_exist.motivo_falha,
      'trabalho_origem_id', v_exist.trabalho_origem_id,
      'modo', CASE WHEN v_exist.trabalho_origem_id IS NULL THEN 'emitir' ELSE 'reimprimir' END
    );
  END IF;

  SELECT * INTO v_leitura
  FROM public.com_importado_leituras
  WHERE id = p_leitura_id AND empresa_id = p_empresa_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'leitura_inexistente';
  END IF;
  IF v_leitura.pedido_id IS DISTINCT FROM p_pedido_id
     OR v_leitura.recebimento_id IS DISTINCT FROM p_recebimento_id
     OR v_leitura.caixa_id IS NULL
     OR v_leitura.pedido_item_id IS NULL THEN
    RAISE EXCEPTION 'leitura_sem_vinculo';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.com_recebimentos r
    WHERE r.id = p_recebimento_id AND r.empresa_id = p_empresa_id AND r.pedido_id = p_pedido_id
  ) THEN
    RAISE EXCEPTION 'recebimento_divergente';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.com_recebimento_itens ri
    WHERE ri.id = p_recebimento_item_id
      AND ri.empresa_id = p_empresa_id
      AND ri.recebimento_id = p_recebimento_id
      AND ri.pedido_item_id = v_leitura.pedido_item_id
      AND ri.quantidade > 0
  ) THEN
    RAISE EXCEPTION 'item_divergente';
  END IF;
  IF v_leitura.quantidade_recebida IS NULL OR v_leitura.quantidade_recebida <= 0 THEN
    RAISE EXCEPTION 'quantidade_nao_aceita';
  END IF;
  IF v_leitura.quantidade IS NULL OR abs(v_leitura.quantidade - v_leitura.quantidade_recebida) > 0.0001 THEN
    RAISE EXCEPTION 'divergencia_quantidade';
  END IF;

  SELECT c.codigo INTO v_caixa
  FROM public.com_caixas c
  WHERE c.id = v_leitura.caixa_id
    AND c.empresa_id = p_empresa_id
    AND c.pedido_id = p_pedido_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'caixa_divergente';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.com_caixas c
    WHERE c.id = v_leitura.caixa_id AND c.empresa_id = p_empresa_id AND c.status = 'cancelada'
  ) THEN
    RAISE EXCEPTION 'caixa_cancelada';
  END IF;

  SELECT * INTO v_pendente
  FROM public.zpa_trabalhos_impressao
  WHERE empresa_id = p_empresa_id
    AND leitura_id = p_leitura_id
    AND status IN ('disponivel', 'reservado', 'em_execucao')
  FOR UPDATE;
  IF FOUND THEN
    IF v_pendente.status = 'em_execucao' THEN
      RAISE EXCEPTION 'emissao_em_andamento';
    END IF;
    IF v_pendente.origem = 'consulta_recebimento'
       AND NOT EXISTS (
         SELECT 1 FROM public.zpa_sessoes s
         WHERE s.id = v_pendente.sessao_id
           AND s.empresa_id = p_empresa_id
           AND s.status = 'ativa'
           AND s.reserva_ate > now()
           AND s.operador_usuario_id = v_pendente.operador_usuario_id
       ) THEN
      UPDATE public.zpa_trabalhos_impressao
      SET status = 'falha_segura',
          motivo_falha = 'sessao_encerrada',
          falha_em = now(),
          reservado_em = NULL,
          reservado_ate = NULL,
          reservado_por = NULL,
          updated_at = now()
      WHERE id = v_pendente.id;
      UPDATE public.zpa_trabalhos_impressao_tentativas
      SET resultado = 'falha_segura'
      WHERE trabalho_id = v_pendente.id AND numero = v_pendente.tentativa_atual;
    ELSIF v_pendente.operador_usuario_id = p_operador_usuario_id THEN
      RETURN jsonb_build_object(
        'ok', true,
        'idempotente', true,
        'trabalho_id', v_pendente.id,
        'leitura_id', v_pendente.leitura_id,
        'status', v_pendente.status,
        'motivo_falha', v_pendente.motivo_falha,
        'trabalho_origem_id', v_pendente.trabalho_origem_id,
        'modo', CASE WHEN v_pendente.trabalho_origem_id IS NULL THEN 'emitir' ELSE 'reimprimir' END
      );
    ELSE
      RAISE EXCEPTION 'emissao_pendente';
    END IF;
  END IF;

  SELECT * INTO v_sess
  FROM public.zpa_sessoes
  WHERE empresa_id = p_empresa_id
    AND operador_usuario_id = p_operador_usuario_id
    AND status = 'ativa'
  ORDER BY iniciada_em DESC
  LIMIT 1;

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
  IF v_motivo IS NOT NULL THEN
    RAISE EXCEPTION '%', v_motivo;
  END IF;

  SELECT * INTO v_origem
  FROM public.zpa_trabalhos_impressao
  WHERE empresa_id = p_empresa_id
    AND leitura_id = p_leitura_id
    AND trabalho_origem_id IS NULL
  ORDER BY criado_em
  LIMIT 1;

  IF FOUND THEN
    v_origem_id := v_origem.id;
    v_payload := v_origem.payload;
    v_key := p_leitura_id::text || ':atc-100x40:1:solicitacao:' || p_solicitacao_id::text;
    INSERT INTO public.zpa_trabalhos_impressao (
      empresa_id, leitura_id, pedido_id, caixa_id, pedido_item_id, operador_usuario_id,
      estacao_id, sessao_id, impressora_id, template_id, template_version, payload,
      status, idempotency_key, tentativa_atual, trabalho_origem_id, origem, solicitacao_id
    ) VALUES (
      p_empresa_id, v_leitura.id, v_leitura.pedido_id, v_leitura.caixa_id, v_leitura.pedido_item_id,
      p_operador_usuario_id, v_sess.estacao_id, v_sess.id, v_sess.impressora_id,
      v_origem.template_id, v_origem.template_version, v_payload,
      'disponivel', v_key, 1, v_origem_id, 'consulta_recebimento', p_solicitacao_id
    )
    RETURNING id INTO v_id;
  ELSE
    SELECT NULLIF(btrim(p.numero), '') INTO v_pedido
    FROM public.com_pedidos p
    WHERE p.id = p_pedido_id AND p.empresa_id = p_empresa_id;
    SELECT s.codigo,
           COALESCE(NULLIF(btrim(s.descricao), ''), NULLIF(btrim(s.nome), ''), NULLIF(btrim(i.descricao), '')),
           loc.codigo
      INTO v_sku, v_descricao, v_local
    FROM public.com_pedido_itens i
    JOIN public.cad_skus s ON s.id = i.sku_id AND s.empresa_id = i.empresa_id
    LEFT JOIN public.cad_locais_estoque loc
      ON loc.id = s.local_padrao_id AND loc.empresa_id = s.empresa_id
    WHERE i.id = v_leitura.pedido_item_id
      AND i.empresa_id = p_empresa_id
      AND i.pedido_id = p_pedido_id;
    IF NOT FOUND OR v_sku IS NULL OR btrim(v_sku) = '' OR v_descricao IS NULL OR v_caixa IS NULL OR btrim(v_caixa) = ''
       OR v_pedido IS NULL OR v_leitura.codigo_lido IS NULL OR btrim(v_leitura.codigo_lido) = '' THEN
      RAISE EXCEPTION 'dados_insuficientes';
    END IF;
    v_payload := public.zpa_trabalho_snapshot(v_leitura, v_sku, v_descricao, v_local, v_caixa);
    v_key := v_leitura.id::text || ':atc-100x40:1';
    INSERT INTO public.zpa_trabalhos_impressao (
      empresa_id, leitura_id, pedido_id, caixa_id, pedido_item_id, operador_usuario_id,
      estacao_id, sessao_id, impressora_id, template_id, template_version, payload,
      status, idempotency_key, tentativa_atual, trabalho_origem_id, origem, solicitacao_id
    ) VALUES (
      p_empresa_id, v_leitura.id, v_leitura.pedido_id, v_leitura.caixa_id, v_leitura.pedido_item_id,
      p_operador_usuario_id, v_sess.estacao_id, v_sess.id, v_sess.impressora_id,
      'atc-100x40', 1, v_payload,
      'disponivel', v_key, 1, NULL, 'consulta_recebimento', p_solicitacao_id
    )
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.zpa_trabalhos_impressao_tentativas (empresa_id, trabalho_id, numero, resultado)
  VALUES (p_empresa_id, v_id, 1, 'disponivel')
  RETURNING id INTO v_tentativa;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotente', false,
    'trabalho_id', v_id,
    'tentativa_id', v_tentativa,
    'leitura_id', v_leitura.id,
    'status', 'disponivel',
    'motivo_falha', NULL,
    'trabalho_origem_id', v_origem_id,
    'modo', CASE WHEN v_origem_id IS NULL THEN 'emitir' ELSE 'reimprimir' END,
    'payload', v_payload
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_emitir_etiqueta_consulta(uuid, uuid, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_emitir_etiqueta_consulta(uuid, uuid, uuid, uuid, uuid, uuid, uuid) TO service_role;
