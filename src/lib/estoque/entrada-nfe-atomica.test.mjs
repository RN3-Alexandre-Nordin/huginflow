import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, realpathSync, existsSync } from 'node:fs'
import { describe, it, before, after } from 'node:test'

const PG_MODULES = realpathSync(process.env.HUGIN_PG_MODULES
  || join(homedir(), 'AppData', 'Local', 'Temp', 'hugin-pgtest', 'node_modules'))

const EMP_A = '11111111-1111-4111-8111-111111111111'
const EMP_B = '22222222-2222-4222-8222-222222222222'
const AUTH_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const AUTH_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const AUTH_SEM = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const AUTH_INATIVO = 'abababab-abab-4aba-8aba-abababababab'
const AUTH_DUP = 'acacacac-acac-4aca-8aca-acacacacacac'
const USER_A = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
const USER_B = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'
const USER_SEM = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1'
const USER_INATIVO = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1'
const USER_DUP_A = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1'
const USER_DUP_B = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2'
const FORN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const FORN_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddd0b'
const SKU = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SKU_CX = 'ffffffff-ffff-4fff-8fff-ffffffffff02'
const SKU_LOTE = 'ffffffff-ffff-4fff-8fff-ffffffffff03'
const SKU_SERIE = 'ffffffff-ffff-4fff-8fff-ffffffffff04'
const SKU_ALT = 'ffffffff-ffff-4fff-8fff-ffffffffff05'
const SKU_B = 'ffffffff-ffff-4fff-8fff-ffffffffff0b'
const LOCAL = '88888888-8888-4888-8888-888888888888'
const LOCAL_B = '77777777-7777-4777-8777-777777777777'
const CHAVE = '35261216836335000184550020000219111098203410'

const root = new URL('../../../', import.meta.url)
const migration = readFileSync(new URL('supabase/migrations/20261218153000_est_processar_entrada_atomica.sql', root), 'utf8')
const skuMigration = readFileSync(new URL('supabase/migrations/20261218100000_est_criar_sku_depara_nfe.sql', root), 'utf8')
const fixMigration = readFileSync(new URL('supabase/migrations/20261218200000_est_nfe_entrada_seguranca.sql', root), 'utf8')
const numbering = readFileSync(new URL('supabase/migrations/20261117183000_com_recebimento_importado_atomico.sql', root), 'utf8')
const actions = readFileSync(new URL('src/app/(app)/cockpit/estoque/entradas/actions.ts', root), 'utf8')
const assist = readFileSync(new URL('src/app/(app)/cockpit/estoque/entradas/nfe-assist-actions.ts', root), 'utf8')
const compras = readFileSync(new URL('src/app/(app)/cockpit/compras/notas/actions.ts', root), 'utf8')
const entrada = readFileSync(new URL('src/lib/estoque/processar-entrada.ts', root), 'utf8')
const xmlForm = readFileSync(new URL('src/app/(app)/cockpit/estoque/entradas/xml/ImportXmlForm.tsx', root), 'utf8')

let pgServer
let client
let dir
let pgSkip = ''

function xmlActionSlice() {
  const start = actions.indexOf('export async function criarEntradaNfeXmlAction')
  return actions.slice(start)
}

