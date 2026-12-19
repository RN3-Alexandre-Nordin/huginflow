import { getMyProfile } from '@/app/(app)/cockpit/actions'
import { createAdminClient } from '@/utils/supabase/admin'

export async function GET(_request: Request, context: { params: Promise<{ trabalhoId: string }> }) {
  const me = await getMyProfile()
  if (!me?.empresa_id || !me.id) return Response.json({ error: 'unauthorized' }, { status: 401 })
  const { trabalhoId } = await context.params
  if (!/^[0-9a-f-]{36}$/i.test(trabalhoId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const admin = createAdminClient()
  const { data, error } = await admin.rpc('zpa_consultar_trabalho_impressao', {
    p_empresa_id: me.empresa_id,
    p_operador_usuario_id: me.id,
    p_trabalho_id: trabalhoId,
  })
  if (error || !data) return Response.json({ error: 'not_found' }, { status: 404 })
  return Response.json({
    trabalhoId: data.trabalho_id,
    status: data.status,
    tentativa: data.tentativa_atual,
    motivo: data.motivo_falha ?? null,
  })
}
