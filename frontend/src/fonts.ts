import '@fontsource-variable/inter'
// Keep the unicode-range fallback local. The installed CJK faces in tokens.css
// satisfy most text without requesting any of these shards.
import '@fontsource-variable/noto-sans-sc'
import '@fontsource-variable/jetbrains-mono'
import wenkaiUrl from 'lxgw-wenkai-screen-webfont/lxgwwenkaigbscreen.css?url'

export type ReadingFontMode = 'sans' | 'wenkai'

const READING_FONT_KEY = 'study.font'

function ensureWenkaiLoaded() {
  // Vite can remember a failed CSS preload for the lifetime of the page.
  // Own the link so selecting WenKai again after an outage can retry.
  if (document.head.querySelector('link[data-font="wenkai"]')) return
  const sheet = document.createElement('link')
  sheet.rel = 'stylesheet'
  sheet.href = wenkaiUrl
  sheet.dataset.font = 'wenkai'
  sheet.onerror = () => sheet.remove()
  document.head.append(sheet)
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
  if (next === 'wenkai') ensureWenkaiLoaded()
}

export function initReadingFont() {
  applyReadingFont(getReadingFont())
}
