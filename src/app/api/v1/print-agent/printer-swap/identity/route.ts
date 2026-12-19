import { postTrocaAgente } from '@/lib/print-agent/swap-http'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  return postTrocaAgente(request, 'identity')
}
