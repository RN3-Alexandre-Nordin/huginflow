/**
 * Indicador do ambiente validado (NEXT_PUBLIC_HUGINFLOW_ENV).
 * Em production o componente não renderiza.
 */
export default function DevEnvironmentMark() {
  if (process.env.NEXT_PUBLIC_HUGINFLOW_ENV !== 'development') return null
  return (
    <span
      data-testid="huginflow-dev-mark"
      className="pointer-events-none fixed left-1/2 top-2 z-[70] -translate-x-1/2 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold tracking-[0.18em] text-amber-200/90"
    >
      DEV
    </span>
  )
}
