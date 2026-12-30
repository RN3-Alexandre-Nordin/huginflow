'use client'

import { useState, useTransition } from 'react'
import { MODELOS_PLANILHA_PEDIDO } from '@/lib/compras/planilha-pedido-modelos'
import { salvarConfigCompras } from '../actions'

type Grupo = { id: string; nome: string }

const SECTIONS = [
  {
    id: 'alcada',
    label: 'Alçada',
    hint: 'Dois valores e o grupo de cada nível',
  },
  {
    id: 'recebimento',
    label: 'Recebimento',
    hint: 'Caixa nossa ou recebimento de importados',
  },
  {
    id: 'discrepancia',
    label: 'Discrepância',
    hint: 'Percentual do valor que libera a nota ou suspende',
  },
  {
    id: 'planilha',
    label: 'Planilha',
    hint: 'Layout usado na importação de pedidos',
  },
  {
    id: 'operacao',
    label: 'Operação de impressão',
    hint: 'Tempo sem atividade do operador',
  },
  {
    id: 'reposicao',
    label: 'Planejamento de reposição',
    hint: 'Classes ABC que entram no planejamento',
  },
] as const

const CLASSES_ABC_REPOSICAO = ['A', 'B', 'C'] as const

const inputClass =
  'mt-1 w-full rounded-xl border border-[#ffffff14] bg-[#0A0A0A] px-3 py-2 text-white outline-none focus:border-[#2BAADF]/50'

