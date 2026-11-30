import { modulosCode128 } from '@/lib/compras/codigo-barras-128.mjs'

export default function CodigoBarras128({ valor }: { valor: string }) {
  const modulos = modulosCode128(valor)
  if (!modulos.length) return null
  const quiet = 10
  let x = quiet
  const barras = modulos.map((largura, indice) => {
    const barra = indice % 2 === 0
    const inicio = x
    x += largura
    if (!barra) return null
    return <rect key={`${indice}-${inicio}`} x={inicio} y={0} width={largura} height={70} fill="#000" />
  })
  const largura = x + quiet
  return (
    <svg
      role="img"
      aria-label={`Código de barras ${valor}`}
      viewBox={`0 0 ${largura} 70`}
      className="h-16 w-full"
    >
      {barras}
    </svg>
  )
}
