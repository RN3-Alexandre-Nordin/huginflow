-- P12 financeiro RN3: restringe fn_finance_dashboard ao superadmin RN3 ativo.
-- Preserva assinatura e fórmulas. Não altera helpers compartilhados de autorização.

CREATE OR REPLACE FUNCTION public.fn_finance_dashboard(
  p_empresa_id uuid DEFAULT NULL,
  p_data_inicio date DEFAULT (CURRENT_DATE - 30),
  p_data_fim date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_empresa_id uuid;
  v_resultado jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: sessão expirada.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.usuarios u
    WHERE u.auth_user_id = auth.uid()
      AND u.role_global = 'superadmin'
      AND COALESCE(u.ativo, true) IS TRUE
  ) THEN
    RAISE EXCEPTION 'ACESSO_NEGADO: dashboard financeiro restrito ao superadmin RN3 ativo.';
  END IF;

  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'PARAMETRO_INVALIDO: informe a empresa.';
  END IF;

  v_empresa_id := public.fn_finance_resolve_empresa_id(p_empresa_id);

  SELECT jsonb_build_object(
    'empresa_id', v_empresa_id,
    'total_aberto', COALESCE((
      SELECT SUM(cr.saldo)
      FROM public.finance_contas_receber cr
      WHERE cr.empresa_id = v_empresa_id
        AND cr.status NOT IN ('paga', 'cancelada')
    ), 0),
    'total_vencido', COALESCE((
      SELECT SUM(cr.saldo)
      FROM public.finance_contas_receber cr
      WHERE cr.empresa_id = v_empresa_id
        AND cr.status NOT IN ('paga', 'cancelada')
        AND cr.vencimento < CURRENT_DATE
    ), 0),
    'total_a_vencer_7_dias', COALESCE((
      SELECT SUM(cr.saldo)
      FROM public.finance_contas_receber cr
      WHERE cr.empresa_id = v_empresa_id
        AND cr.status NOT IN ('paga', 'cancelada')
        AND cr.vencimento BETWEEN CURRENT_DATE AND CURRENT_DATE + 7
    ), 0),
    'total_recebido_periodo', COALESCE((
      SELECT SUM(b.valor)
      FROM public.finance_contas_receber_baixas b
      WHERE b.empresa_id = v_empresa_id
        AND b.data_pagamento BETWEEN p_data_inicio AND p_data_fim
    ), 0),
    'qtd_contas_abertas', COALESCE((
      SELECT COUNT(*)
      FROM public.finance_contas_receber cr
      WHERE cr.empresa_id = v_empresa_id
        AND cr.status IN ('aberta', 'vencida', 'paga_parcial')
    ), 0),
    'qtd_contas_vencidas', COALESCE((
      SELECT COUNT(*)
      FROM public.finance_contas_receber cr
      WHERE cr.empresa_id = v_empresa_id
        AND cr.status IN ('aberta', 'vencida', 'paga_parcial')
        AND cr.vencimento < CURRENT_DATE
    ), 0),
    'qtd_contas_pagas', COALESCE((
      SELECT COUNT(*)
      FROM public.finance_contas_receber cr
      WHERE cr.empresa_id = v_empresa_id
        AND cr.status = 'paga'
    ), 0),
    'por_tipo', COALESCE((
      SELECT jsonb_object_agg(sub.tipo, sub.total_aberto)
      FROM (
        SELECT cr2.tipo, SUM(cr2.saldo) AS total_aberto
        FROM public.finance_contas_receber cr2
        WHERE cr2.empresa_id = v_empresa_id
          AND cr2.status NOT IN ('paga', 'cancelada')
        GROUP BY cr2.tipo
      ) sub
    ), '{}'::jsonb)
  )
  INTO v_resultado;

  RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_finance_dashboard(uuid, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_finance_dashboard(uuid, date, date) FROM anon;
REVOKE ALL ON FUNCTION public.fn_finance_dashboard(uuid, date, date) FROM service_role;
GRANT EXECUTE ON FUNCTION public.fn_finance_dashboard(uuid, date, date) TO authenticated;

COMMENT ON FUNCTION public.fn_finance_dashboard(uuid, date, date) IS
  'Indicadores financeiros internos da RN3. Execução exclusiva do superadmin RN3 ativo.';
