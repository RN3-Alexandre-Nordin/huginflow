-- Cadastro administrativo de impressoras (B04.2).
-- Extensão documentada no contrato: codigo, fabricante e conexao.
-- Sem sessões, trabalhos, fila ou vínculo permanente com estação/operador.
-- B04.4/B05: recusar mudança de mac_bluetooth enquanto houver sessão ativa
-- ou trabalho reservado/em_execucao desta impressora.

CREATE TABLE public.zpa_impressoras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL REFERENCES public.empresas (id),
  codigo text NOT NULL,
  nome text NOT NULL,
  fabricante text NOT NULL DEFAULT 'zebra' CHECK (fabricante = 'zebra'),
  modelo text NULL,
  classe text NOT NULL CHECK (classe IN ('portatil', 'mesa')),
  conexao text NOT NULL CHECK (conexao IN ('bluetooth', 'usb', 'rede')),
  mac_bluetooth text NULL CHECK (
    mac_bluetooth IS NULL OR mac_bluetooth ~ '^([0-9A-F]{2}:){5}[0-9A-F]{2}$'
  ),
  numero_serie text NULL,
  firmware text NULL,
  local_estoque_id uuid NULL,
  ativo boolean NOT NULL DEFAULT true,
  bloqueio_envio_em timestamptz NULL,
  bloqueio_envio_motivo text NULL,
  bloqueio_liberado_em timestamptz NULL,
  bloqueio_liberado_por uuid NULL REFERENCES public.usuarios (id),
  criada_por uuid NULL REFERENCES public.usuarios (id),
  atualizada_por uuid NULL REFERENCES public.usuarios (id),
  mac_alterado_em timestamptz NULL,
  mac_alterado_por uuid NULL REFERENCES public.usuarios (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa_id, codigo),
  UNIQUE (empresa_id, id),
  CONSTRAINT zpa_impressoras_mac_so_bluetooth CHECK (
    conexao = 'bluetooth' OR mac_bluetooth IS NULL
  ),
  CONSTRAINT zpa_impressoras_bluetooth_exige_mac CHECK (
    conexao <> 'bluetooth' OR mac_bluetooth IS NOT NULL
  )
);

CREATE UNIQUE INDEX zpa_impressoras_mac_empresa
  ON public.zpa_impressoras (empresa_id, mac_bluetooth)
  WHERE mac_bluetooth IS NOT NULL;

CREATE UNIQUE INDEX zpa_impressoras_serie_empresa
  ON public.zpa_impressoras (empresa_id, numero_serie)
  WHERE numero_serie IS NOT NULL;

CREATE INDEX zpa_impressoras_empresa_codigo
  ON public.zpa_impressoras (empresa_id, codigo);

CREATE TRIGGER zpa_impressoras_local_empresa
  BEFORE INSERT OR UPDATE OF local_estoque_id, empresa_id ON public.zpa_impressoras
  FOR EACH ROW EXECUTE FUNCTION public.zpa_estacao_local_mesma_empresa();

