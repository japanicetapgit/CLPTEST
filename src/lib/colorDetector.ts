export type DetectedColor = 'NENHUMA' | 'BRANCO' | 'VERMELHO' | 'LARANJA' | 'AMARELO' | 'VERDE' | 'AZUL'

export const COLOR_LABELS: Record<DetectedColor, string> = {
  NENHUMA: 'Nenhuma',
  BRANCO: 'Branco',
  VERMELHO: 'Vermelho',
  LARANJA: 'Laranja',
  AMARELO: 'Amarelo',
  VERDE: 'Verde',
  AZUL: 'Azul',
}

export const COLOR_BITS: Record<Exclude<DetectedColor, 'NENHUMA' | 'BRANCO'>, number> = {
  VERMELHO: 0,
  LARANJA: 1,
  AMARELO: 2,
  VERDE: 3,
  AZUL: 4,
}

type Range = { hMin: number; hMax: number; sMin: number; sMax: number; vMin: number; vMax: number }

const RANGES: Record<Exclude<DetectedColor, 'NENHUMA'>, Range[]> = {
  BRANCO: [{ hMin: 0, hMax: 179, sMin: 0, sMax: 65, vMin: 165, vMax: 255 }],
  VERMELHO: [
    { hMin: 0, hMax: 10, sMin: 70, sMax: 255, vMin: 45, vMax: 255 },
    { hMin: 170, hMax: 179, sMin: 70, sMax: 255, vMin: 45, vMax: 255 },
  ],
  LARANJA: [{ hMin: 11, hMax: 22, sMin: 110, sMax: 255, vMin: 70, vMax: 255 }],
  AMARELO: [{ hMin: 23, hMax: 35, sMin: 95, sMax: 255, vMin: 70, vMax: 255 }],
  VERDE: [{ hMin: 36, hMax: 85, sMin: 75, sMax: 255, vMin: 70, vMax: 255 }],
  AZUL: [{ hMin: 90, hMax: 130, sMin: 90, sMax: 255, vMin: 70, vMax: 255 }],
}

function rgbToHsvOpenCv(r: number, g: number, b: number) {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const delta = max - min
  let h = 0

  if (delta !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6)
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2)
    else h = 60 * ((rn - gn) / delta + 4)
  }

  if (h < 0) h += 360
  return { h: Math.round(h / 2), s: Math.round((max === 0 ? 0 : delta / max) * 255), v: Math.round(max * 255) }
}

function inRange(hsv: { h: number; s: number; v: number }, range: Range) {
  return hsv.h >= range.hMin && hsv.h <= range.hMax && hsv.s >= range.sMin && hsv.s <= range.sMax && hsv.v >= range.vMin && hsv.v <= range.vMax
}

export function detectDominantColor(ctx: CanvasRenderingContext2D, width: number, height: number): { color: DetectedColor; confidence: number } {
  const image = ctx.getImageData(0, 0, width, height).data
  const sampleSize = Math.min(32, width, height)
  const offsetX = Math.floor((width - sampleSize) / 2)
  const offsetY = Math.floor((height - sampleSize) / 2)
  const counts: Record<DetectedColor, number> = {
    NENHUMA: 0, BRANCO: 0, VERMELHO: 0, LARANJA: 0, AMARELO: 0, VERDE: 0, AZUL: 0,
  }

  for (let y = offsetY; y < offsetY + sampleSize; y += 1) {
    for (let x = offsetX; x < offsetX + sampleSize; x += 1) {
      const i = (y * width + x) * 4
      const hsv = rgbToHsvOpenCv(image[i], image[i + 1], image[i + 2])
      for (const color of Object.keys(RANGES) as Exclude<DetectedColor, 'NENHUMA'>[]) {
        if (RANGES[color].some((range) => inRange(hsv, range))) counts[color] += 1
      }
    }
  }

  const total = sampleSize * sampleSize
  const chromatic = ((Object.entries(counts) as [DetectedColor, number][])
    .filter(([name]) => name !== 'NENHUMA' && name !== 'BRANCO')
    .sort((a, b) => b[1] - a[1])[0]) as [Exclude<DetectedColor, 'NENHUMA' | 'BRANCO'>, number] | undefined
  const whiteConfidence = total ? counts.BRANCO / total : 0
  const chromaticConfidence = chromatic && total ? chromatic[1] / total : 0

  // Reflexos podem satisfazer a faixa de branco em cima de um objeto colorido.
  // Priorize uma cor cromática consistente e só aceite branco quando não houver
  // uma quantidade relevante de pixels coloridos no centro.
  if (chromatic && chromaticConfidence >= 0.25) {
    return { color: chromatic[0], confidence: chromaticConfidence }
  }
  if (whiteConfidence >= 0.35 && chromaticConfidence < 0.25) {
    return { color: 'BRANCO', confidence: whiteConfidence }
  }
  return { color: 'NENHUMA', confidence: Math.max(whiteConfidence, chromaticConfidence) }
}
