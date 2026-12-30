-- P03: status em_separacao em est_requisicoes.
-- Aditivo. Não altera o motor de atendimento nem est_registrar_movimento_atomico.
-- Parte das definições vigentes de est_transicionar_requisicao e est_atender_requisicao.

ALTER TABLE public.est_requisicoes
  DROP CONSTRAINT IF EXISTS est_requisicoes_status_check;

ALTER TABLE public.est_requisicoes
  ADD CONSTRAINT est_requisicoes_status_check
  CHECK (status IN (
    'rascunho',
    'pendente_aprovacao',
    'aprovada',
    'rejeitada',
    'atendida_total',
    'atendida_parcial',
    'cancelada',
    'em_separacao'
  ));

ALTER TABLE public.est_requisicoes
  ADD COLUMN IF NOT EXISTS separacao_iniciada_em timestamptz;

ALTER TABLE public.est_requisicoes
  ADD COLUMN IF NOT EXISTS separacao_iniciada_por uuid
    REFERENCES public.usuarios (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.est_requisicoes.separacao_iniciada_em IS
  'Horário do último início de separação. Gravado somente pela RPC de transição.';
COMMENT ON COLUMN public.est_requisicoes.separacao_iniciada_por IS
  'Usuário do último início de separação. Gravado somente pela RPC de transição.';

CREATE OR REPLACE FUNCTION public.est_requisicoes_bloquear_auditoria_direta()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_setting('hugin.req_transicao', true) IS DISTINCT FROM '1'
     AND (
       NEW.aprovador_usuario_id IS DISTINCT FROM OLD.aprovador_usuario_id
       OR NEW.aprovado_em IS DISTINCT FROM OLD.aprovado_em
       OR NEW.aprovacao_resultado IS DISTINCT FROM OLD.aprovacao_resultado
       OR NEW.separacao_iniciada_em IS DISTINCT FROM OLD.separacao_iniciada_em
       OR NEW.separacao_iniciada_por IS DISTINCT FROM OLD.separacao_iniciada_por
     ) THEN
    RAISE EXCEPTION 'AUDITORIA_REQUISICAO_PROTEGIDA'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS est_requisicoes_bloquear_auditoria_direta ON public.est_requisicoes;
CREATE TRIGGER est_requisicoes_bloquear_auditoria_direta
  BEFORE UPDATE OF
    aprovador_usuario_id,
    aprovado_em,
    aprovacao_resultado,
    separacao_iniciada_em,
    separacao_iniciada_por
  ON public.est_requisicoes
  FOR EACH ROW
  EXECUTE FUNCTION public.est_requisicoes_bloquear_auditoria_direta();

REVOKE ALL ON FUNCTION public.est_requisicoes_bloquear_auditoria_direta()
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.est_requisicoes_bloquear_auditoria_direta()
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.est_transicionar_requisicao(
  p_empresa_id uuid,
  p_requisicao_id uuid,
  p_intencao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_usuario_id uuid;
  v_role text;
  v_status text;
  v_origem text;
  v_sistema text;
  v_valor numeric := 0;
  v_novo text;
  v_ativa boolean := false;
  v_minimo numeric := 0;
  v_aprovador uuid;
  v_motivo text;
  v_resultado text;
  v_auto boolean := false;
  v_idempotente boolean := false;
BEGIN
  IF p_intencao IS NULL OR p_intencao NOT IN (
    'enviar', 'aprovar', 'rejeitar', 'cancelar', 'liberar_para_baixa', 'iniciar_separacao'
  ) THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'INTENCAO_INVALIDA',
      'mensagem', 'Intenção de transição inválida.'
    );
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Usuário não autenticado.'
    );
  END IF;

  SELECT u.id, u.role_global
    INTO v_usuario_id, v_role
  FROM public.usuarios u
  WHERE u.auth_user_id = v_uid
    AND COALESCE(u.ativo, true)
    AND (u.role_global = 'superadmin' OR u.empresa_id = p_empresa_id);

  IF v_usuario_id IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Usuário sem autorização para esta empresa.'
    );
  END IF;

  IF p_intencao = 'iniciar_separacao' THEN
    PERFORM pg_advisory_xact_lock(hashtext(p_empresa_id::text), hashtext(p_requisicao_id::text));
  END IF;

  SELECT r.status, r.origem, r.sistema_origem, r.aprovacao_resultado
    INTO v_status, v_origem, v_sistema, v_resultado
  FROM public.est_requisicoes r
  WHERE r.id = p_requisicao_id
    AND r.empresa_id = p_empresa_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'NAO_ENCONTRADA',
      'mensagem', 'Requisição não encontrada.'
    );
  END IF;

  IF p_intencao = 'enviar' THEN
    IF v_status IS DISTINCT FROM 'rascunho' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Apenas requisições em rascunho podem ser enviadas para aprovação.'
      );
    END IF;
    IF NOT (
      public.check_permission('estoque_requisicoes', 'edit')
      OR public.check_permission('estoque_requisicoes', 'create')
      OR public.check_permission('estoque', 'edit')
    ) THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'ACESSO_NEGADO',
        'mensagem', 'Sem permissão para enviar requisição para aprovação.'
      );
    END IF;

    SELECT COALESCE(SUM(i.quantidade_pedida * COALESCE(s.preco_custo, 0)), 0)
      INTO v_valor
    FROM public.est_requisicao_itens i
    JOIN public.cad_skus s
      ON s.id = i.sku_id
     AND s.empresa_id = p_empresa_id
    WHERE i.requisicao_id = p_requisicao_id
      AND i.empresa_id = p_empresa_id;
    v_valor := round(COALESCE(v_valor, 0), 2);

    SELECT COALESCE(c.req_aprovacao_ativa, false), COALESCE(c.req_aprovacao_valor_minimo, 0)
      INTO v_ativa, v_minimo
    FROM public.est_config c
    WHERE c.empresa_id = p_empresa_id;
    v_ativa := COALESCE(v_ativa, false);
    v_minimo := COALESCE(v_minimo, 0);

    IF NOT v_ativa THEN
      v_novo := 'aprovada';
      v_motivo := 'aprovacao_desligada';
    ELSIF v_minimo > 0 AND v_valor < v_minimo THEN
      v_novo := 'aprovada';
      v_motivo := 'abaixo_minimo';
    ELSE
      v_novo := 'pendente_aprovacao';
    END IF;
  ELSIF p_intencao IN ('aprovar', 'rejeitar') THEN
    v_novo := CASE WHEN p_intencao = 'aprovar' THEN 'aprovada' ELSE 'rejeitada' END;
    v_idempotente := v_status = v_novo AND v_resultado = v_novo;

    IF NOT v_idempotente AND v_status IS DISTINCT FROM 'pendente_aprovacao' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Apenas requisições pendentes de aprovação podem ser decididas.'
      );
    END IF;

    SELECT c.req_aprovador_usuario_id
      INTO v_aprovador
    FROM public.est_config c
    WHERE c.empresa_id = p_empresa_id;

    IF COALESCE(v_role, '') NOT IN ('superadmin', 'admin')
       AND v_aprovador IS DISTINCT FROM v_usuario_id
       AND NOT EXISTS (
         SELECT 1
         FROM public.usuarios u
         JOIN public.grupos_acesso g
           ON g.id = u.grupo_id
          AND g.empresa_id = p_empresa_id
         WHERE u.id = v_usuario_id
           AND COALESCE(g.is_admin, false)
       ) THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'ACESSO_NEGADO',
        'mensagem', 'Somente o aprovador configurado, o admin da empresa, o administrador de grupo ou superadmin podem decidir.'
      );
    END IF;
  ELSIF p_intencao = 'cancelar' THEN
    IF v_status = 'cancelada' THEN
      v_idempotente := true;
      v_novo := 'cancelada';
    ELSIF v_status = 'atendida_total' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Esta requisição não pode ser cancelada no status atual.'
      );
    ELSIF v_status = 'em_separacao' THEN
      IF EXISTS (
        SELECT 1
        FROM public.est_requisicao_itens i
        WHERE i.requisicao_id = p_requisicao_id
          AND i.empresa_id = p_empresa_id
          AND COALESCE(i.quantidade_atendida, 0) > 0
      ) OR EXISTS (
        SELECT 1
        FROM public.est_movimentos m
        WHERE m.requisicao_id = p_requisicao_id
          AND m.empresa_id = p_empresa_id
      ) THEN
        RETURN jsonb_build_object(
          'sucesso', false,
          'codigo', 'TRANSICAO_INVALIDA',
          'mensagem', 'Requisição em separação com atendimento anterior ou movimento efetivado não pode ser cancelada.'
        );
      END IF;
    END IF;
    IF COALESCE(v_role, '') NOT IN ('superadmin', 'admin') AND NOT (
      public.check_permission('estoque_requisicoes', 'edit')
      OR public.check_permission('estoque', 'edit')
    ) THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'ACESSO_NEGADO',
        'mensagem', 'Sem permissão para cancelar esta requisição.'
      );
    END IF;
    IF NOT v_idempotente THEN
      v_novo := 'cancelada';
    END IF;
  ELSIF p_intencao = 'liberar_para_baixa' THEN
    SELECT COALESCE(c.req_planilha_auto_atender, false)
      INTO v_auto
    FROM public.est_config c
    WHERE c.empresa_id = p_empresa_id;
    v_auto := COALESCE(v_auto, false);

    IF v_origem IS DISTINCT FROM 'planilha'
       OR COALESCE(v_sistema, '') = 'atc_suprimentos'
       OR NOT v_auto
       OR v_status NOT IN ('rascunho', 'aprovada') THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', CASE
          WHEN NOT v_auto AND v_origem = 'planilha' AND COALESCE(v_sistema, '') <> 'atc_suprimentos'
            THEN 'AUTOATENDIMENTO_DESLIGADO'
          ELSE 'TRANSICAO_INVALIDA'
        END,
        'mensagem', CASE
          WHEN NOT v_auto AND v_origem = 'planilha' AND COALESCE(v_sistema, '') <> 'atc_suprimentos'
            THEN 'Autoatendimento da planilha está desligado.'
          ELSE 'Somente requisição Hugin padrão em rascunho pode ser liberada para baixa.'
        END
      );
    END IF;

    IF v_status = 'aprovada' THEN
      v_idempotente := true;
      v_novo := 'aprovada';
      v_motivo := 'liberada_para_baixa';
    END IF;
    IF NOT (
      public.check_permission('estoque_requisicoes', 'create')
      OR public.check_permission('estoque', 'edit')
    ) THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'ACESSO_NEGADO',
        'mensagem', 'Sem permissão para liberar a requisição para baixa.'
      );
    END IF;
    v_novo := 'aprovada';
    v_motivo := 'liberada_para_baixa';
  ELSIF p_intencao = 'iniciar_separacao' THEN
    IF NOT (
      public.check_permission('estoque_atendimento', 'create')
      OR public.check_permission('estoque_atendimento', 'edit')
      OR public.check_permission('estoque', 'edit')
    ) THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'ACESSO_NEGADO',
        'mensagem', 'Sem permissão para iniciar a separação desta requisição.'
      );
    END IF;

    IF v_status = 'em_separacao' THEN
      v_idempotente := true;
      v_novo := 'em_separacao';
    ELSIF v_status = 'aprovada' THEN
      v_novo := 'em_separacao';
    ELSIF v_status = 'atendida_parcial' THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.est_requisicao_itens i
        WHERE i.requisicao_id = p_requisicao_id
          AND i.empresa_id = p_empresa_id
          AND COALESCE(i.quantidade_pendente, 0) > 0
      ) THEN
        RETURN jsonb_build_object(
          'sucesso', false,
          'codigo', 'TRANSICAO_INVALIDA',
          'mensagem', 'Não há quantidades pendentes para iniciar a separação.'
        );
      END IF;
      v_novo := 'em_separacao';
    ELSE
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Apenas requisições aprovadas ou parcialmente atendidas com quantidade pendente podem iniciar separação.'
      );
    END IF;
  ELSE
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'INTENCAO_INVALIDA',
      'mensagem', 'Atendimento só pode ser registrado pela baixa de estoque.'
    );
  END IF;

  IF v_idempotente THEN
    RETURN jsonb_build_object(
      'sucesso', true,
      'idempotente', true,
      'status', COALESCE(v_novo, v_status),
      'motivo_aprovacao', v_motivo
    );
  END IF;

  PERFORM set_config('hugin.req_transicao', '1', true);

  UPDATE public.est_requisicoes
  SET
    status = v_novo,
    valor_estimado = CASE WHEN p_intencao = 'enviar' THEN v_valor ELSE valor_estimado END,
    aprovador_usuario_id = CASE
      WHEN p_intencao IN ('aprovar', 'rejeitar') THEN v_usuario_id
      ELSE aprovador_usuario_id
    END,
    aprovado_em = CASE
      WHEN p_intencao IN ('aprovar', 'rejeitar') THEN pg_catalog.now()
      ELSE aprovado_em
    END,
    aprovacao_resultado = CASE
      WHEN p_intencao = 'aprovar' THEN 'aprovada'
      WHEN p_intencao = 'rejeitar' THEN 'rejeitada'
      ELSE aprovacao_resultado
    END,
    separacao_iniciada_em = CASE
      WHEN p_intencao = 'iniciar_separacao' THEN pg_catalog.now()
      ELSE separacao_iniciada_em
    END,
    separacao_iniciada_por = CASE
      WHEN p_intencao = 'iniciar_separacao' THEN v_usuario_id
      ELSE separacao_iniciada_por
    END,
    updated_at = pg_catalog.now()
  WHERE id = p_requisicao_id
    AND empresa_id = p_empresa_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'status', v_novo,
    'valor_estimado', CASE WHEN p_intencao = 'enviar' THEN v_valor ELSE NULL END,
    'motivo_aprovacao', v_motivo
  );
