-- REQ-01: observação editável e retornos administrativos de status.
-- Não altera o motor de atendimento, movimentos nem saldos.
-- Parte da definição vigente de est_transicionar_requisicao (P03).

CREATE TABLE IF NOT EXISTS public.est_requisicao_transicoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id) ON DELETE CASCADE,
  requisicao_id uuid NOT NULL REFERENCES public.est_requisicoes (id) ON DELETE CASCADE,
  status_anterior text NOT NULL,
  status_novo text NOT NULL,
  motivo text NOT NULL,
  usuario_id uuid REFERENCES public.usuarios (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  decisao_aprovador_usuario_id uuid REFERENCES public.usuarios (id) ON DELETE SET NULL,
  decisao_aprovado_em timestamptz,
  decisao_aprovacao_resultado text,
  CONSTRAINT est_requisicao_transicoes_motivo_chk
    CHECK (char_length(btrim(motivo)) > 0),
  CONSTRAINT est_requisicao_transicoes_resultado_chk
    CHECK (
      decisao_aprovacao_resultado IS NULL
      OR decisao_aprovacao_resultado IN ('aprovada', 'rejeitada')
    )
);

COMMENT ON TABLE public.est_requisicao_transicoes IS
  'Auditoria append-only das transições administrativas de requisição. est_requisicoes.status permanece a única fonte do status vigente.';

CREATE INDEX IF NOT EXISTS est_requisicao_transicoes_empresa_req_created_idx
  ON public.est_requisicao_transicoes (empresa_id, requisicao_id, created_at DESC);

ALTER TABLE public.est_requisicao_transicoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS est_requisicao_transicoes_select ON public.est_requisicao_transicoes;
CREATE POLICY est_requisicao_transicoes_select
  ON public.est_requisicao_transicoes
  FOR SELECT
  TO authenticated
  USING (
    (
      public.check_permission('estoque', 'view')
      OR public.check_permission('estoque_requisicoes', 'view')
    )
    AND EXISTS (
      SELECT 1
      FROM public.usuarios u
      WHERE u.auth_user_id = auth.uid()
        AND COALESCE(u.ativo, true)
        AND (u.role_global = 'superadmin' OR u.empresa_id = est_requisicao_transicoes.empresa_id)
    )
  );

REVOKE ALL ON TABLE public.est_requisicao_transicoes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.est_requisicao_transicoes TO authenticated;
GRANT ALL ON TABLE public.est_requisicao_transicoes TO service_role;

CREATE OR REPLACE FUNCTION public.est_requisicao_transicoes_imutavel()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'HISTORICO_TRANSICAO_PROTEGIDO'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'HISTORICO_TRANSICAO_PROTEGIDO'
      USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS est_requisicao_transicoes_imutavel ON public.est_requisicao_transicoes;
CREATE TRIGGER est_requisicao_transicoes_imutavel
  BEFORE UPDATE OR DELETE ON public.est_requisicao_transicoes
  FOR EACH ROW
  EXECUTE FUNCTION public.est_requisicao_transicoes_imutavel();

REVOKE ALL ON FUNCTION public.est_requisicao_transicoes_imutavel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.est_requisicao_transicoes_imutavel() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.est_atualizar_observacao_requisicao(
  p_empresa_id uuid,
  p_requisicao_id uuid,
  p_observacao text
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
  v_obs text;
BEGIN
  IF p_empresa_id IS NULL OR p_requisicao_id IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'PARAMETRO_OBRIGATORIO',
      'mensagem', 'Empresa e requisição são obrigatórios.'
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
    AND (u.role_global = 'superadmin' OR u.empresa_id = p_empresa_id);

  IF v_usuario_id IS NULL THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Usuário sem autorização para esta empresa.'
    );
  END IF;

  IF NOT (
    public.check_permission('estoque_requisicoes', 'edit')
    OR public.check_permission('estoque', 'edit')
  ) THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'ACESSO_NEGADO',
      'mensagem', 'Sem permissão para editar a observação desta requisição.'
    );
  END IF;

  SELECT r.status
    INTO v_status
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

  IF v_status NOT IN ('pendente_aprovacao', 'aprovada', 'em_separacao', 'atendida_parcial') THEN
    RETURN jsonb_build_object(
      'sucesso', false,
      'codigo', 'STATUS_SOMENTE_LEITURA',
      'mensagem', 'A observação só pode ser editada nos status pendente de aprovação, aprovada, em separação ou atendida parcial.'
    );
  END IF;

  v_obs := NULLIF(p_observacao, '');

  UPDATE public.est_requisicoes
  SET observacao = v_obs,
      updated_at = pg_catalog.now()
  WHERE id = p_requisicao_id
    AND empresa_id = p_empresa_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'observacao', v_obs
  );