CREATE OR REPLACE FUNCTION public.zpa_mac_bluetooth(p_mac text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_hex text;
BEGIN
  IF p_mac IS NULL OR btrim(p_mac) = '' THEN
    RETURN NULL;
  END IF;
  v_hex := upper(regexp_replace(btrim(p_mac), '[^0-9A-Fa-f]', '', 'g'));
  IF v_hex !~ '^[0-9A-F]{12}$' THEN
    RAISE EXCEPTION 'mac_invalido';
  END IF;
  RETURN substring(v_hex, 1, 2) || ':' || substring(v_hex, 3, 2) || ':' ||
         substring(v_hex, 5, 2) || ':' || substring(v_hex, 7, 2) || ':' ||
         substring(v_hex, 9, 2) || ':' || substring(v_hex, 11, 2);
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_cadastrar_impressora(
  p_empresa_id uuid,
  p_nome text,
  p_modelo text,
  p_classe text,
  p_conexao text,
  p_mac_bluetooth text DEFAULT NULL,
  p_numero_serie text DEFAULT NULL,
  p_local_estoque_id uuid DEFAULT NULL,
  p_ativo boolean DEFAULT true,
  p_criada_por uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_seq integer;
  v_id uuid;
  v_codigo text;
  v_nome text := btrim(p_nome);
  v_modelo text := NULLIF(btrim(COALESCE(p_modelo, '')), '');
  v_serie text := NULLIF(btrim(COALESCE(p_numero_serie, '')), '');
  v_mac text;
BEGIN
  IF v_nome IS NULL OR v_nome = '' THEN
    RAISE EXCEPTION 'nome_obrigatorio';
  END IF;
  IF p_classe NOT IN ('portatil', 'mesa') THEN
    RAISE EXCEPTION 'classe_invalida';
  END IF;
  IF p_conexao NOT IN ('bluetooth', 'usb', 'rede') THEN
    RAISE EXCEPTION 'conexao_invalida';
  END IF;
  IF p_ativo IS NULL THEN
    RAISE EXCEPTION 'situacao_obrigatoria';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo = true) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF p_criada_por IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_criada_por AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'usuario_invalido';
  END IF;

  v_mac := public.zpa_mac_bluetooth(p_mac_bluetooth);
  IF p_conexao = 'bluetooth' AND v_mac IS NULL THEN
    RAISE EXCEPTION 'mac_obrigatorio';
  END IF;
  IF p_conexao <> 'bluetooth' AND v_mac IS NOT NULL THEN
    RAISE EXCEPTION 'mac_apenas_bluetooth';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('zpa-impressora:' || p_empresa_id::text, 0));
  SELECT COALESCE(MAX(SUBSTRING(codigo FROM 5)::integer), 0) + 1
    INTO v_seq
  FROM public.zpa_impressoras
  WHERE empresa_id = p_empresa_id AND codigo ~ '^IMP-[0-9]+$';
  v_codigo := 'IMP-' || lpad(v_seq::text, 4, '0');

  BEGIN
    INSERT INTO public.zpa_impressoras (
      empresa_id, codigo, nome, fabricante, modelo, classe, conexao,
      mac_bluetooth, numero_serie, local_estoque_id, ativo, criada_por, atualizada_por
    ) VALUES (
      p_empresa_id, v_codigo, v_nome, 'zebra', v_modelo, p_classe, p_conexao,
      v_mac, v_serie, p_local_estoque_id, p_ativo, p_criada_por, p_criada_por
    )
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      IF SQLERRM ILIKE '%zpa_impressoras_mac_empresa%' THEN
        RAISE EXCEPTION 'mac_duplicado';
      ELSIF SQLERRM ILIKE '%zpa_impressoras_serie_empresa%' THEN
        RAISE EXCEPTION 'serie_duplicada';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN jsonb_build_object(
    'id', v_id,
    'codigo', v_codigo,
    'empresa_id', p_empresa_id,
    'nome', v_nome,
    'fabricante', 'zebra',
    'modelo', v_modelo,
    'classe', p_classe,
    'conexao', p_conexao,
    'mac_bluetooth', v_mac,
    'numero_serie', v_serie,
    'local_estoque_id', p_local_estoque_id,
    'ativo', p_ativo
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.zpa_atualizar_cadastro_impressora(
  p_empresa_id uuid,
  p_impressora_id uuid,
  p_nome text,
  p_modelo text,
  p_classe text,
  p_conexao text,
  p_mac_bluetooth text,
  p_numero_serie text,
  p_local_estoque_id uuid,
  p_ativo boolean,
  p_atualizada_por uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_imp public.zpa_impressoras%ROWTYPE;
  v_nome text := btrim(p_nome);
  v_modelo text := NULLIF(btrim(COALESCE(p_modelo, '')), '');
  v_serie text := NULLIF(btrim(COALESCE(p_numero_serie, '')), '');
  v_mac text;
BEGIN
  IF v_nome IS NULL OR v_nome = '' THEN
    RAISE EXCEPTION 'nome_obrigatorio';
  END IF;
  IF p_classe NOT IN ('portatil', 'mesa') THEN
    RAISE EXCEPTION 'classe_invalida';
  END IF;
  IF p_conexao NOT IN ('bluetooth', 'usb', 'rede') THEN
    RAISE EXCEPTION 'conexao_invalida';
  END IF;
  IF p_ativo IS NULL THEN
    RAISE EXCEPTION 'situacao_obrigatoria';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.empresas WHERE id = p_empresa_id AND ativo = true) THEN
    RAISE EXCEPTION 'empresa_inativa';
  END IF;
  IF p_atualizada_por IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.usuarios
    WHERE id = p_atualizada_por AND empresa_id = p_empresa_id AND ativo IS DISTINCT FROM false
  ) THEN
    RAISE EXCEPTION 'usuario_invalido';
  END IF;

  v_mac := public.zpa_mac_bluetooth(p_mac_bluetooth);
  IF p_conexao = 'bluetooth' AND v_mac IS NULL THEN
    RAISE EXCEPTION 'mac_obrigatorio';
  END IF;
  IF p_conexao <> 'bluetooth' AND v_mac IS NOT NULL THEN
    RAISE EXCEPTION 'mac_apenas_bluetooth';
  END IF;

  SELECT * INTO v_imp
  FROM public.zpa_impressoras
  WHERE id = p_impressora_id AND empresa_id = p_empresa_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'impressora_inexistente';
  END IF;

  BEGIN
    UPDATE public.zpa_impressoras
    SET nome = v_nome,
        modelo = v_modelo,
        classe = p_classe,
        conexao = p_conexao,
        mac_bluetooth = v_mac,
        numero_serie = v_serie,
        local_estoque_id = p_local_estoque_id,
        ativo = p_ativo,
        atualizada_por = p_atualizada_por,
        mac_alterado_em = CASE
          WHEN v_mac IS DISTINCT FROM v_imp.mac_bluetooth THEN now()
          ELSE v_imp.mac_alterado_em
        END,
        mac_alterado_por = CASE
          WHEN v_mac IS DISTINCT FROM v_imp.mac_bluetooth THEN p_atualizada_por
          ELSE v_imp.mac_alterado_por
        END,
        updated_at = now()
    WHERE id = p_impressora_id AND empresa_id = p_empresa_id
    RETURNING * INTO v_imp;
  EXCEPTION
    WHEN unique_violation THEN
      IF SQLERRM ILIKE '%zpa_impressoras_mac_empresa%' THEN
        RAISE EXCEPTION 'mac_duplicado';
      ELSIF SQLERRM ILIKE '%zpa_impressoras_serie_empresa%' THEN
        RAISE EXCEPTION 'serie_duplicada';
      ELSE
        RAISE;
      END IF;
  END;

  RETURN jsonb_build_object(
    'id', v_imp.id,
    'codigo', v_imp.codigo,
    'empresa_id', v_imp.empresa_id,
    'nome', v_imp.nome,
    'fabricante', v_imp.fabricante,
    'modelo', v_imp.modelo,
    'classe', v_imp.classe,
    'conexao', v_imp.conexao,
    'mac_bluetooth', v_imp.mac_bluetooth,
    'numero_serie', v_imp.numero_serie,
    'firmware', v_imp.firmware,
    'local_estoque_id', v_imp.local_estoque_id,
    'ativo', v_imp.ativo,
    'mac_alterado_em', v_imp.mac_alterado_em
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zpa_mac_bluetooth(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_cadastrar_impressora(uuid, text, text, text, text, text, text, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zpa_atualizar_cadastro_impressora(uuid, uuid, text, text, text, text, text, text, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zpa_mac_bluetooth(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_cadastrar_impressora(uuid, text, text, text, text, text, text, uuid, boolean, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.zpa_atualizar_cadastro_impressora(uuid, uuid, text, text, text, text, text, text, uuid, boolean, uuid) TO service_role;

REVOKE ALL ON public.zpa_impressoras FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.zpa_impressoras TO service_role;

ALTER TABLE public.zpa_impressoras ENABLE ROW LEVEL SECURITY;
