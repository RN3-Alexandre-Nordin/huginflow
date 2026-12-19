import { postJobAction } from '@/lib/print-agent/job-http'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return postJobAction(request, id, 'indeterminate')
}
