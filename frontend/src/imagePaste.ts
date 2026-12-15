import type React from 'react'

/**
 * Convert an image File (from Ctrl+V paste, drag-drop, or file input) into a crisp
 * base64 data URL, automatically downscaling oversized screenshots to <= 1600px
 * so multimodal vision APIs and local Codex CLI process them quickly and reliably.
 */
export async function readImageFileAsDataUrl(file: File, maxDim = 1600): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return rawUrl
  }

  return await new Promise<string>((resolve) => {
    const img = new Image()
    img.onload = () => {
      const w = img.naturalWidth || img.width
      const h = img.naturalHeight || img.height
      if (!w || !h || (w <= maxDim && h <= maxDim && rawUrl.length < 1_800_000)) {
        resolve(rawUrl)
        return
      }
      const scale = Math.min(1, maxDim / Math.max(w, h))
      const cw = Math.max(1, Math.round(w * scale))
      const ch = Math.max(1, Math.round(h * scale))
      const canvas = document.createElement('canvas')
      canvas.width = cw
      canvas.height = ch
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(rawUrl)
        return
      }
      ctx.drawImage(img, 0, 0, cw, ch)
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.88))
      } catch {
        resolve(rawUrl)
      }
    }
    img.onerror = () => resolve(rawUrl)
    img.src = rawUrl
  })
}

/** Extract an image File from a React ClipboardEvent (Ctrl+V / Cmd+V screenshot). */
export function getPastedImageFile(e: React.ClipboardEvent): File | null {
  const items = e.clipboardData?.items
  if (!items) return null
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile()
      if (f) return f
    }
  }
  return null
}

/** Extract an image File from a React DragEvent (drag-and-drop). */
export function getDroppedImageFile(e: React.DragEvent): File | null {
  const files = e.dataTransfer?.files
  if (!files || !files.length) return null
  for (let i = 0; i < files.length; i++) {
    if (files[i].type.startsWith('image/')) return files[i]
  }
  return null
}
