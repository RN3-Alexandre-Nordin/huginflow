'use client'

import { useRef, useState } from 'react'
import { ImageIcon, Loader2, Trash2 } from 'lucide-react'

const ACCEPT = 'image/jpeg,image/png,.jpg,.jpeg,.png'

type SaveResult = {
  error?: string
  success?: string
  logoUrl?: string | null
  warning?: string | null
  persisted?: boolean
}

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer)
    let binary = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return btoa(binary)
  })
}

export default function EmpresaLogoField({
  initialUrl,
  onFileChange,
  saveAction,
  disabled = false,
}: {
  initialUrl?: string | null
  onFileChange?: (file: File | null) => void
  saveAction?: (formData: FormData) => Promise<SaveResult>
  disabled?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [storedUrl, setStoredUrl] = useState<string | null>(initialUrl ?? null)
  const [remove, setRemove] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const independent = Boolean(saveAction)
  const replacePreview = (next: string | null) => {
    setPreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current)
      return next
    })
  }

  const currentUrl = previewUrl ?? (remove ? null : storedUrl)
  const hasLogo = Boolean(currentUrl)
  const pending = Boolean(file) || remove
  const locked = disabled || saving

  const onPick = (picked: File | null) => {
    setLocalError(null)
    setNotice(null)
    if (!picked) return false
    const name = picked.name.toLowerCase()
    const allowed = picked.type === 'image/jpeg' || picked.type === 'image/png' || /\.(jpe?g|png)$/.test(name)
    if (!allowed) {
      setLocalError('Formato não permitido. Use JPG, JPEG ou PNG.')
      onFileChange?.(null)
      return false
    }
    if (picked.size > 2 * 1024 * 1024) {
      setLocalError('O logotipo deve ter no máximo 2 MB.')
      onFileChange?.(null)
      return false
    }
    setRemove(false)
    setConfirmRemove(false)
    setFile(picked)
    onFileChange?.(picked)
    replacePreview(URL.createObjectURL(picked))
    return true
  }

  const saveLogo = async () => {
    if (!saveAction || !pending || locked) return
    setSaving(true)
    setLocalError(null)
    setNotice(null)
    try {
      const formData = new FormData()
      if (file) formData.set('logo_base64', await fileToBase64(file))
      formData.set('logo_remove', remove ? '1' : '0')
      const result = await saveAction(formData)
      if (result?.error || result?.persisted !== true || !result.success) {
        setLocalError(result?.error || 'O logotipo não foi confirmado no servidor.')
        return
      }
      if (result.logoUrl || remove) {
        setStoredUrl(result.logoUrl ?? null)
        replacePreview(null)
      }
      setFile(null)
      onFileChange?.(null)
      setRemove(false)
      if (inputRef.current) inputRef.current.value = ''
      setNotice(result.warning ? `${result.success} ${result.warning}` : result.success)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : ''
      setLocalError(
        message.includes('Server Action') || message.includes('older or newer')
          ? 'A página está desatualizada. Recarregue-a e tente salvar o logotipo novamente.'
          : message || 'Não foi possível salvar o logotipo. Verifique a conexão e tente novamente.',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="rounded-2xl border border-[#ffffff0a] bg-[#0A0A0A]/40 p-5 space-y-4">
      <div>
        <h4 className="text-sm font-semibold text-white">Logotipo da empresa</h4>
        <p className="mt-1 text-xs text-gray-500">
          O logotipo será utilizado nos documentos e relatórios emitidos pelo HuginFlow.
        </p>
        <p className="mt-1 text-xs text-gray-500">JPG, JPEG ou PNG — máximo 2 MB.</p>
      </div>

      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-[#ffffff14] bg-[#0A0A0A]">
        {currentUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={currentUrl}
            alt="Logotipo da empresa"
            className="max-h-36 max-w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-gray-500">
            <ImageIcon className="h-8 w-8" />
            <span className="text-xs">Nenhum logotipo cadastrado</span>
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        name="logo"
        accept={ACCEPT}
        disabled={locked}
        className="sr-only"
        onChange={(e) => {
          const accepted = onPick(e.target.files?.[0] ?? null)
          if (!accepted) e.target.value = ''
        }}
      />
      <input type="hidden" name="logo_remove" value={remove ? '1' : '0'} />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={locked}
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-[#2BAADF] to-[#1A8FBF] px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          {hasLogo || file ? 'Substituir logotipo' : 'Selecionar imagem'}
        </button>
        {(hasLogo || file) && !confirmRemove && (
          <button
            type="button"
            disabled={locked}
            onClick={() => setConfirmRemove(true)}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-red-500/30 px-4 text-sm font-medium text-red-400 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Remover logotipo
          </button>
        )}
        {confirmRemove && (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-1.5">
            <span className="text-xs font-semibold text-red-400">Remover o logotipo?</span>
            <button
              type="button"
              className="rounded-lg bg-red-500 px-2.5 py-1 text-[10px] font-bold uppercase text-white"
              onClick={() => {
                setFile(null)
                onFileChange?.(null)
                replacePreview(null)
                setRemove(true)
                setConfirmRemove(false)
                setNotice(null)
                if (inputRef.current) inputRef.current.value = ''
              }}
            >
              Confirmar
            </button>
            <button
              type="button"
              className="text-[10px] font-bold uppercase text-gray-400"
              onClick={() => setConfirmRemove(false)}
            >
              Cancelar
            </button>
          </div>
        )}
        {independent && (
          <button
            type="button"
            disabled={locked || !pending}
            onClick={saveLogo}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#2BAADF]/40 px-4 text-sm font-semibold text-[#2BAADF] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {saving ? 'Salvando logotipo...' : 'Salvar logotipo'}
          </button>
        )}
      </div>

      {file && !independent && (
        <p className="text-xs text-[#80B828]">Pré-visualização pronta. O envio ocorre ao salvar o cadastro.</p>
      )}
      {file && independent && (
        <p className="text-xs text-[#80B828]">Pré-visualização pronta. Clique em Salvar logotipo para gravar.</p>
      )}
      {remove && (
        <p className="text-xs text-amber-400">
          {independent ? 'Remoção confirmada. Clique em Salvar logotipo para concluir.' : 'O logotipo será removido ao salvar.'}
        </p>
      )}
      {notice && (
        <p className="text-xs font-medium text-[#80B828]" role="status">
          {notice}
        </p>
      )}
      {localError && (
        <p className="text-xs text-red-400" role="alert">
          {localError}
        </p>
      )}
    </div>
  )
}