export default function ComprasConfigForm({
  grupos,
  locais,
  fornecedores,
  config,
  somenteLeitura = false,
}: {
  grupos: Grupo[]
  locais: { id: string; codigo: string; nome: string }[]
  fornecedores: { id: string; nome: string }[]
  config: {
    aprovacao_ativa: boolean
    nivel1_grupo_id: string | null
    nivel1_teto: number | null
    nivel2_grupo_id: string | null
    nivel2_a_partir: number | null
    recebimento_por_caixa: boolean
    caixa_proximo: number
    recebimento_importados: boolean
    fornecedor_importacao_id?: string | null
    importados_limpeza: string
    importados_agenda: string | null
    impressora_etiqueta: string
    local_entrada_id: string | null
    discrepancia_valor_pct: number | null
    discrepancia_grupo_id: string | null
    planilha_pedido_modelo?: string | null
    inatividade_operador_minutos?: number | null
    classes_abc_reposicao?: string[] | null
  } | null
  somenteLeitura?: boolean
}) {
  const [aba, setAba] = useState<(typeof SECTIONS)[number]['id']>('alcada')
  const [porCaixa, setPorCaixa] = useState(config?.recebimento_por_caixa ?? false)
  const [importados, setImportados] = useState(config?.recebimento_importados ?? false)
  const [limpeza, setLimpeza] = useState(config?.importados_limpeza || 'baixa_manual')
  const [modeloPlanilha, setModeloPlanilha] = useState(
    config?.planilha_pedido_modelo || 'hugin_padrao',
  )
  const classesAbcSelecionadas = new Set(
    (config?.classes_abc_reposicao || []).filter((classe) =>
      CLASSES_ABC_REPOSICAO.includes(classe as (typeof CLASSES_ABC_REPOSICAO)[number]),
    ),
  )
  const [erro, setErro] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const [pending, start] = useTransition()

  function submit(formData: FormData) {
    setErro(null)
    setOk(false)
    start(async () => {
      const res = await salvarConfigCompras(formData)
      if (res.error) {
        setErro(res.error)
        return
      }
      setOk(true)
    })
  }

  return (
    <form action={submit} className="overflow-hidden rounded-2xl border border-[#ffffff0a] bg-[#111111]">
      <div className="border-b border-[#ffffff0a] bg-[#0A0A0A]/80 px-3 pt-3 pb-2">
        <p className="mb-2 px-1 text-[10px] font-black uppercase tracking-widest text-gray-600">
          Seções
        </p>
        <nav className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="tablist">
          {SECTIONS.map((item) => {
            const active = aba === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setAba(item.id)}
                className={`rounded-xl px-2.5 py-2.5 text-left ${
                  active
                    ? 'border border-[#2BAADF]/25 bg-gradient-to-r from-[#2BAADF]/20 to-[#2BAADF]/5 text-[#2BAADF]'
                    : 'border border-transparent text-gray-400 hover:bg-[#ffffff08]'
                }`}
              >
                <span className="block text-sm font-semibold">{item.label}</span>
                <span className="mt-0.5 block text-[10px] text-gray-500">{item.hint}</span>
              </button>
            )
          })}
        </nav>
      </div>
      <fieldset disabled={somenteLeitura} className="min-w-0 border-0 p-0">
      <div className={aba === 'alcada' ? 'min-h-[16rem] space-y-4 p-5' : 'hidden'} role="tabpanel">
        <label className="flex items-center gap-2 text-sm text-gray-300">
          <input
            type="checkbox"
            name="aprovacao_ativa"
            defaultChecked={config?.aprovacao_ativa ?? true}
            className="rounded border-[#ffffff30]"
          />
          Exigir aprovação no pedido antes do PDF ao fornecedor
        </label>
        <p className="text-xs text-gray-500">
          Até o 1º valor, sem aprovação. Entre o 1º e o 2º, uma aprovação. Acima do 2º, duas.
          Exemplo: 500 e 5000.
        </p>
        <label className="block text-sm text-gray-300">
          1ª alçada a partir de (R$)
          <input
            name="nivel1_teto"
            defaultValue={config?.nivel1_teto ?? ''}
            inputMode="decimal"
            placeholder="500"
            className={inputClass}
          />
          <span className="mt-1 block text-[11px] text-gray-500">
            Pedidos até este valor seguem sem aprovação.
          </span>
        </label>
        <label className="block text-sm text-gray-300">
          Grupo da 1ª alçada
          <select
            name="nivel1_grupo_id"
            defaultValue={config?.nivel1_grupo_id || ''}
            className={inputClass}
          >
            <option value="">—</option>
            {grupos.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm text-gray-300">
          2ª alçada a partir de (R$)
          <input
            name="nivel2_a_partir"
            defaultValue={config?.nivel2_a_partir ?? ''}
            inputMode="decimal"
            placeholder="5000"
            className={inputClass}
          />
          <span className="mt-1 block text-[11px] text-gray-500">
            Acima deste valor exigem as duas aprovações.
          </span>
        </label>
        <label className="block text-sm text-gray-300">
          Grupo da 2ª alçada
          <select
            name="nivel2_grupo_id"
            defaultValue={config?.nivel2_grupo_id || ''}
            className={inputClass}
          >
            <option value="">— (só uma alçada)</option>
            {grupos.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={aba === 'recebimento' ? 'min-h-[16rem] space-y-4 p-5' : 'hidden'} role="tabpanel">
        <label className="flex items-center gap-2 text-sm text-gray-300">
          <input
            type="checkbox"
            name="recebimento_por_caixa"
            checked={porCaixa}
            onChange={(e) => setPorCaixa(e.target.checked)}
            className="rounded border-[#ffffff30]"
          />
          Conferir por caixa
        </label>
        <p className="text-xs text-gray-500">
          Rotina à parte. Ligado, o pedido ganha o recebimento por caixa (código CX-######). O
          recebimento manual e a nota em XML continuam disponíveis.
        </p>
        {porCaixa ? (
          <p className="font-mono text-sm text-[#2BAADF]">
            Próximo código: CX-{String(config?.caixa_proximo ?? 1).padStart(6, '0')}
          </p>
        ) : null}
        <label className="flex items-center gap-2 text-sm text-gray-300">
          <input
            type="checkbox"
            name="recebimento_importados"
            checked={importados}
            onChange={(e) => setImportados(e.target.checked)}
            className="rounded border-[#ffffff30]"
          />
          Recebimento de importados
        </label>
        <p className="text-xs text-gray-500">
          A planilha grava o código do fornecedor. A doca lê esse código na caixa. O recebimento
          comum e a caixa CX continuam disponíveis. O fornecedor da importação é o cadastrado abaixo,
          desta empresa.
        </p>
        {importados ? (
          <label className="block text-sm text-gray-300">
            Fornecedor da importação
            <select
              name="fornecedor_importacao_id"
              defaultValue={config?.fornecedor_importacao_id || ''}
              className={inputClass}
              required
            >
              <option value="">Selecione</option>
              {fornecedores.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input
            type="hidden"
            name="fornecedor_importacao_id"
            value={config?.fornecedor_importacao_id || ''}
          />
        )}
        {importados ? (
          <div className="space-y-3">
            <label className="block text-sm text-gray-300">
              Limpeza do local temporário
              <select
                name="importados_limpeza"
                value={limpeza}
                onChange={(e) => setLimpeza(e.target.value)}
                className={inputClass}
              >
                <option value="transferencia">Transferência de estoque</option>
                <option value="baixa_manual">Baixa manual item a item</option>
                <option value="baixa_agendada">Baixa automática agendada</option>
              </select>
            </label>
            {limpeza === 'baixa_agendada' ? (
              <label className="block text-sm text-gray-300">
                Agenda
                <select
                  name="importados_agenda"
                  defaultValue={config?.importados_agenda || 'diaria'}
                  className={inputClass}
                >
                  <option value="diaria">Diária</option>
                  <option value="semanal">Semanal</option>
                  <option value="mensal">Mensal</option>
                </select>
              </label>
            ) : null}
            <p className="text-xs text-gray-500">
              Impressora de etiqueta: {config?.impressora_etiqueta || 'prevista'}. O modelo fica em
              aberto até a homologação.
            </p>
          </div>
        ) : null}
        <label className="block text-sm text-gray-300">
          Local padrão da entrada
          <select
            name="local_entrada_id"
            defaultValue={config?.local_entrada_id || ''}
            className={inputClass}
          >
            <option value="">—</option>
            {locais.map((local) => (
              <option key={local.id} value={local.id}>
                {local.codigo} · {local.nome}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-gray-500">
          A confirmação da nota de material produtivo gera a entrada neste local.
        </p>
      </div>
      <div className={aba === 'discrepancia' ? 'min-h-[16rem] space-y-4 p-5' : 'hidden'} role="tabpanel">
        <p className="text-xs text-gray-500">
          Compara o valor da nota com o valor do pedido, na mesma quantidade. Dentro do percentual,
          a nota confirma e o recebimento entra. Acima dele, a nota fica suspensa e o estoque não
          se move até o grupo aprovar.
        </p>
        <label className="block text-sm text-gray-300">
          Percentual de discrepância (%)
          <input
            name="discrepancia_valor_pct"
            defaultValue={config?.discrepancia_valor_pct ?? ''}
            inputMode="decimal"
            placeholder="5"
            className={inputClass}
          />
          <span className="mt-1 block text-[11px] text-gray-500">
            Em branco, a trava fica desligada. Zero suspende qualquer diferença.
          </span>
        </label>
        <label className="block text-sm text-gray-300">
          Grupo que aprova a nota suspensa
          <select
            name="discrepancia_grupo_id"
            defaultValue={config?.discrepancia_grupo_id || ''}
            className={inputClass}
          >
            <option value="">—</option>
            {grupos.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nome}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={aba === 'planilha' ? 'min-h-[16rem] space-y-4 p-5' : 'hidden'} role="tabpanel">
        <p className="text-xs text-gray-500">
          Cada empresa usa um layout. A importação de pedidos lê esta escolha e não pede o modelo de
          novo. Layouts novos entram nesta lista, sem linha extra no cadastro de addons da empresa.
        </p>
        <label className="block text-sm text-gray-300">
          Modelo da planilha de pedidos
          <select
            name="planilha_pedido_modelo"
            value={modeloPlanilha}
            onChange={(e) => setModeloPlanilha(e.target.value)}
            className={inputClass}
          >
            {MODELOS_PLANILHA_PEDIDO.map((modelo) => (
              <option key={modelo.codigo} value={modelo.codigo}>
                {modelo.label} — {modelo.hint}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] text-gray-500">
            {MODELOS_PLANILHA_PEDIDO.find((m) => m.codigo === modeloPlanilha)?.hint ||
              MODELOS_PLANILHA_PEDIDO[0].hint}
          </span>
        </label>
      </div>
      <div className={aba === 'operacao' ? 'min-h-[16rem] space-y-4 p-5' : 'hidden'} role="tabpanel">
        <p className="text-xs text-gray-500">
          A sessão de impressão será encerrada automaticamente após o período configurado sem
          atividade do operador no HuginFlow.
        </p>
        <label className="block text-sm text-gray-300">
          Tempo máximo de inatividade do operador (minutos)
          <input
            name="inatividade_operador_minutos"
            type="number"
            min={15}
            max={480}
            step={1}
            required
            defaultValue={config?.inatividade_operador_minutos ?? 120}
            className={inputClass}
          />
          <span className="mt-1 block text-[11px] text-gray-500">De 15 a 480 minutos. O padrão é 120.</span>
        </label>
      </div>
      <div className={aba === 'reposicao' ? 'min-h-[16rem] space-y-4 p-5' : 'hidden'} role="tabpanel">
        <input type="hidden" name="classes_abc_reposicao_enviado" value="1" />
        <p className="text-xs text-gray-500">
          Marque as classes que entram no planejamento de reposição. Sem nenhuma classe marcada,
          nenhum SKU fica elegível.
        </p>
        {CLASSES_ABC_REPOSICAO.map((classe) => (
          <label key={classe} className="flex items-center gap-2 text-sm text-gray-300">
            <input
              type="checkbox"
              name="classes_abc_reposicao"
              value={classe}
              defaultChecked={classesAbcSelecionadas.has(classe)}
              className="rounded border-[#ffffff30]"
            />
            Classe {classe}
          </label>
        ))}
      </div>
      </fieldset>
      <div className="px-5 pb-2">
        {erro ? <p className="text-sm text-red-400">{erro}</p> : null}
        {ok ? <p className="text-sm text-emerald-400">Configuração salva.</p> : null}
      </div>
      {somenteLeitura ? null : (
        <div className="flex justify-end border-t border-[#ffffff08] bg-[#0A0A0A]/90 px-6 py-4">
          <button
            type="submit"
            disabled={pending}
            className="rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-6 py-2.5 text-sm font-semibold text-white"
          >
            {pending ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      )}
    </form>
  )
}
