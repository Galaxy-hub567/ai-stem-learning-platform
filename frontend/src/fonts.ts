import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource-variable/jetbrains-mono'

export type ReadingFontMode = 'sans' | 'wenkai'

const READING_FONT_KEY = 'study.font'
let wenkaiLoaded = false

async function ensureWenkaiLoaded() {
  if (wenkaiLoaded) return
  wenkaiLoaded = true
  try {
    await import('lxgw-wenkai-screen-webfont/lxgwwenkaigbscreen.css')
  } catch {
    wenkaiLoaded = false
  }
}

export function getReadingFont(): ReadingFontMode {
  try {
    return localStorage.getItem(READING_FONT_KEY) === 'wenkai' ? 'wenkai' : 'sans'
  } catch {
    return 'sans'
  }
}

export function applyReadingFont(mode: ReadingFontMode) {
  const next: ReadingFontMode = mode === 'wenkai' ? 'wenkai' : 'sans'
  document.documentElement.dataset.font = next
  try {
    localStorage.setItem(READING_FONT_KEY, next)
  } catch {
    /* ignore */
  }
  if (next === 'wenkai') {
    void ensureWenkaiLoaded()
  }
}

export function initReadingFont() {
  applyReadingFont(getReadingFont())
}