END;
$$;

COMMENT ON FUNCTION public.est_transicionar_requisicao(uuid, uuid, text) IS
  'Transições de requisição por intenção. Não aceita status arbitrário. Bloqueia UPDATE direto de status.';

REVOKE ALL ON FUNCTION public.est_transicionar_requisicao(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.est_transicionar_requisicao(uuid, uuid, text)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.est_atender_requisicao(
  p_empresa_id uuid,
  p_requisicao_id uuid,
  p_operacoes jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_usuario_id uuid;
  v_status text;
  v_numero text;
  v_pessoa uuid;
  v_op jsonb;
  v_item_id uuid;
  v_acao text;
  v_local uuid;
  v_local_ativo boolean;
  v_local_temporario boolean;
  v_mov jsonb;
  v_qtd numeric;
  v_soma numeric;
  v_pedida numeric;
  v_atendida numeric;
  v_pendente numeric;
  v_sku uuid;
  v_local_item uuid;
  v_lote uuid;
  v_serie uuid;
  v_motivo text;
  v_res jsonb;
  v_baixados integer := 0;
  v_pulados integer := 0;
  v_novo text;
  v_tem_pendencia boolean;
  v_tem_baixa boolean;
BEGIN
  IF p_empresa_id IS NULL OR p_requisicao_id IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'PARAMETRO_OBRIGATORIO',
      'mensagem', 'Empresa e requisição são obrigatórios.'
    );
  END IF;

  IF p_operacoes IS NULL OR jsonb_typeof(p_operacoes) <> 'array' OR jsonb_array_length(p_operacoes) = 0 THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'SEM_OPERACAO',
      'mensagem', 'Nenhum item foi informado para atendimento.'
    );
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Usuário não autenticado.'
    );
  END IF;

  SELECT u.id
    INTO v_usuario_id
  FROM public.usuarios u
  WHERE u.auth_user_id = v_uid
    AND COALESCE(u.ativo, true)
    AND u.empresa_id = p_empresa_id
  LIMIT 1;

  IF v_usuario_id IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Usuário sem autorização para esta empresa.'
    );
  END IF;

  IF NOT (
    public.check_permission('estoque_atendimento', 'create')
    OR public.check_permission('estoque_atendimento', 'edit')
    OR public.check_permission('estoque', 'edit')
  ) THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Sem permissão para atender requisições.'
    );
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_empresa_id::text), hashtext(p_requisicao_id::text));

  SELECT r.status, r.numero, r.requisitante_pessoa_id
    INTO v_status, v_numero, v_pessoa
  FROM public.est_requisicoes r
  WHERE r.id = p_requisicao_id
    AND r.empresa_id = p_empresa_id
  FOR UPDATE;

  IF v_status IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'NAO_ENCONTRADA',
      'mensagem', 'Requisição não encontrada.'
    );
  END IF;

  IF v_status NOT IN ('aprovada', 'atendida_parcial', 'em_separacao') THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'TRANSICAO_INVALIDA',
      'mensagem', 'A requisição não está em atendimento.'
    );
  END IF;

  PERFORM 1
  FROM public.est_requisicao_itens i
  WHERE i.requisicao_id = p_requisicao_id
    AND i.empresa_id = p_empresa_id
    AND i.id IN (
      SELECT (op->>'item_id')::uuid
      FROM jsonb_array_elements(p_operacoes) op
      WHERE (op->>'item_id') ~* '^[0-9a-f-]{36}$'
    )
  ORDER BY i.id
  FOR UPDATE;

  -- Locais usados no atendimento, antes do loop e em ordem de id.
  -- O loop por item_id invertia a ordem entre requisicoes distintas.
  PERFORM 1
  FROM public.cad_locais_estoque l
  WHERE l.empresa_id = p_empresa_id
    AND l.id IN (
      SELECT DISTINCT NULLIF(op->>'local_id', '')::uuid
      FROM jsonb_array_elements(p_operacoes) op
      WHERE COALESCE(op->>'acao', '') = 'atender'
        AND NULLIF(op->>'local_id', '') ~* '^[0-9a-f-]{36}$'
    )
  ORDER BY l.id
  FOR UPDATE;

  FOR v_op IN
    SELECT op
    FROM jsonb_array_elements(p_operacoes) op
    ORDER BY (op->>'item_id')
  LOOP
    v_item_id := NULLIF(v_op->>'item_id', '')::uuid;
    v_acao := COALESCE(v_op->>'acao', '');

    SELECT i.quantidade_pedida, i.quantidade_atendida, i.quantidade_pendente, i.sku_id, i.local_id
      INTO v_pedida, v_atendida, v_pendente, v_sku, v_local_item
    FROM public.est_requisicao_itens i
    WHERE i.id = v_item_id
      AND i.requisicao_id = p_requisicao_id
      AND i.empresa_id = p_empresa_id
    FOR UPDATE;

    IF v_sku IS NULL THEN
      RAISE EXCEPTION 'ITEM_INVALIDO'
        USING ERRCODE = '42501';
    END IF;

    IF v_acao = 'pular' THEN
      UPDATE public.est_requisicao_itens
      SET status_item = 'pulado',
          updated_at = pg_catalog.now()
      WHERE id = v_item_id
        AND empresa_id = p_empresa_id;
      v_pulados := v_pulados + 1;
      CONTINUE;
    END IF;

    IF v_acao IS DISTINCT FROM 'atender' THEN
      RAISE EXCEPTION 'ACAO_INVALIDA'
        USING ERRCODE = '42501';
    END IF;

    IF v_op->'movimentos' IS NULL OR jsonb_typeof(v_op->'movimentos') <> 'array'
       OR jsonb_array_length(v_op->'movimentos') = 0 THEN
      RAISE EXCEPTION 'MOVIMENTO_OBRIGATORIO'
        USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(SUM((m->>'quantidade')::numeric), 0)
      INTO v_soma
    FROM jsonb_array_elements(v_op->'movimentos') m;

    IF v_soma <= 0 OR v_soma > v_pendente THEN
      RAISE EXCEPTION 'QUANTIDADE_ACIMA_PENDENTE'
        USING ERRCODE = '42501';
    END IF;

    v_local := NULLIF(v_op->>'local_id', '')::uuid;
    v_local_ativo := NULL;
    v_local_temporario := NULL;

    SELECT COALESCE(l.ativo, true), COALESCE(l.temporario, false)
      INTO v_local_ativo, v_local_temporario
    FROM public.cad_locais_estoque l
    WHERE l.id = v_local
      AND l.empresa_id = p_empresa_id
    FOR UPDATE;

    IF v_local IS NULL OR v_local_ativo IS NULL OR v_local_ativo IS NOT TRUE THEN
      RAISE EXCEPTION 'LOCAL_INVALIDO'
        USING ERRCODE = '42501';
    END IF;

    IF v_local_temporario IS TRUE THEN
      RAISE EXCEPTION 'LOCAL_TEMPORARIO: Locais temporários não podem ser utilizados para atendimento de requisições.'
        USING ERRCODE = '42501';
    END IF;

    FOR v_mov IN
      SELECT m FROM jsonb_array_elements(v_op->'movimentos') m
    LOOP
      v_qtd := (v_mov->>'quantidade')::numeric;
      IF v_qtd IS NULL OR v_qtd <= 0 THEN
        RAISE EXCEPTION 'QUANTIDADE_INVALIDA'
          USING ERRCODE = '42501';
      END IF;
      v_lote := NULLIF(v_mov->>'lote_produto_id', '')::uuid;
      v_serie := NULLIF(v_mov->>'serie_id', '')::uuid;
      v_motivo := NULLIF(v_mov->>'motivo', '');

      v_res := public.est_registrar_movimento_atomico(
        p_empresa_id := p_empresa_id,
        p_tipo := 'saida',
        p_sku_id := v_sku,
        p_local_id := v_local,
        p_quantidade := v_qtd,
        p_documento := v_numero,
        p_pessoa_id := v_pessoa,
        p_origem := 'requisicao',
        p_requisicao_id := p_requisicao_id,
        p_motivo := COALESCE(v_motivo, format('Atendimento Requisição %s', v_numero)),
        p_usuario_id := v_usuario_id,
        p_permitir_saldo_negativo := false,
        p_lote_produto_id := v_lote,
        p_serie_id := v_serie
      );

      IF COALESCE(v_res->>'success', v_res->>'sucesso') IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'MOVIMENTO_NAO_CONFIRMADO'
          USING ERRCODE = 'P0001';
      END IF;
    END LOOP;

    v_atendida := v_atendida + v_soma;
    v_pendente := v_pedida - v_atendida;

    UPDATE public.est_requisicao_itens
    SET quantidade_atendida = quantidade_atendida + v_soma,
        quantidade_pendente = quantidade_pendente - v_soma,
        status_item = CASE
          WHEN quantidade_pendente - v_soma <= 0 THEN 'atendido'
          ELSE 'parcial'
        END,
        local_id = CASE WHEN quantidade_atendida = 0 THEN v_local ELSE local_id END,
        updated_at = pg_catalog.now()
    WHERE id = v_item_id
      AND empresa_id = p_empresa_id
      AND quantidade_pendente >= v_soma;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'QUANTIDADE_ACIMA_PENDENTE'
        USING ERRCODE = '42501';
    END IF;

    v_baixados := v_baixados + 1;
  END LOOP;

  IF v_baixados = 0 THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'SEM_BAIXA',
      'itens_pulados', v_pulados,
      'mensagem', 'Nenhum item foi baixado. Verifique o saldo no local selecionado e as quantidades informadas.'
    );
  END IF;

  SELECT
    EXISTS (
      SELECT 1 FROM public.est_requisicao_itens i
      WHERE i.requisicao_id = p_requisicao_id
        AND i.empresa_id = p_empresa_id
        AND COALESCE(i.quantidade_pendente, 0) > 0
    ),
    EXISTS (
      SELECT 1 FROM public.est_requisicao_itens i
      WHERE i.requisicao_id = p_requisicao_id
        AND i.empresa_id = p_empresa_id
        AND COALESCE(i.quantidade_atendida, 0) > 0
    )
    INTO v_tem_pendencia, v_tem_baixa;

  IF NOT v_tem_pendencia AND v_tem_baixa THEN
    v_novo := 'atendida_total';
  ELSIF v_tem_baixa THEN
    v_novo := 'atendida_parcial';
  ELSE
    RAISE EXCEPTION 'SEM_ATENDIMENTO'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('hugin.req_transicao', '1', true);

  UPDATE public.est_requisicoes
  SET status = v_novo,
      updated_at = pg_catalog.now()
  WHERE id = p_requisicao_id
    AND empresa_id = p_empresa_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'status', v_novo,
    'itens_baixados', v_baixados,
    'itens_pulados', v_pulados,
    'mensagem', CASE
      WHEN v_novo = 'atendida_total' THEN format('Requisição %s atendida totalmente com sucesso!', v_numero)
      ELSE format(
        'Atendimento parcial registrado. Status "%s" (%s item(ns) baixado(s) neste ciclo).',
        v_novo, v_baixados
      )
    END
  );
END;
$$;

COMMENT ON FUNCTION public.est_atender_requisicao(uuid, uuid, jsonb) IS
  'Atende requisição e baixa estoque na mesma transação. Rejeita local inativo, de outra empresa ou temporario, com a linha do local travada antes da movimentação. Quantidade só muda depois de est_registrar_movimento_atomico confirmar.';

REVOKE ALL ON FUNCTION
    public.est_atender_requisicao(uuid, uuid, jsonb)
    FROM PUBLIC, anon, service_role;

GRANT EXECUTE ON FUNCTION
    public.est_atender_requisicao(uuid, uuid, jsonb)
    TO authenticated;
