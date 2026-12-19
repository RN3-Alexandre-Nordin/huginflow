export async function POST() {
  return Response.json({ error: 'rota_invalida' }, { status: 404 })
}
