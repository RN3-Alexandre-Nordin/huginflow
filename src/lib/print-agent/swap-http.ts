import { authenticatePrintAgent } from './authenticate'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  cancelarTrocaAgente,
  codigoErroTroca,
  confirmarTroca,
  falharTroca,
  iniciarConexaoTroca,
  recuperarTrocaAnterior,
  registrarIdentidadeTroca,
  trocaAberta,
} from './swaps'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function erro(status: number, error: string) {
  return Response.json({ error, request_id: crypto.randomUUID() }, { status, headers: { 'Cache-Control': 'no-store' } })
}

function statusDe(codigo: string | null): number {
  if (!codigo) return 503
  if (codigo === 'troca_inexistente') return 404
  if (codigo === 'credencial_inativa' || codigo === 'estacao_nao_autorizada' || codigo === 'empresa_inativa') return 403
  if (codigo === 'mac_invalido' || codigo === 'motivo_invalido') return 400
  return 409
}

async function corpo(request: Request): Promise<Record<string, unknown> | Response> {
  let raw = ''
  try {
    raw = await request.text()
  } catch {
    return erro(400, 'invalid_body')
  }
  if (raw.length > 4096) return erro(400, 'invalid_body')
  try {
    const body = raw ? JSON.parse(raw) : {}
    if (!body || typeof body !== 'object' || Array.isArray(body)) return erro(400, 'invalid_body')
    return body as Record<string, unknown>
  } catch {
    return erro(400, 'invalid_body')
  }
}

function uuid(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null
}

export async function lerTrocaDaEstacao(request: Request) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return erro(auth.status, auth.error)
  const db = createAdminClient()
  const { data, error } = await db
    .from('zpa_trocas')
    .select('id, sessao_id, estacao_id, estado, agente_iniciou, tentativa_id, motivo, hi_ok, hs_ok, mac_informado, numero_serie_informado, impressora_anterior_id, impressora_nova_id, solicitada_em, iniciada_em')
    .eq('empresa_id', auth.empresaId)
    .eq('estacao_id', auth.estacaoId)
    .in('estado', ['solicitada', 'em_conexao', 'falha'])
    .limit(1)
  if (error) return erro(503, 'unavailable')
  const troca = data?.[0] ?? null
  return Response.json({
    troca,
    trabalhos_bloqueados: trocaAberta(troca?.estado),
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function postTrocaAgente(
  request: Request,
  acao: 'start' | 'identity' | 'confirm' | 'fail' | 'recover' | 'cancel',
) {
  const auth = await authenticatePrintAgent(request)
  if (!auth.ok) return erro(auth.status, auth.error)
  const body = await corpo(request)
  if (body instanceof Response) return body
  const trocaId = uuid(body.troca_id)
  if (!trocaId) return erro(400, 'invalid_body')
  const tentativaId = uuid(body.tentativa_id)
  const agente = { empresaId: auth.empresaId, estacaoId: auth.estacaoId, credencialId: auth.credencialId }
  const db = createAdminClient()
  try {
    if (acao === 'start') {
      const troca = await iniciarConexaoTroca(db, agente, trocaId, tentativaId)
      return Response.json({ troca })
    }
    if (!tentativaId && acao !== 'cancel') return erro(400, 'invalid_body')
    if (acao === 'identity') {
      if (typeof body.mac !== 'string' || typeof body.hi_ok !== 'boolean' || typeof body.hs_ok !== 'boolean') {
        return erro(400, 'invalid_body')
      }
      const numeroSerie = body.numero_serie == null ? null : typeof body.numero_serie === 'string' ? body.numero_serie : null
      if (body.numero_serie != null && numeroSerie == null) return erro(400, 'invalid_body')
      const troca = await registrarIdentidadeTroca(db, agente, {
        trocaId,
        tentativaId: tentativaId as string,
        mac: body.mac,
        numeroSerie,
        hiOk: body.hi_ok,
        hsOk: body.hs_ok,
      })
      return Response.json({ troca })
    }
    if (acao === 'confirm') {
      const troca = await confirmarTroca(db, agente, trocaId, tentativaId as string)
      return Response.json({ troca, trabalhos_transferidos: false })
    }
    if (acao === 'fail') {
      if (typeof body.motivo !== 'string') return erro(400, 'invalid_body')
      const troca = await falharTroca(db, agente, trocaId, tentativaId as string, body.motivo)
      return Response.json({ troca })
    }
    if (acao === 'recover') {
      if (typeof body.mac !== 'string' || body.hi_ok !== true || body.hs_ok !== true) {
        if (typeof body.mac !== 'string' || typeof body.hi_ok !== 'boolean' || typeof body.hs_ok !== 'boolean') {
          return erro(400, 'invalid_body')
        }
      }
      const troca = await recuperarTrocaAnterior(db, agente, {
        trocaId,
        tentativaId: tentativaId as string,
        mac: String(body.mac),
        hiOk: body.hi_ok === true,
        hsOk: body.hs_ok === true,
      })
      return Response.json({ troca })
    }
    const troca = await cancelarTrocaAgente(db, agente, trocaId)
    return Response.json({ troca })
  } catch (error) {
    const codigo = codigoErroTroca(error as { message?: string })
    return erro(statusDe(codigo), codigo ?? 'unavailable')
  }
}