describe('Entrada XML NF-e — contrato e Postgres', () => {
  before(async () => {
    if (!existsSync(join(PG_MODULES, 'embedded-postgres', 'dist', 'index.js'))) {
      pgSkip = 'embedded-postgres ausente'
      return
    }
    const embedded = await import(pathToFileURL(join(PG_MODULES, 'embedded-postgres', 'dist', 'index.js')).href)
    const pg = await import(pathToFileURL(join(PG_MODULES, 'pg', 'lib', 'index.js')).href)
    const Client = pg.Client || pg.default?.Client
    dir = await mkdtemp(join(tmpdir(), 'hugin-entrada-nfe-'))
    pgServer = new embedded.default({
      databaseDir: dir,
      user: 'postgres',
      password: 'postgres',
      port: 55491,
      persistent: false,
      autoRehydrateSymlinks: true,
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
    })
    await pgServer.initialise()
    await pgServer.start()
    client = new Client({
      host: '127.0.0.1', port: 55491, user: 'postgres', password: 'postgres', database: 'postgres',
    })
    await client.connect()
    await client.query(`
      DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('hugin.test_uid', true), '')::uuid $$;
      CREATE TABLE public.usuarios (
        id uuid PRIMARY KEY, auth_user_id uuid, empresa_id uuid,
        role_global text, ativo boolean DEFAULT true, grupo_id uuid
      );
      CREATE TABLE public.grupos_acesso (
        id uuid PRIMARY KEY, empresa_id uuid, is_admin boolean, permissoes jsonb
      );
      CREATE OR REPLACE FUNCTION public.check_permission(slug text, action text)
      RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT CASE
          WHEN current_setting('hugin.perm_null', true) = '1' THEN NULL
          ELSE COALESCE((
            SELECT u.role_global IN ('superadmin', 'admin')
              OR COALESCE(g.is_admin, false)
              OR COALESCE((g.permissoes -> slug) ? action, false)
            FROM public.usuarios u
            LEFT JOIN public.grupos_acesso g ON g.id = u.grupo_id AND g.empresa_id = u.empresa_id
            WHERE u.auth_user_id = auth.uid() AND COALESCE(u.ativo, true)
            LIMIT 1
          ), false)
        END;
      $$;
      CREATE TABLE public.crm_leads (
        id uuid PRIMARY KEY, empresa_id uuid NOT NULL, nome text
      );
      CREATE TABLE public.cad_locais_estoque (
        id uuid PRIMARY KEY, empresa_id uuid NOT NULL, ativo boolean DEFAULT true
      );
      CREATE TABLE public.cad_skus (
        id uuid PRIMARY KEY, empresa_id uuid NOT NULL, codigo text NOT NULL,
        unidade_estoque text NOT NULL DEFAULT 'UN', ativo boolean DEFAULT true,
        controla_estoque boolean DEFAULT true, controla_lote boolean DEFAULT false,
        controla_serie boolean DEFAULT false, exige_validade boolean DEFAULT false
      );
      CREATE TABLE public.cad_sku_depara (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL,
        sku_id uuid NOT NULL, pessoa_id uuid NOT NULL, codigo_parceiro text NOT NULL,
        ativo boolean NOT NULL DEFAULT true,
        UNIQUE (empresa_id, pessoa_id, codigo_parceiro),
        UNIQUE (empresa_id, sku_id, pessoa_id)
      );
      CREATE TABLE public.cad_sku_unidade_conversao (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL,
        sku_id uuid, unidade_origem text NOT NULL, unidade_destino text NOT NULL,
        fator_conversao numeric NOT NULL
      );
      CREATE TABLE public.est_lotes_produto (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL,
        sku_id uuid NOT NULL, numero_lote text NOT NULL, data_validade date,
        data_fabricacao date, created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (empresa_id, sku_id, numero_lote)
      );
      CREATE TABLE public.est_entrada_lotes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL,
        numero text NOT NULL, origem text NOT NULL, status text NOT NULL,
        pessoa_id uuid, local_id uuid NOT NULL, documento text, nfe_chave text,
        nfe_xml_nome text, observacao text, erro_resumo text, usuario_id uuid,
        movimento_em timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.est_entrada_itens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid NOT NULL,
        lote_id uuid NOT NULL, linha integer NOT NULL, codigo_parceiro text, sku_id uuid,
        unidade_origem text NOT NULL, quantidade_origem numeric NOT NULL,
        unidade_estoque text, quantidade_estoque numeric, fator_conversao numeric,
        justificativa text, numero_lote text, numero_serie text, data_validade date,
        data_fabricacao date, lote_produto_id uuid, status text NOT NULL DEFAULT 'ok',
        movimento_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE public.est_movimentos (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id uuid, sku_id uuid,
        local_id uuid, quantidade numeric, lote_entrada_id uuid, tipo text,
        lote_produto_id uuid, numero_serie text
      );
      CREATE TABLE public.est_saldos (
        empresa_id uuid, sku_id uuid, local_id uuid, quantidade numeric,
        PRIMARY KEY (empresa_id, sku_id, local_id)
      );
    `)
    const triggerStart = numbering.indexOf('CREATE OR REPLACE FUNCTION public.est_entrada_lotes_atribuir_numero')
    const triggerEnd = numbering.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS com_importado_leituras_movimento_uq')
    await client.query(numbering.slice(triggerStart, triggerEnd))
    await client.query(migration)
    await client.query(skuMigration)
    await client.query(`
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION public.est_criar_sku_depara_nfe(uuid, text, text, text, text, numeric, text, text, text, numeric, text) TO anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION public.est_processar_entrada_atomica(uuid, uuid, jsonb, text, text, text, text, timestamptz) TO anon, authenticated, service_role;
      GRANT EXECUTE ON FUNCTION public.est_entrada_exigir_acesso() TO anon, authenticated, service_role;
    `)
    await client.query(fixMigration)
    await client.query(`
      CREATE OR REPLACE FUNCTION public.est_registrar_movimento_atomico(
        p_empresa_id uuid, p_tipo text, p_sku_id uuid, p_local_id uuid, p_quantidade numeric,
        p_local_destino_id uuid DEFAULT NULL, p_documento text DEFAULT NULL, p_pessoa_id uuid DEFAULT NULL,
        p_origem text DEFAULT NULL, p_lote_entrada_id uuid DEFAULT NULL, p_lote_retirada_id uuid DEFAULT NULL,
        p_lote_ajuste_id uuid DEFAULT NULL, p_lote_remessa_id uuid DEFAULT NULL, p_remessa_item_id uuid DEFAULT NULL,
        p_requisicao_id uuid DEFAULT NULL, p_ajuste_sinal text DEFAULT NULL, p_motivo_codigo text DEFAULT NULL,
        p_motivo text DEFAULT NULL, p_usuario_id uuid DEFAULT NULL, p_permitir_saldo_negativo boolean DEFAULT false,
        p_sku_poder_id uuid DEFAULT NULL, p_quantidade_poder numeric DEFAULT NULL, p_lote_produto_id uuid DEFAULT NULL,
        p_serie_id uuid DEFAULT NULL, p_numero_serie text DEFAULT NULL
      ) RETURNS jsonb LANGUAGE plpgsql AS $fn$
      DECLARE
        v_n integer;
        v_id uuid;
      BEGIN
        v_n := COALESCE(NULLIF(current_setting('hugin.mov_n', true), ''), '0')::int + 1;
        PERFORM set_config('hugin.mov_n', v_n::text, true);
        IF current_setting('hugin.segurar', true) = '1' THEN
          PERFORM pg_sleep(0.35);
        END IF;
        IF NULLIF(current_setting('hugin.falha_no', true), '')::int = v_n THEN
          RETURN jsonb_build_object('success', false, 'mensagem', 'SALDO_RECUSADO');
        END IF;
        IF current_setting('hugin.movimento_falso', true) = '1' THEN
          RETURN jsonb_build_object('success', true);
        END IF;
        INSERT INTO public.est_saldos (empresa_id, sku_id, local_id, quantidade)
        VALUES (p_empresa_id, p_sku_id, p_local_id, p_quantidade)
        ON CONFLICT (empresa_id, sku_id, local_id)
        DO UPDATE SET quantidade = public.est_saldos.quantidade + EXCLUDED.quantidade;
        INSERT INTO public.est_movimentos (
          empresa_id, sku_id, local_id, quantidade, lote_entrada_id, tipo, lote_produto_id, numero_serie
        ) VALUES (
          p_empresa_id, p_sku_id, p_local_id, p_quantidade, p_lote_entrada_id, 'entrada',
          p_lote_produto_id, p_numero_serie
        ) RETURNING id INTO v_id;
        RETURN jsonb_build_object(
          'success', true, 'movimento_id', v_id, 'empresa_id', p_empresa_id,
          'sku_id', p_sku_id, 'lote_produto_id', p_lote_produto_id, 'serie_id', NULL
        );
      END $fn$;

      INSERT INTO public.usuarios (id, auth_user_id, empresa_id, role_global, ativo) VALUES
        ('${USER_A}', '${AUTH_A}', '${EMP_A}', 'admin', true),
        ('${USER_B}', '${AUTH_B}', '${EMP_B}', 'admin', true),
        ('${USER_INATIVO}', '${AUTH_INATIVO}', '${EMP_A}', 'admin', false);
      INSERT INTO public.grupos_acesso (id, empresa_id, is_admin, permissoes)
      VALUES ('${USER_SEM}', '${EMP_A}', false, '{}'::jsonb);
      INSERT INTO public.usuarios (id, auth_user_id, empresa_id, role_global, grupo_id)
      VALUES ('${USER_SEM}', '${AUTH_SEM}', '${EMP_A}', 'operador', '${USER_SEM}');
      INSERT INTO public.crm_leads (id, empresa_id, nome) VALUES
        ('${FORN}', '${EMP_A}', 'Fornecedor A'),
        ('${FORN_B}', '${EMP_B}', 'Fornecedor B');
      INSERT INTO public.cad_locais_estoque (id, empresa_id) VALUES
        ('${LOCAL}', '${EMP_A}'), ('${LOCAL_B}', '${EMP_B}');
      INSERT INTO public.cad_skus (id, empresa_id, codigo, unidade_estoque, controla_lote, controla_serie, exige_validade) VALUES
        ('${SKU}', '${EMP_A}', 'SKU-A', 'UN', false, false, false),
        ('${SKU_CX}', '${EMP_A}', 'SKU-CX', 'UN', false, false, false),
        ('${SKU_LOTE}', '${EMP_A}', 'SKU-LOTE', 'UN', true, false, true),
        ('${SKU_SERIE}', '${EMP_A}', 'SKU-SERIE', 'UN', false, true, false),
        ('${SKU_ALT}', '${EMP_A}', 'SKU-ALT', 'UN', false, false, false),
        ('${SKU_B}', '${EMP_B}', 'SKU-B', 'UN', false, false, false);
      INSERT INTO public.cad_sku_depara (empresa_id, sku_id, pessoa_id, codigo_parceiro) VALUES
        ('${EMP_A}', '${SKU}', '${FORN}', 'REP-1'),
        ('${EMP_A}', '${SKU_CX}', '${FORN}', 'CX-1'),
        ('${EMP_A}', '${SKU_LOTE}', '${FORN}', 'LT-1'),
        ('${EMP_A}', '${SKU_SERIE}', '${FORN}', 'SR-1');
      INSERT INTO public.cad_sku_unidade_conversao (empresa_id, sku_id, unidade_origem, unidade_destino, fator_conversao)
      VALUES ('${EMP_A}', '${SKU_CX}', 'CX', 'UN', 12);
    `)
  })

  after(async () => {
    await client?.end().catch(() => {})
    await pgServer?.stop().catch(() => {})
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
  })

  async function limpar() {
    await client.query(`
      SELECT set_config('hugin.falha_no', '', false);
      SELECT set_config('hugin.segurar', '', false);
      SELECT set_config('hugin.movimento_falso', '', false);
      SELECT set_config('hugin.perm_null', '', false);
      SELECT set_config('hugin.mov_n', '0', false);
      DELETE FROM public.est_entrada_itens;
      DELETE FROM public.est_entrada_lotes;
      DELETE FROM public.est_movimentos;
      DELETE FROM public.est_saldos;
      DELETE FROM public.est_lotes_produto;
      DELETE FROM public.cad_sku_depara;
      INSERT INTO public.cad_sku_depara (empresa_id, sku_id, pessoa_id, codigo_parceiro, ativo) VALUES
        ('${EMP_A}', '${SKU}', '${FORN}', 'REP-1', true),
        ('${EMP_A}', '${SKU_CX}', '${FORN}', 'CX-1', true),
        ('${EMP_A}', '${SKU_LOTE}', '${FORN}', 'LT-1', true),
        ('${EMP_A}', '${SKU_SERIE}', '${FORN}', 'SR-1', true);
    `)
  }

  function itensSql(itens) {
    return JSON.stringify(itens).replace(/'/g, "''")
  }

  async function efetivar(itens, uid = AUTH_A, chave = CHAVE, pessoa = FORN, local = LOCAL) {
    const result = await client.query(
      `WITH cfg AS (SELECT set_config('hugin.test_uid', $1, true))
       SELECT public.est_processar_entrada_atomica(
         $2::uuid, $3::uuid, $4::jsonb, 'NF-e 21911', $5, 'nfe.xml', 'Emitente teste', now()
       ) AS res
       FROM cfg`,
      [uid, pessoa, local, JSON.stringify(itens), chave],
    )
    return result.rows[0].res
  }

  async function contagens() {
    const { rows } = await client.query(`
      SELECT
        (SELECT count(*) FROM public.est_entrada_lotes) AS lotes,
        (SELECT count(*) FROM public.est_entrada_itens) AS itens,
        (SELECT count(*) FROM public.est_movimentos) AS movimentos,
        (SELECT COALESCE(sum(quantidade),0) FROM public.est_saldos) AS saldo,
        (SELECT count(*) FROM public.est_lotes_produto) AS lotes_produto
    `)
    return rows[0]
  }

  it('a action XML chama a RPC atômica e o fluxo manual permanece no processador atual', () => {
    const xml = xmlActionSlice()
    assert.match(xml, /est_processar_entrada_atomica/)
    assert.equal(xml.includes('processarLoteEntrada'), false)
    assert.match(actions, /criarEntradaLoteTelaAction/)
    assert.match(actions, /criarEntradaPlanilhaAction/)
    assert.match(actions, /processarLoteEntrada/)
    assert.equal(xml.includes('Promise.all'), false)
    assert.match(entrada, /export async function processarLoteEntrada/)
    assert.match(migration, /est_registrar_movimento_atomico/)
    assert.equal(migration.includes('CREATE OR REPLACE FUNCTION public.est_registrar_movimento_atomico'), false)
    assert.equal(fixMigration.includes('CREATE OR REPLACE FUNCTION public.est_registrar_movimento_atomico'), false)
    assert.match(migration, /pg_advisory_xact_lock/)
    assert.match(fixMigration, /pg_advisory_xact_lock/)
    assert.equal(fixMigration.includes('CREATE TEMP TABLE'), false)
    assert.match(fixMigration, /SET search_path = pg_catalog, public, pg_temp/)
    assert.match(xmlForm, /skuOverrides/)
    assert.match(xmlForm, /loteOverrides/)
    assert.match(xmlForm, /criarEntradaNfeXmlAction/)
    assert.match(xmlForm, /status: 'processando'/)
    assert.match(xmlForm, /status: 'sucesso'/)
    assert.match(xmlForm, /status: 'erro'/)
    assert.match(xmlForm, /router\.push\('\/cockpit\/estoque\/entradas'\)/)
    assert.equal(xmlForm.includes('router.push(`/cockpit/estoque/entradas/${res.loteId}`)'), false)
    assert.match(xmlForm, /Falha inesperada ao efetivar a entrada/)
    const preview = assist.slice(assist.indexOf('export async function previewNfeLinhasAction'))
    assert.match(preview, /numero_serie:\s*it\.n_serie/)
    assert.match(xml, /parsed\.itens\[idx\]\?\.n_serie/)
    assert.match(assist, /existingDepara\.ativo === false/)
    assert.match(compras, /processarLoteEntrada/)
    assert.equal(compras.includes('est_processar_entrada_atomica'), false)
    assert.match(fixMigration, /SELECT empresa_id,/)
    assert.match(fixMigration, /est_entrada_lotes_empresa_nfe_chave_uq permanece o mesmo/)
  })

  it('efetiva 370 linhas, preserva códigos repetidos e fecha saldo com o Cardex', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    const itens = Array.from({ length: 370 }, (_, i) => ({
      linha: i + 1,
      codigo_parceiro: i % 2 === 0 ? 'REP-1' : 'CX-1',
      sku_id: null,
      unidade_origem: i % 2 === 0 ? 'UN' : 'CX',
      quantidade_origem: 1,
      justificativa: 'Entrada importada via XML NF-e',
    }))
    const res = await efetivar(itens)
    assert.equal(res.sucesso, true)
    assert.equal(res.status, 'concluido')
    assert.equal(res.itensValidos, 370)
    assert.match(res.numero, /^ENT-\d{8}-\d{4}$/)
    const c = await contagens()
    assert.equal(Number(c.lotes), 1)
    assert.equal(Number(c.itens), 370)
    assert.equal(Number(c.movimentos), 370)
    const repetidos = await client.query(`
      SELECT count(*) AS n FROM public.est_entrada_itens WHERE codigo_parceiro = 'REP-1'
    `)
    assert.equal(Number(repetidos.rows[0].n), 185)
    const linhas = await client.query(`SELECT count(DISTINCT linha) AS n FROM public.est_entrada_itens`)
    assert.equal(Number(linhas.rows[0].n), 370)
    const conv = await client.query(`
      SELECT quantidade_origem, quantidade_estoque, fator_conversao
      FROM public.est_entrada_itens WHERE codigo_parceiro = 'CX-1' LIMIT 1
    `)
    assert.equal(Number(conv.rows[0].quantidade_origem), 1)
    assert.equal(Number(conv.rows[0].quantidade_estoque), 12)
    assert.equal(Number(conv.rows[0].fator_conversao), 12)
    const saldoA = await client.query(`SELECT quantidade FROM public.est_saldos WHERE sku_id = '${SKU}'`)
    const saldoCx = await client.query(`SELECT quantidade FROM public.est_saldos WHERE sku_id = '${SKU_CX}'`)
    const cardexA = await client.query(`SELECT COALESCE(sum(quantidade),0) AS q FROM public.est_movimentos WHERE sku_id = '${SKU}'`)
    const cardexCx = await client.query(`SELECT COALESCE(sum(quantidade),0) AS q FROM public.est_movimentos WHERE sku_id = '${SKU_CX}'`)
    assert.equal(Number(saldoA.rows[0].quantidade), Number(cardexA.rows[0].q))
    assert.equal(Number(saldoCx.rows[0].quantidade), Number(cardexCx.rows[0].q))
    assert.equal(Number(saldoA.rows[0].quantidade), 185)
    assert.equal(Number(saldoCx.rows[0].quantidade), 185 * 12)
    const vinculados = await client.query(`
      SELECT count(*) AS n FROM public.est_entrada_itens WHERE movimento_id IS NOT NULL
    `)
    assert.equal(Number(vinculados.rows[0].n), 370)
  })

  it('falha intermediária desfaz lote, itens, movimentos e saldo', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    await client.query(`SELECT set_config('hugin.falha_no', '2', false)`)
    await assert.rejects(
      () => efetivar([
        { linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1 },
        { linha: 2, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 2 },
      ]),
      /não confirmado|cancelada/,
    )
    const c = await contagens()
    assert.equal(Number(c.lotes), 0)
    assert.equal(Number(c.itens), 0)
    assert.equal(Number(c.movimentos), 0)
    assert.equal(Number(c.saldo), 0)
  })

  it('retorno sem movimento confirmado também desfaz a transação', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    await client.query(`SELECT set_config('hugin.movimento_falso', '1', false)`)
    await assert.rejects(
      () => efetivar([{ linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1 }]),
      /não confirmado/,
    )
    const c = await contagens()
    assert.equal(Number(c.lotes), 0)
    assert.equal(Number(c.movimentos), 0)
  })

  it('bloqueia NF-e duplicada, inclusive em solicitações concorrentes', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    const item = [{ linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1 }]
    await efetivar(item, AUTH_A, CHAVE)
    await assert.rejects(() => efetivar(item, AUTH_A, CHAVE), /já foi processada/)
    await limpar()
    const pg = await import(pathToFileURL(join(PG_MODULES, 'pg', 'lib', 'index.js')).href)
    const Client = pg.Client || pg.default?.Client
    const a = new Client({ host: '127.0.0.1', port: 55491, user: 'postgres', password: 'postgres', database: 'postgres' })
    const b = new Client({ host: '127.0.0.1', port: 55491, user: 'postgres', password: 'postgres', database: 'postgres' })
    await a.connect()
    await b.connect()
    await a.query(`SELECT set_config('hugin.segurar', '1', false)`)
    await b.query(`SELECT set_config('hugin.segurar', '1', false)`)
    const chamada = (conexao) => conexao.query(
      `WITH cfg AS (SELECT set_config('hugin.test_uid', '${AUTH_A}', true))
       SELECT public.est_processar_entrada_atomica(
         '${FORN}'::uuid, '${LOCAL}'::uuid, '${itensSql(item)}'::jsonb,
         'NF-e 21911', '${CHAVE}', 'nfe.xml', 'Emitente teste', now()
       ) AS res FROM cfg`,
    )
    const resultados = await Promise.allSettled([chamada(a), chamada(b)])
    await a.end()
    await b.end()
    await client.query(`SELECT set_config('hugin.segurar', '', false)`)
    assert.equal(resultados.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(resultados.filter((r) => r.status === 'rejected').length, 1)
    const c = await contagens()
    assert.equal(Number(c.lotes), 1)
    assert.equal(Number(c.movimentos), 1)
  })

  it('grava lote, validade e série e recusa item incompleto antes de movimentar', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    await assert.rejects(
      () => efetivar([{ linha: 1, codigo_parceiro: 'LT-1', unidade_origem: 'UN', quantidade_origem: 1 }]),
      /lote/,
    )
    assert.equal(Number((await contagens()).lotes), 0)

    const lote = await efetivar([{
      linha: 1, codigo_parceiro: 'LT-1', unidade_origem: 'UN', quantidade_origem: 2,
      numero_lote: 'L-99', data_validade: '2027-01-31', data_fabricacao: '2026-01-31',
    }], AUTH_A, CHAVE + 'L')
    assert.equal(lote.sucesso, true)
    const gravado = await client.query(`
      SELECT i.numero_lote, i.data_validade::text AS data_validade, i.lote_produto_id, m.lote_produto_id AS mov_lote
      FROM public.est_entrada_itens i
      JOIN public.est_movimentos m ON m.id = i.movimento_id
    `)
    assert.equal(gravado.rows[0].numero_lote, 'L-99')
    assert.equal(gravado.rows[0].data_validade, '2027-01-31')
    assert.equal(gravado.rows[0].lote_produto_id, gravado.rows[0].mov_lote)

    await limpar()
    await assert.rejects(
      () => efetivar([{
        linha: 1, codigo_parceiro: 'SR-1', unidade_origem: 'UN', quantidade_origem: 2, numero_serie: 'S1',
      }], AUTH_A, CHAVE + 'S'),
      /série/,
    )
    const serie = await efetivar([{
      linha: 1, codigo_parceiro: 'SR-1', unidade_origem: 'UN', quantidade_origem: 2, numero_serie: 'S1,S2',
    }], AUTH_A, CHAVE + 'S')
    assert.equal(serie.sucesso, true)
    const movs = await client.query(`SELECT quantidade, numero_serie FROM public.est_movimentos ORDER BY numero_serie`)
    assert.equal(movs.rows.length, 2)
    assert.deepEqual(movs.rows.map((r) => r.numero_serie), ['S1', 'S2'])
    assert.equal(Number((await client.query(`SELECT quantidade FROM public.est_saldos WHERE sku_id = '${SKU_SERIE}'`)).rows[0].quantidade), 2)
  })

  it('recusa usuário sem permissão, SKU de outra empresa e local alheio', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    const item = [{ linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1 }]
    await assert.rejects(() => efetivar(item, AUTH_SEM), /Sem permissão/)
    await assert.rejects(() => efetivar(item, AUTH_A, CHAVE, FORN_B, LOCAL), /Fornecedor/)
    await assert.rejects(() => efetivar(item, AUTH_A, CHAVE, FORN, LOCAL_B), /Local/)
    await assert.rejects(
      () => efetivar([{ linha: 1, sku_id: SKU_B, unidade_origem: 'UN', quantidade_origem: 1 }]),
      /não pertence a esta empresa/,
    )
    await assert.rejects(() => efetivar(item, AUTH_B, CHAVE, FORN, LOCAL), /Fornecedor|Local|Sessão/)
    const c = await contagens()
    assert.equal(Number(c.lotes), 0)
    assert.equal(Number(c.movimentos), 0)
  })

  it('ignora tabela temporária preexistente e efetiva o lote', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    await client.query(`
      CREATE TEMP TABLE tmp_est_entrada_itens (
        linha integer PRIMARY KEY, sku_id uuid, quantidade_origem numeric
      );
      INSERT INTO tmp_est_entrada_itens VALUES (1, '${SKU_B}', 999);
    `)
    const res = await efetivar([
      { linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1 },
    ], AUTH_A, CHAVE + 'TMP')
    assert.equal(res.sucesso, true)
    const c = await contagens()
    assert.equal(Number(c.lotes), 1)
    assert.equal(Number(c.itens), 1)
    assert.equal(Number(c.movimentos), 1)
    const poisoned = await client.query(`SELECT sku_id FROM public.est_entrada_itens`)
    assert.equal(poisoned.rows[0].sku_id, SKU)
    await client.query(`DROP TABLE IF EXISTS tmp_est_entrada_itens`)
  })

  it('recusa usuário inativo, autorização NULL e sessão ambígua com rollback', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    const item = [{ linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1 }]
    await assert.rejects(() => efetivar(item, AUTH_INATIVO), /inativo|Sessão/)
    await client.query(`SELECT set_config('hugin.perm_null', '1', false)`)
    await assert.rejects(() => efetivar(item, AUTH_SEM), /Sem permissão/)
    await client.query(`SELECT set_config('hugin.perm_null', '', false)`)
    await client.query(`
      INSERT INTO public.usuarios (id, auth_user_id, empresa_id, role_global, ativo) VALUES
        ('${USER_DUP_A}', '${AUTH_DUP}', '${EMP_A}', 'admin', true),
        ('${USER_DUP_B}', '${AUTH_DUP}', '${EMP_A}', 'admin', true)
    `)
    await assert.rejects(() => efetivar(item, AUTH_DUP), /mais de um usuário/)
    const skuNull = await client.query(
      `WITH cfg AS (SELECT set_config('hugin.test_uid', $1, true), set_config('hugin.perm_null', '1', true))
       SELECT public.est_criar_sku_depara_nfe(
         $2::uuid, 'NOVO-1', 'Item novo', 'UN', 'UN', NULL, NULL, NULL, NULL, NULL, 'SKU-NOVO'
       ) AS res FROM cfg`,
      [AUTH_SEM, FORN],
    )
    assert.equal(skuNull.rows[0].res.ok, false)
    assert.match(skuNull.rows[0].res.error, /permissão/)
    const skuInativo = await client.query(
      `WITH cfg AS (SELECT set_config('hugin.test_uid', $1, true))
       SELECT public.est_criar_sku_depara_nfe(
         $2::uuid, 'NOVO-1', 'Item novo', 'UN', 'UN', NULL, NULL, NULL, NULL, NULL, 'SKU-NOVO'
       ) AS res FROM cfg`,
      [AUTH_INATIVO, FORN],
    )
    assert.equal(skuInativo.rows[0].res.ok, false)
    assert.match(skuInativo.rows[0].res.error, /inativo|Sessão/)
    await client.query(`DELETE FROM public.usuarios WHERE id IN ('${USER_DUP_A}', '${USER_DUP_B}')`)
    const c = await contagens()
    assert.equal(Number(c.lotes), 0)
    assert.equal(Number(c.movimentos), 0)
  })

  it('restringe EXECUTE a authenticated e bloqueia funções internas', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    const { rows } = await client.query(`
      SELECT p.proname,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
             has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN (
          'est_criar_sku_depara_nfe',
          'est_processar_entrada_atomica',
          'est_entrada_exigir_acesso',
          'est_entrada_fator_conversao',
          'est_entrada_resolver_lote_produto'
        )
      ORDER BY p.proname
    `)
    const byName = Object.fromEntries(rows.map((r) => [r.proname, r]))
    assert.equal(byName.est_criar_sku_depara_nfe.anon, false)
    assert.equal(byName.est_criar_sku_depara_nfe.authenticated, true)
    assert.equal(byName.est_criar_sku_depara_nfe.service_role, false)
    assert.equal(byName.est_processar_entrada_atomica.anon, false)
    assert.equal(byName.est_processar_entrada_atomica.authenticated, true)
    assert.equal(byName.est_processar_entrada_atomica.service_role, false)
    for (const nome of ['est_entrada_exigir_acesso', 'est_entrada_fator_conversao', 'est_entrada_resolver_lote_produto']) {
      assert.equal(byName[nome].anon, false)
      assert.equal(byName[nome].authenticated, false)
      assert.equal(byName[nome].service_role, false)
    }
    try {
      await client.query('SET ROLE anon')
      await assert.rejects(
        () => client.query(`SELECT public.est_criar_sku_depara_nfe(
          '${FORN}'::uuid, 'X', 'X', 'UN', 'UN', NULL, NULL, NULL, NULL, NULL, 'X'
        )`),
        /permission denied|permissão/,
      )
    } finally {
      await client.query('RESET ROLE')
    }
    try {
      await client.query('SET ROLE service_role')
      await assert.rejects(
        () => client.query(`SELECT public.est_processar_entrada_atomica(
          '${FORN}'::uuid, '${LOCAL}'::uuid, '[]'::jsonb
        )`),
        /permission denied|permissão/,
      )
    } finally {
      await client.query('RESET ROLE')
    }
    try {
      await client.query('SET ROLE authenticated')
      await assert.rejects(
        () => client.query(`SELECT public.est_entrada_exigir_acesso()`),
        /permission denied|permissão/,
      )
    } finally {
      await client.query('RESET ROLE')
    }
  })

  it('revalida de-para alterado, inativo, ambíguo e SKU incompatível com rollback', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    await client.query(`
      UPDATE public.cad_sku_depara
      SET sku_id = '${SKU_ALT}'
      WHERE empresa_id = '${EMP_A}' AND codigo_parceiro = 'REP-1'
    `)
    await assert.rejects(
      () => efetivar([{
        linha: 1, codigo_parceiro: 'REP-1', sku_id: SKU, unidade_origem: 'UN', quantidade_origem: 1,
      }], AUTH_A, CHAVE + 'ALT'),
      /alterado após a prévia|não corresponde/,
    )
    assert.equal(Number((await contagens()).lotes), 0)

    await limpar()
    await client.query(`
      UPDATE public.cad_sku_depara
      SET ativo = false
      WHERE empresa_id = '${EMP_A}' AND codigo_parceiro = 'REP-1'
    `)
    await assert.rejects(
      () => efetivar([{
        linha: 1, codigo_parceiro: 'REP-1', sku_id: SKU, unidade_origem: 'UN', quantidade_origem: 1,
      }], AUTH_A, CHAVE + 'INA'),
      /inativo/,
    )
    assert.equal(Number((await contagens()).movimentos), 0)

    await limpar()
    await client.query(`
      INSERT INTO public.cad_sku_depara (empresa_id, sku_id, pessoa_id, codigo_parceiro, ativo)
      VALUES ('${EMP_A}', '${SKU_ALT}', '${FORN}', 'rep-1', true)
    `)
    await assert.rejects(
      () => efetivar([{
        linha: 1, codigo_parceiro: 'REP-1', unidade_origem: 'UN', quantidade_origem: 1,
      }], AUTH_A, CHAVE + 'AMB'),
      /ambíguo/,
    )
    assert.equal(Number((await contagens()).lotes), 0)

    await limpar()
    await assert.rejects(
      () => efetivar([{
        linha: 1, codigo_parceiro: 'REP-1', sku_id: SKU_CX, unidade_origem: 'UN', quantidade_origem: 1,
      }], AUTH_A, CHAVE + 'SKU'),
      /não corresponde|alterado após a prévia/,
    )
    const c = await contagens()
    assert.equal(Number(c.lotes), 0)
    assert.equal(Number(c.itens), 0)
    assert.equal(Number(c.movimentos), 0)
    assert.equal(Number(c.saldo), 0)
  })

  it('exige série na efetivação quando o XML informa controle unitário', async (t) => {
    if (pgSkip) return t.skip(pgSkip)
    await limpar()
    await assert.rejects(
      () => efetivar([{
        linha: 1, codigo_parceiro: 'SR-1', unidade_origem: 'UN', quantidade_origem: 1,
      }], AUTH_A, CHAVE + 'SR0'),
      /série/,
    )
    assert.equal(Number((await contagens()).lotes), 0)
    const ok = await efetivar([{
      linha: 1, codigo_parceiro: 'SR-1', unidade_origem: 'UN', quantidade_origem: 1, numero_serie: 'NS-1',
    }], AUTH_A, CHAVE + 'SR1')
    assert.equal(ok.sucesso, true)
    const mov = await client.query(`SELECT numero_serie FROM public.est_movimentos`)
    assert.equal(mov.rows[0].numero_serie, 'NS-1')
  })
})
