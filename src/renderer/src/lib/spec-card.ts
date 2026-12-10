// Draws the "Save as image" card: the same lines as "Copy specs", in the
// app icon's colours, as a PNG. Drawn on a canvas so it needs no dependency.
// The icon is inlined as a data URL: an image loaded from file:// would taint
// the canvas and make toBlob() throw.

import iconUrl from '../assets/icon-144.png?inline'
import { SHARE_FOOTER, type SpecLine } from '@shared/specs'

const W = 1200
const SCALE = 2
const PAD = 64
const LABEL_W = 170
const VALUE_W = W - PAD * 2 - LABEL_W
const FONT = "'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif"
const C = {
  bgTop: '#1d0f38',
  bgBottom: '#341762',
  label: '#b7a3e6',
  value: '#f4f0ff',
  muted: '#9d8cc9',
  rule: 'rgba(183, 163, 230, 0.18)',
  gold: '#ffc861',
  goldSoft: 'rgba(255, 200, 97, 0.12)'
}

const VALUE_FONT = `400 26px ${FONT}`
const VALUE_LINE = 36
const ROW_GAP = 18

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load the icon'))
    img.src = src
  })
}

/** Splits a value into lines that fit, breaking between words. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > width) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

export async function renderSpecCard(lines: SpecLine[], junk: string | null): Promise<Blob> {
  const icon = await loadImage(iconUrl)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!

  // Layout first (wrapping needs a context with the value font), then size the canvas.
  ctx.font = VALUE_FONT
  const rows = lines.map((l) => ({ label: l.label, values: wrap(ctx, l.value, VALUE_W) }))
  const headerH = 72 + 40
  const rowsH = rows.reduce((h, r) => h + r.values.length * VALUE_LINE + ROW_GAP * 2, 0)
  const junkH = junk ? 132 + 28 : 0
  const footerH = 64
  const H = PAD + headerH + rowsH + junkH + footerH + PAD / 2

  canvas.width = W * SCALE
  canvas.height = H * SCALE
  ctx.scale(SCALE, SCALE)
  ctx.textBaseline = 'alphabetic'

  // Background: the icon's purple, with the broom's warm glow in a corner.
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H)
  bg.addColorStop(0, C.bgTop)
  bg.addColorStop(1, C.bgBottom)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W - 80, H - 40, 0, W - 80, H - 40, 520)
  glow.addColorStop(0, 'rgba(255, 170, 80, 0.20)')
  glow.addColorStop(1, 'rgba(255, 170, 80, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  // Header
  let y = PAD
  ctx.drawImage(icon, PAD, y, 72, 72)
  ctx.fillStyle = C.value
  ctx.font = `700 40px ${FONT}`
  ctx.fillText('My setup', PAD + 96, y + 44)
  ctx.fillStyle = C.muted
  ctx.font = `400 20px ${FONT}`
  ctx.fillText('Shared from Afterparty', PAD + 96, y + 72)
  y += headerH

  // Spec rows
  for (const [i, r] of rows.entries()) {
    if (i > 0) {
      ctx.fillStyle = C.rule
      ctx.fillRect(PAD, y, W - PAD * 2, 1)
    }
    y += ROW_GAP
    ctx.fillStyle = C.label
    ctx.font = `600 17px ${FONT}`
    ctx.fillText(r.label.toUpperCase(), PAD, y + 26)
    ctx.fillStyle = C.value
    ctx.font = VALUE_FONT
    for (const [k, v] of r.values.entries()) ctx.fillText(v, PAD + LABEL_W, y + 26 + k * VALUE_LINE)
    y += r.values.length * VALUE_LINE + ROW_GAP
  }

  // The brag: reclaimable dev junk from the last scan.
  if (junk) {
    y += 28
    roundRect(ctx, PAD, y, W - PAD * 2, 132, 18)
    ctx.fillStyle = C.goldSoft
    ctx.fill()
    ctx.strokeStyle = C.gold
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = C.gold
    ctx.font = `700 60px ${FONT}`
    ctx.fillText(junk, PAD + 32, y + 84)
    const numW = ctx.measureText(junk).width
    ctx.fillStyle = C.value
    ctx.font = `400 26px ${FONT}`
    ctx.fillText('of reclaimable dev junk 🧹', PAD + 32 + numW + 18, y + 82)
    y += 132
  }

  // Footer
  ctx.fillStyle = C.muted
  ctx.font = `400 18px ${FONT}`
  ctx.fillText(SHARE_FOOTER, PAD, H - PAD / 2 - 4)

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png')
  )
}
