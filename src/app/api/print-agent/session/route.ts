import { NextResponse } from 'next/server'
import { getMyProfile } from '@/lib/auth/getMyProfile'
import { codigoErroSessao, renovarSessao, sessaoAtual, type PerfilSessao } from '@/lib/print-agent/sessions'
import { ESTADOS_TROCA_ABERTA, trocaAberta } from '@/lib/print-agent/swaps'
import { createAdminClient } from '@/utils/supabase/admin'
import {
  impressoraOperacional,
  politicaSessaoEmpresa,
  podeOperarImpressao,
  type PerfilImpressao,
} from '@/app/(app)/cockpit/print-session-actions'

export const dynamic = 'force-dynamic'

const HEADERS = { 'Cache-Control': 'private, no-store' }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: HEADERS })
}

function grupoAdministrador(perfil: PerfilImpressao): boolean {
  const grupo = perfil.grupos_acesso
  const linha = Array.isArray(grupo) ? grupo[0] : grupo
  return linha?.is_admin === true && (!linha.empresa_id || linha.empresa_id === perfil.empresa_id)
}

export async function GET() {
  const perfil = (await getMyProfile()) as PerfilImpressao | null
  if (!perfil?.id) return json({ erro: 'nao_autenticado' }, 401)
  if (!podeOperarImpressao(perfil, 'view')) return json({ erro: 'sem_permissao' }, 403)

  const db = createAdminClient()
  try {
    let sessao = null
    let erroSessao: string | null = null
    try {
      sessao = await sessaoAtual(db, perfil as PerfilSessao)
    } catch (error) {
      erroSessao = codigoErroSessao(error as { message?: string }) ?? 'sessao_indisponivel'
    }
    const empresaId = perfil.empresa_id as string
    const adminGrupo = grupoAdministrador(perfil)
    const [estacoes, credenciais, impressoras, reservas, autorizacoes, trocasAbertasEmpresa, listaAdmin, ultimaTroca, ultima, config] = await Promise.all([
      db
        .from('zpa_estacoes')
        .select('id, codigo, nome')
        .eq('empresa_id', empresaId)
        .eq('ativo', true)
        .is('revogada_em', null)
        .order('codigo', { ascending: true })
        .limit(100),
      db.from('zpa_credenciais').select('estacao_id').eq('empresa_id', empresaId).eq('ativa', true).limit(200),
      db
        .from('zpa_impressoras')
        .select('id, codigo, nome, modelo, classe, bloqueio_envio_em, bloqueio_liberado_em')
        .eq('empresa_id', empresaId)
        .eq('ativo', true)
        .order('codigo', { ascending: true })
        .limit(100),
      db
        .from('zpa_sessoes')
        .select('impressora_id, operador_usuario_id, impressora_classe')
        .eq('empresa_id', empresaId)
        .eq('status', 'ativa')
        .limit(200),
      db
        .from('zpa_estacao_impressoras')
        .select('estacao_id, impressora_id')
        .eq('empresa_id', empresaId)
        .eq('ativa', true)
        .limit(500),
      db
        .from('zpa_trocas')
        .select('id, estado, motivo, estacao_id, operador_usuario_id, impressora_anterior_id, impressora_nova_id, solicitada_em, iniciada_em, agente_iniciou, sessao_id')
        .eq('empresa_id', empresaId)
        .in('estado', [...ESTADOS_TROCA_ABERTA])
        .limit(50),
      adminGrupo
        ? db.rpc('zpa_listar_trocas_abertas', { p_empresa_id: empresaId })
        : Promise.resolve({ data: [], error: null }),
      db
        .from('zpa_trocas')
        .select('id, estado, motivo, impressora_nova_id, agente_iniciou, sessao_id')
        .eq('empresa_id', empresaId)
        .eq('operador_usuario_id', perfil.id)
        .order('created_at', { ascending: false })
        .limit(1),
      db
        .from('zpa_sessoes')
        .select('id, status, estacao_id, impressora_id, impressora_classe, reserva_ate, identidade_fisica_ok')
        .eq('empresa_id', empresaId)
        .eq('operador_usuario_id', perfil.id)
        .order('iniciada_em', { ascending: false })
        .limit(1),
      db
        .from('com_config')
        .select('inatividade_operador_minutos')
        .eq('empresa_id', empresaId)
        .maybeSingle(),
    ])
    const falhaCatalogo = [estacoes, credenciais, impressoras, reservas, autorizacoes, trocasAbertasEmpresa, listaAdmin, ultimaTroca, ultima, config].find((item) => item.error)
    if (falhaCatalogo?.error) {
      return json({ erro: 'catalogo_indisponivel', detalhe: falhaCatalogo.error.message }, 503)
    }

    const comCredencial = new Set((credenciais.data ?? []).map((row) => row.estacao_id as string))
    const reservadas = new Map(
      (reservas.data ?? []).map((row) => [row.impressora_id as string, row.operador_usuario_id as string]),
    )
    const trocaAbertaLinha = (trocasAbertasEmpresa.data ?? []).find((row) => row.sessao_id === sessao?.id) ?? null
    const reservadasPorTroca = new Set(
      (trocasAbertasEmpresa.data ?? []).map((row) => row.impressora_nova_id as string),
    )
    const autorizadas = new Map<string, string[]>()
    for (const row of autorizacoes.data ?? []) {
      const lista = autorizadas.get(row.impressora_id as string) ?? []
      lista.push(row.estacao_id as string)
      autorizadas.set(row.impressora_id as string, lista)
    }
    const ultimaLinha = ultima.data?.[0] ?? null
    const ultimaTrocaLinha = ultimaTroca.data?.[0] ?? null

    return json({
      politica: politicaSessaoEmpresa(config.data?.inatividade_operador_minutos as number | null | undefined),
      permissoes: {
        view: true,
        create: podeOperarImpressao(perfil, 'create'),
        edit: podeOperarImpressao(perfil, 'edit'),
        delete: podeOperarImpressao(perfil, 'delete'),
        admin: adminGrupo,
      },
      sessao,
      erroSessao,
      impressoraAtualId: sessao?.impressora_id ?? null,
      trocaAberta: trocaAbertaLinha,
      ultimaTroca: ultimaTrocaLinha
        ? { estado: ultimaTrocaLinha.estado, motivo: ultimaTrocaLinha.motivo }
        : null,
      trabalhosBloqueados: trocaAberta(trocaAbertaLinha?.estado),
      trocasAbertas: adminGrupo ? listaAdmin.data ?? [] : [],
      ultimaSituacao: ultimaLinha?.status ?? null,
      estacoes: (estacoes.data ?? [])
        .filter((row) => comCredencial.has(row.id as string))
        .map((row) => ({ id: row.id, codigo: row.codigo, nome: row.nome })),
      impressoras: (impressoras.data ?? []).map((row) => {
        const bloqueada = Boolean(
          row.bloqueio_envio_em &&
            (!row.bloqueio_liberado_em || row.bloqueio_liberado_em < row.bloqueio_envio_em),
        )
        const reservadaPorOutro =
          (reservadas.has(row.id as string) && reservadas.get(row.id as string) !== perfil.id) ||
          (reservadasPorTroca.has(row.id as string) && row.id !== sessao?.impressora_id)
        const classe = row.classe as 'portatil' | 'mesa'
        const estacoesAutorizadas = autorizadas.get(row.id as string) ?? []
        return {
          id: row.id,
          codigo: row.codigo,
          nome: row.nome,
          modelo: row.modelo,
          classe,
          bloqueada,
          reservadaPorOutro,
          estacoesAutorizadas,
          selecionavel: impressoraOperacional({ ativo: true, bloqueada, classe, reservadaPorOutro }) && estacoesAutorizadas.length > 0,
        }
      }),
      identidadeFisicaVerificada: false,
      impressaoDisponivel: false,
    })
  } catch {
    return json({ erro: 'indisponivel' }, 503)
  }
}

export async function POST() {
  const perfil = (await getMyProfile()) as PerfilImpressao | null
  if (!perfil?.id) return json({ erro: 'nao_autenticado' }, 401)
  if (!podeOperarImpressao(perfil, 'edit')) return json({ erro: 'sem_permissao' }, 403)
  const db = createAdminClient()
  try {
    const atual = await sessaoAtual(db, perfil as PerfilSessao)
    if (!atual) return json({ erro: 'sessao_expirada', sessao: null }, 409)
    const sessao = await renovarSessao(db, perfil as PerfilSessao, atual.id)
    return json({ sessao, identidadeFisicaVerificada: false, impressaoDisponivel: false })
  } catch (error) {
    const codigo = codigoErroSessao(error as { message?: string })
    if (codigo === 'sessao_expirada' || codigo === 'sessao_nao_renovavel' || codigo === 'operador_inativo') {
      return json({ erro: codigo, sessao: null }, 409)
    }
    return json({ erro: 'indisponivel' }, 503)
  }
}