END;
$$;

COMMENT ON FUNCTION public.est_atualizar_observacao_requisicao(uuid, uuid, text) IS
  'Atualiza exclusivamente observacao e updated_at da requisição, com sessão, empresa, permissão e status validados no banco.';

REVOKE ALL ON FUNCTION public.est_atualizar_observacao_requisicao(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.est_atualizar_observacao_requisicao(uuid, uuid, text)
  TO authenticated, service_role;

REVOKE UPDATE ON TABLE public.est_requisicoes FROM authenticated;
GRANT UPDATE (workflow_card_id, updated_at)
  ON TABLE public.est_requisicoes TO authenticated;

DROP FUNCTION IF EXISTS public.est_transicionar_requisicao(uuid, uuid, text);

CREATE FUNCTION public.est_transicionar_requisicao(
  p_empresa_id uuid,
  p_requisicao_id uuid,
  p_intencao text,
  p_motivo text DEFAULT NULL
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
  v_card uuid;
  v_aprovador_atual uuid;
  v_aprovado_em timestamptz;
  v_tem_baixa boolean := false;
  v_tem_pendencia boolean := false;
  v_tem_movimento boolean := false;
  v_inconsistente boolean := false;
  v_motivo_admin text;
  v_administrativa boolean := false;
BEGIN
  IF p_intencao IS NULL OR p_intencao NOT IN (
    'enviar', 'aprovar', 'rejeitar', 'cancelar', 'liberar_para_baixa', 'iniciar_separacao',
    'retornar_aprovacao', 'desfazer_separacao'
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

  PERFORM pg_advisory_xact_lock(hashtext(p_empresa_id::text), hashtext(p_requisicao_id::text));

  SELECT
    r.status, r.origem, r.sistema_origem, r.aprovacao_resultado,
    r.workflow_card_id, r.aprovador_usuario_id, r.aprovado_em
    INTO
    v_status, v_origem, v_sistema, v_resultado,
    v_card, v_aprovador_atual, v_aprovado_em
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

  SELECT
    EXISTS (
      SELECT 1
      FROM public.est_requisicao_itens i
      WHERE i.requisicao_id = p_requisicao_id
        AND i.empresa_id = p_empresa_id
        AND COALESCE(i.quantidade_atendida, 0) > 0
    ),
    EXISTS (
      SELECT 1
      FROM public.est_requisicao_itens i
      WHERE i.requisicao_id = p_requisicao_id
        AND i.empresa_id = p_empresa_id
        AND COALESCE(i.quantidade_pendente, 0) > 0
    ),
    EXISTS (
      SELECT 1
      FROM public.est_movimentos m
      WHERE m.requisicao_id = p_requisicao_id
        AND m.empresa_id = p_empresa_id
    ),
    EXISTS (
      SELECT 1
      FROM public.est_requisicao_itens i
      WHERE i.requisicao_id = p_requisicao_id
        AND i.empresa_id = p_empresa_id
        AND (
          COALESCE(i.quantidade_pedida, 0)
          IS DISTINCT FROM (COALESCE(i.quantidade_atendida, 0) + COALESCE(i.quantidade_pendente, 0))
          OR COALESCE(i.quantidade_atendida, 0) < 0
          OR COALESCE(i.quantidade_pendente, 0) < 0
        )
    )
    INTO v_tem_baixa, v_tem_pendencia, v_tem_movimento, v_inconsistente;

  IF v_inconsistente
     OR (v_tem_baixa AND NOT v_tem_movimento)
     OR (v_tem_movimento AND NOT v_tem_baixa) THEN
    IF p_intencao IN ('retornar_aprovacao', 'desfazer_separacao', 'cancelar') THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'INCONSISTENCIA_QUANTIDADE',
        'mensagem', 'Há inconsistência entre quantidades da requisição e movimentos de estoque.'
      );
    END IF;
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
    ELSIF v_tem_baixa OR v_tem_movimento THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Requisição já movimentada não pode ser cancelada.'
      );
    ELSIF v_status = 'em_separacao' THEN
      IF v_tem_baixa OR v_tem_movimento THEN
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
      IF NOT v_tem_pendencia THEN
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
  ELSIF p_intencao = 'retornar_aprovacao' THEN
    v_administrativa := true;
    v_motivo_admin := NULLIF(btrim(COALESCE(p_motivo, '')), '');
    IF v_motivo_admin IS NULL THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'MOTIVO_OBRIGATORIO',
        'mensagem', 'Informe o motivo para retornar a requisição à aprovação.'
      );
    END IF;
    IF NOT (
      public.check_permission('estoque_requisicoes', 'edit')
      OR public.check_permission('estoque', 'edit')
    ) THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'ACESSO_NEGADO',
        'mensagem', 'Sem permissão para retornar esta requisição à aprovação.'
      );
    END IF;
    IF v_status IS DISTINCT FROM 'aprovada' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Somente requisição aprovada pode retornar para pendente de aprovação.'
      );
    END IF;
    IF v_tem_baixa OR v_tem_movimento THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Não é possível retornar a aprovação: há baixa ou movimento efetivado.'
      );
    END IF;

    SELECT COALESCE(c.req_aprovacao_ativa, false)
      INTO v_ativa
    FROM public.est_config c
    WHERE c.empresa_id = p_empresa_id;
    v_ativa := COALESCE(v_ativa, false);

    IF NOT v_ativa THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'APROVACAO_INTERNA_INAPLICAVEL',
        'mensagem', 'A aprovação interna não está aplicável nesta empresa.'
      );
    END IF;
    IF COALESCE(v_sistema, '') NOT IN ('', 'planilha') THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'APROVACAO_EXTERNA',
        'mensagem', 'A aprovação veio de sistema externo e não pode ser retornada.'
      );
    END IF;
    IF v_card IS NOT NULL THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'WORKFLOW_INCOMPATIVEL',
        'mensagem', 'Há card de Workflow vinculado; o retorno deixaria o fluxo inconsistente.'
      );
    END IF;
    v_novo := 'pendente_aprovacao';
  ELSIF p_intencao = 'desfazer_separacao' THEN
    v_administrativa := true;
    v_motivo_admin := NULLIF(btrim(COALESCE(p_motivo, '')), '');
    IF v_motivo_admin IS NULL THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'MOTIVO_OBRIGATORIO',
        'mensagem', 'Informe o motivo para desfazer a separação.'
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
        'mensagem', 'Sem permissão para desfazer a separação desta requisição.'
      );
    END IF;
    IF v_status IS DISTINCT FROM 'em_separacao' THEN
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Somente requisição em separação pode ter a separação desfeita.'
      );
    END IF;
    IF NOT v_tem_baixa AND NOT v_tem_movimento THEN
      v_novo := 'aprovada';
    ELSIF v_tem_baixa AND v_tem_pendencia AND v_tem_movimento THEN
      v_novo := 'atendida_parcial';
    ELSE
      RETURN jsonb_build_object(
        'sucesso', false,
        'codigo', 'TRANSICAO_INVALIDA',
        'mensagem', 'Não foi possível determinar um destino seguro para desfazer a separação.'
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
      WHEN p_intencao = 'retornar_aprovacao' THEN NULL
      ELSE aprovador_usuario_id
    END,
    aprovado_em = CASE
      WHEN p_intencao IN ('aprovar', 'rejeitar') THEN pg_catalog.now()
      WHEN p_intencao = 'retornar_aprovacao' THEN NULL
      ELSE aprovado_em
    END,
    aprovacao_resultado = CASE
      WHEN p_intencao = 'aprovar' THEN 'aprovada'
      WHEN p_intencao = 'rejeitar' THEN 'rejeitada'
      WHEN p_intencao = 'retornar_aprovacao' THEN NULL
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

  IF v_administrativa THEN
    INSERT INTO public.est_requisicao_transicoes (
      empresa_id,
      requisicao_id,
      status_anterior,
      status_novo,
      motivo,
      usuario_id,
      decisao_aprovador_usuario_id,
      decisao_aprovado_em,
      decisao_aprovacao_resultado
    ) VALUES (
      p_empresa_id,
      p_requisicao_id,
      v_status,
      v_novo,
      v_motivo_admin,
      v_usuario_id,
      CASE WHEN p_intencao = 'retornar_aprovacao' THEN v_aprovador_atual ELSE NULL END,
      CASE WHEN p_intencao = 'retornar_aprovacao' THEN v_aprovado_em ELSE NULL END,
      CASE WHEN p_intencao = 'retornar_aprovacao' THEN v_resultado ELSE NULL END
    );
  END IF;

  RETURN jsonb_build_object(
    'sucesso', true,
    'status', v_novo,
    'valor_estimado', CASE WHEN p_intencao = 'enviar' THEN v_valor ELSE NULL END,
    'motivo_aprovacao', v_motivo
  );
END;
$$;

COMMENT ON FUNCTION public.est_transicionar_requisicao(uuid, uuid, text, text) IS
  'Transições de requisição por intenção. Não aceita status arbitrário. Motivo obrigatório só nos retornos administrativos. Bloqueia UPDATE direto de status.';

REVOKE ALL ON FUNCTION public.est_transicionar_requisicao(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.est_transicionar_requisicao(uuid, uuid, text, text)
  TO authenticated, service_role;
