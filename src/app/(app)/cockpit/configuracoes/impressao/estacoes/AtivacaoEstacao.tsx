'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Copy, Loader2 } from 'lucide-react'

type ResultadoCodigo = { error?: string; codigo?: string; expiraEm?: string }
type ResultadoRevogacao = { error?: string; ok?: boolean }

type Props = {
  ativo: boolean
  estacaoRevogada: boolean
  credencialAtiva: boolean
  credencialRevogada: boolean
  codigoExpiraEm: string | null
  rotulo: string
  onEmitir: () => Promise<ResultadoCodigo>
  onRevogar: () => Promise<ResultadoRevogacao>
  onReativar: () => Promise<ResultadoCodigo>
}

type Confirmacao = 'revogar' | 'reativar' | 'reemitir' | null

function formatarExpiracao(valor: string) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(valor))
}

export default function AtivacaoEstacao({
  ativo,
  estacaoRevogada,
  credencialAtiva,
  credencialRevogada,
  codigoExpiraEm,
  rotulo,
  onEmitir,
  onRevogar,
  onReativar,
}: Props) {
  const router = useRouter()
  const [codigo, setCodigo] = useState<string | null>(null)
  const [expiraEm, setExpiraEm] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [confirmacao, setConfirmacao] = useState<Confirmacao>(null)
  const estacaoBloqueada = !ativo && !estacaoRevogada
  const podeEmitirComum = ativo && !estacaoRevogada && !credencialAtiva

  function descartarCodigo() {
    setCodigo(null)
    setExpiraEm(null)
    setAviso(null)
  }

  async function executar(acao: () => Promise<ResultadoCodigo | ResultadoRevogacao>, guardaCodigo: boolean) {
    if (ocupado) return
    setOcupado(true)
    setErro(null)
    setConfirmacao(null)
    try {
      const resultado = await acao()
      if (resultado.error) {
        setErro(resultado.error)
        return
      }
      if (guardaCodigo && 'codigo' in resultado && resultado.codigo && resultado.expiraEm) {
        setCodigo(resultado.codigo)
        setExpiraEm(resultado.expiraEm)
      }
      router.refresh()
    } catch {
      setErro('Não foi possível concluir a operação.')
    } finally {
      setOcupado(false)
    }
  }

  async function copiar() {
    if (!codigo) return
    try {
      await navigator.clipboard.writeText(codigo)
      setAviso('Código copiado. Ele continua visível só até você fechar este aviso.')
    } catch {
      setAviso('Não foi possível copiar automaticamente. Selecione o código na tela.')
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-[#ffffff10] bg-[#0A0A0A] p-4">
      <div>
        <p className="text-xs font-semibold text-gray-400">Situação da ativação</p>
        <p className="mt-1 text-sm font-semibold text-white">{rotulo}</p>
        {codigoExpiraEm && !codigo && (
          <p className="mt-1 text-xs text-gray-500">
            Há um código aguardando uso até {formatarExpiracao(codigoExpiraEm)}. O valor não pode ser recuperado.
          </p>
        )}
        {credencialRevogada && !credencialAtiva && (
          <p className="mt-1 text-xs text-gray-500">A credencial anterior não autoriza novas comunicações.</p>
        )}
      </div>

      {erro && <p className="text-sm text-red-300">{erro}</p>}
      {aviso && <p className="text-xs text-gray-400">{aviso}</p>}

      {codigo && expiraEm && (
        <div className="space-y-3 rounded-xl border border-[#2BAADF]/25 bg-[#2BAADF]/10 p-4">
          <p className="text-xs text-[#2BAADF]">
            Válido por 15 minutos, até {formatarExpiracao(expiraEm)}. Este código aparece só agora.
          </p>
          <p className="font-mono text-lg font-bold tracking-wide text-white">{codigo}</p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={copiar}
              className="inline-flex items-center gap-2 rounded-xl border border-[#2BAADF]/30 px-3 py-2 text-xs font-semibold text-[#2BAADF]"
            >
              <Copy className="h-3.5 w-3.5" /> Copiar código
            </button>
            <button type="button" onClick={descartarCodigo} className="text-xs text-gray-400 hover:text-white">
              Fechar e descartar
            </button>
          </div>
        </div>
      )}

      {confirmacao === 'revogar' && (
        <ConfirmacaoPainel
          texto="A revogação interrompe a autorização do agente para futuras comunicações. Não interrompe uma operação física que já tenha começado. A estação, o histórico e a identidade cadastral permanecem."
          confirmar="Revogar credencial"
          ocupado={ocupado}
          onCancelar={() => setConfirmacao(null)}
          onConfirmar={() => executar(onRevogar, false)}
        />
      )}
      {confirmacao === 'reativar' && (
        <ConfirmacaoPainel
          texto="A reativação invalida a credencial anterior e emite outro código de uso único, válido por 15 minutos. Se a estação estiver revogada, o cadastro volta a ficar ativo. Isso não interrompe uma operação física já iniciada."
          confirmar="Reativar e emitir código"
          ocupado={ocupado}
          onCancelar={() => setConfirmacao(null)}
          onConfirmar={() => executar(onReativar, true)}
        />
      )}
      {confirmacao === 'reemitir' && (
        <ConfirmacaoPainel
          texto="Emitir outro código revoga, na mesma operação, o código anterior que ainda não foi usado. A credencial ativa, se existir, não é alterada por esta emissão."
          confirmar="Emitir outro código"
          ocupado={ocupado}
          onCancelar={() => setConfirmacao(null)}
          onConfirmar={() => executar(onEmitir, true)}
        />
      )}

      <div className="flex flex-wrap gap-2">
        {podeEmitirComum && (
          <button
            type="button"
            disabled={ocupado}
            onClick={() => (codigoExpiraEm ? setConfirmacao('reemitir') : executar(onEmitir, true))}
            className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
          >
            {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Gerar código de ativação'}
          </button>
        )}
        {credencialAtiva && (
          <button
            type="button"
            disabled={ocupado}
            onClick={() => setConfirmacao('revogar')}
            className="rounded-xl border border-red-500/30 px-4 py-2 text-xs font-semibold text-red-300 disabled:opacity-60"
          >
            Revogar credencial
          </button>
        )}
        {(credencialAtiva || estacaoRevogada) && !estacaoBloqueada && (
          <button
            type="button"
            disabled={ocupado}
            onClick={() => setConfirmacao('reativar')}
            className="rounded-xl border border-[#ffffff14] px-4 py-2 text-xs font-semibold text-gray-200 disabled:opacity-60"
          >
            Reativar agente
          </button>
        )}
      </div>

      {estacaoBloqueada && (
        <p className="text-xs text-gray-500">Estação inativa no cadastro. Ela não recebe código nem reativação do agente.</p>
      )}
      {estacaoRevogada && (
        <p className="text-xs text-gray-500">Estação revogada. A reativação é distinta da credencial e da inativação cadastral.</p>
      )}
      {credencialAtiva && (
        <p className="text-xs text-gray-500">A emissão comum não revoga a credencial ativa. Use a reativação do agente para substituí-la.</p>
      )}
    </div>
  )
}

function ConfirmacaoPainel({
  texto,
  confirmar,
  ocupado,
  onCancelar,
  onConfirmar,
}: {
  texto: string
  confirmar: string
  ocupado: boolean
  onCancelar: () => void
  onConfirmar: () => void
}) {
  return (
    <div className="space-y-3 rounded-xl border border-[#ffffff10] p-3">
      <p className="text-xs leading-relaxed text-gray-300">{texto}</p>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={ocupado}
          onClick={onConfirmar}
          className="rounded-xl bg-white px-3 py-2 text-xs font-semibold text-black disabled:opacity-60"
        >
          {confirmar}
        </button>
        <button type="button" onClick={onCancelar} className="text-xs text-gray-400 hover:text-white">
          Cancelar
        </button>
      </div>
    </div>
  )
}
