'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { podeAdministrarEstacoes } from '@/lib/print-agent/admin-auth'
import { createAdminClient } from '@/utils/supabase/admin'

const LIST_PATH = '/cockpit/configuracoes/impressao/impressoras'

function erroRpc(message: string) {
  if (message.includes('nome_obrigatorio')) return 'Informe o nome da impressora.'
  if (message.includes('classe_invalida')) return 'Classe inválida.'
  if (message.includes('conexao_invalida')) return 'Tipo de conexão inválido.'
  if (message.includes('situacao_obrigatoria')) return 'Informe a situação cadastral.'
  if (message.includes('empresa_inativa')) return 'Empresa inativa.'
  if (message.includes('local_estoque_outra_empresa')) return 'O local de estoque não pertence a esta empresa.'
  if (message.includes('mac_obrigatorio')) return 'Informe o MAC Bluetooth.'
  if (message.includes('mac_invalido')) return 'MAC Bluetooth inválido. Use o formato AA:BB:CC:DD:EE:FF.'
  if (message.includes('mac_duplicado')) return 'Já existe impressora com este MAC Bluetooth nesta empresa.'
  if (message.includes('mac_apenas_bluetooth')) return 'MAC Bluetooth só vale para conexão Bluetooth.'
  if (message.includes('serie_duplicada')) return 'Já existe impressora com este número de série nesta empresa.'
  if (message.includes('impressora_inexistente')) return 'Impressora não encontrada nesta empresa.'
  if (message.includes('usuario_invalido')) return 'Usuário inválido para esta empresa.'
  return 'Não foi possível gravar a impressora.'
}

async function contextoAdmin() {
  const me = await getMyProfile()
  if (!podeAdministrarEstacoes(me) || !me?.empresa_id || !me.id) {
    return { error: 'Sem permissão para administrar impressoras.' as const }
  }
  const admin = createAdminClient()
  const { data: empresa, error } = await admin
    .from('empresas')
    .select('ativo')
    .eq('id', me.empresa_id)
    .maybeSingle()
  if (error || empresa?.ativo !== true) {
    return { error: 'Empresa inativa.' as const }
  }
  return { admin, empresaId: me.empresa_id, usuarioId: me.id }
}

function lerCadastro(formData: FormData) {
  const nome = ((formData.get('nome') as string) || '').trim()
  const modelo = ((formData.get('modelo') as string) || '').trim()
  const classe = (formData.get('classe') as string) || ''
  const conexao = (formData.get('conexao') as string) || ''
  const mac = ((formData.get('mac_bluetooth') as string) || '').trim()
  const serie = ((formData.get('numero_serie') as string) || '').trim()
  const local = ((formData.get('local_estoque_id') as string) || '').trim()
  const ativo = formData.get('ativo') === 'true'
  return { nome, modelo, classe, conexao, mac, serie, localEstoqueId: local || null, ativo }
}

function validar(campos: ReturnType<typeof lerCadastro>) {
  if (!campos.nome) return 'Informe o nome da impressora.'
  if (campos.classe !== 'portatil' && campos.classe !== 'mesa') return 'Informe a classe.'
  if (campos.conexao !== 'bluetooth' && campos.conexao !== 'usb' && campos.conexao !== 'rede') {
    return 'Informe o tipo de conexão.'
  }
  if (campos.conexao === 'bluetooth' && !campos.mac) return 'Informe o MAC Bluetooth.'
  if (campos.conexao !== 'bluetooth' && campos.mac) return 'MAC Bluetooth só vale para conexão Bluetooth.'
  return null
}

export async function createImpressora(formData: FormData) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const campos = lerCadastro(formData)
  const invalido = validar(campos)
  if (invalido) return { error: invalido }

  const { error } = await ctx.admin.rpc('zpa_cadastrar_impressora', {
    p_empresa_id: ctx.empresaId,
    p_nome: campos.nome,
    p_modelo: campos.modelo || null,
    p_classe: campos.classe,
    p_conexao: campos.conexao,
    p_mac_bluetooth: campos.conexao === 'bluetooth' ? campos.mac : null,
    p_numero_serie: campos.serie || null,
    p_local_estoque_id: campos.localEstoqueId,
    p_ativo: campos.ativo,
    p_criada_por: ctx.usuarioId,
  })
  if (error) return { error: erroRpc(error.message) }

  revalidatePath(LIST_PATH)
  redirect(LIST_PATH)
}

export async function updateImpressora(id: string, formData: FormData) {
  const ctx = await contextoAdmin()
  if ('error' in ctx) return { error: ctx.error }
  const campos = lerCadastro(formData)
  const invalido = validar(campos)
  if (invalido) return { error: invalido }

  const { error } = await ctx.admin.rpc('zpa_atualizar_cadastro_impressora', {
    p_empresa_id: ctx.empresaId,
    p_impressora_id: id,
    p_nome: campos.nome,
    p_modelo: campos.modelo || null,
    p_classe: campos.classe,
    p_conexao: campos.conexao,
    p_mac_bluetooth: campos.conexao === 'bluetooth' ? campos.mac : null,
    p_numero_serie: campos.serie || null,
    p_local_estoque_id: campos.localEstoqueId,
    p_ativo: campos.ativo,
    p_atualizada_por: ctx.usuarioId,
  })
  if (error) return { error: erroRpc(error.message) }

  revalidatePath(LIST_PATH)
  revalidatePath(`${LIST_PATH}/${id}/editar`)
  redirect(LIST_PATH)
}
