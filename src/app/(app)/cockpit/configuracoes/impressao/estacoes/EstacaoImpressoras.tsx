'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { LinhaImpressoraEstacao } from '@/lib/print-agent/autorizacao-estacao'

const CLASSE: Record<string, string> = { portatil: 'Portátil', mesa: 'Mesa' }
const CONEXAO: Record<string, string> = { bluetooth: 'Bluetooth', usb: 'USB', rede: 'Rede' }

type Acao = (impressoraId: string) => Promise<{ error?: string; impressoras?: LinhaImpressoraEstacao[] }>

export default function EstacaoImpressoras({
  iniciais,
  onAutorizar,
  onRevogar,
}: {
  iniciais: LinhaImpressoraEstacao[]
  onAutorizar: Acao
  onRevogar: Acao
}) {
  const [linhas, setLinhas] = useState(iniciais)
  const [pendente, setPendente] = useState<string | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  async function executar(impressoraId: string, acao: Acao, sucesso: string) {
    if (pendente) return
    setPendente(impressoraId)
    setAviso(null)
    try {
      const resultado = await acao(impressoraId)
      if (resultado.error) {
        setAviso({ tipo: 'erro', texto: resultado.error })
      } else if (resultado.impressoras) {
        setLinhas(resultado.impressoras)
        setAviso({ tipo: 'ok', texto: sucesso })
      } else {
        setAviso({ tipo: 'erro', texto: 'A autorização não foi confirmada.' })
      }
    } catch {
      setAviso({ tipo: 'erro', texto: 'Não foi possível atualizar a autorização.' })
    } finally {
      setPendente(null)
    }
  }

  return (
    <div className="space-y-4">
      {aviso && (
        <p
          role="status"
          className={`rounded-xl border px-3 py-2 text-sm ${
            aviso.tipo === 'ok'
              ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/20 bg-red-500/10 text-red-300'
          }`}
        >
          {aviso.texto}
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-[#ffffff10]">
        <table className="min-w-full text-left text-xs text-gray-300">
          <thead className="bg-[#0A0A0A] text-[10px] uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-2 font-semibold">Código</th>
              <th className="px-3 py-2 font-semibold">Nome</th>
              <th className="px-3 py-2 font-semibold">Fabricante</th>
              <th className="px-3 py-2 font-semibold">Modelo</th>
              <th className="px-3 py-2 font-semibold">Classe</th>
              <th className="px-3 py-2 font-semibold">Conexão</th>
              <th className="px-3 py-2 font-semibold">MAC</th>
              <th className="px-3 py-2 font-semibold">Cadastro</th>
              <th className="px-3 py-2 font-semibold">Autorização</th>
              <th className="px-3 py-2 font-semibold">Ação</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-gray-500">
                  Nenhuma impressora cadastrada nesta empresa.
                </td>
              </tr>
            )}
            {linhas.map((item) => {
              const ocupada = pendente === item.id
              const inativa = item.cadastral === 'inativa'
              return (
                <tr key={item.id} className="border-t border-[#ffffff08]">
                  <td className="px-3 py-2 font-mono text-[#2BAADF]">{item.codigo}</td>
                  <td className="px-3 py-2 text-white">{item.nome}</td>
                  <td className="px-3 py-2">{item.fabricante}</td>
                  <td className="px-3 py-2">{item.modelo}</td>
                  <td className="px-3 py-2">{CLASSE[item.classe] ?? item.classe}</td>
                  <td className="px-3 py-2">{CONEXAO[item.conexao] ?? item.conexao}</td>
                  <td className="px-3 py-2 font-mono">{item.macBluetooth || '—'}</td>
                  <td className="px-3 py-2">{inativa ? 'Inativa' : 'Ativa'}</td>
                  <td className="px-3 py-2">
                    <div className={item.autorizacao === 'autorizada' ? 'text-emerald-300' : 'text-gray-400'}>
                      {item.autorizacao === 'autorizada' ? 'Autorizada' : 'Não autorizada'}
                    </div>
                    {inativa && <div className="text-[10px] text-amber-300">Impressora inativa</div>}
                    {item.sessaoAtiva && <div className="text-[10px] text-amber-300">Sessão ativa</div>}
                    {item.reservaVigente && <div className="text-[10px] text-amber-300">Reserva vigente</div>}
                  </td>
                  <td className="px-3 py-2">
                    {item.autorizacao === 'autorizada' ? (
                      <button
                        type="button"
                        disabled={ocupada}
                        onClick={() => executar(item.id, onRevogar, 'Autorização revogada. O histórico foi mantido.')}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-[11px] font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-50"
                      >
                        {ocupada && <Loader2 className="h-3 w-3 animate-spin" />}
                        Revogar
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={ocupada || inativa}
                        onClick={() => executar(item.id, onAutorizar, 'Impressora autorizada nesta estação.')}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#2BAADF]/30 px-2.5 py-1.5 text-[11px] font-semibold text-[#2BAADF] hover:bg-[#2BAADF]/10 disabled:opacity-50"
                      >
                        {ocupada && <Loader2 className="h-3 w-3 animate-spin" />}
                        Autorizar
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-gray-500">
        Revogar mantém o registro e não encerra sessão ativa. A renovação segue as regras já vigentes.
      </p>
    </div>
  )
}
