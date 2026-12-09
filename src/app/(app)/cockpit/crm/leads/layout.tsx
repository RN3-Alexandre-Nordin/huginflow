import { requireEmpresaAddons } from '@/lib/addons/require-addon'

/** Pessoas (mestre compartilhado): gate do módulo Cadastros. Rota /leads mantida. */
export default async function LeadsLayout({ children }: { children: React.ReactNode }) {
  await requireEmpresaAddons({ any: ['cadastros'] })
  return children
}
