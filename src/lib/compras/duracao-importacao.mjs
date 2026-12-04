/** Minutos, segundos e centésimos. A medição vem de uma diferença de relógio, não de soma de ticks. */
export function formatarDuracaoImportacao(ms) {
  const seguro = Number.isFinite(ms) && ms > 0 ? ms : 0
  const totalCs = Math.round(seguro / 10)
  const cs = totalCs % 100
  const totalS = Math.floor(totalCs / 100)
  const s = totalS % 60
  const m = Math.floor(totalS / 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(cs).padStart(2, '0')}`
}
