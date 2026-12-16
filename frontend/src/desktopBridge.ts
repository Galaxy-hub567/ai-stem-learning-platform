/**
 * Orrery Desktop Runtime Bridge (Tauri v2 IPC + Web/PWA graceful fallback).
 *
 * Uses Tauri v2's injected `window.__TAURI_INTERNALS__.invoke` directly so the
 * pure web build remains zero-bloat and never fails when compiled outside Tauri.
 */

export interface DesktopRuntimeInfo {
  mode: 'tauri_desktop' | 'web_pwa'
  platform: string
  arch: string
  app_version: string
  keychain_backend: string
  backend_url: string
}

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
}

function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals }
  return w.__TAURI_INTERNALS__ && typeof w.__TAURI_INTERNALS__.invoke === 'function'
    ? w.__TAURI_INTERNALS__
    : null
}

export function isTauriDesktop(): boolean {
  return getTauriInternals() !== null
}

async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = getTauriInternals()
  if (!internals) {
    throw new Error('Not running inside Orrery Tauri Desktop runtime')
  }
  return internals.invoke<T>(cmd, args)
}

export async function getDesktopRuntimeInfo(): Promise<DesktopRuntimeInfo> {
  if (isTauriDesktop()) {
    try {
      return await invokeTauri<DesktopRuntimeInfo>('get_desktop_runtime_info')
    } catch {
      /* fall through to conservative desktop metadata */
    }
  }
  return {
    mode: isTauriDesktop() ? 'tauri_desktop' : 'web_pwa',
    platform: typeof navigator !== 'undefined' ? navigator.platform || 'web' : 'web',
    arch: 'browser',
    app_version: '4.0.0',
    keychain_backend: isTauriDesktop() ? 'OS Credential Store' : 'Browser / Local Backend Vault',
    backend_url: typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8000',
  }
}

export async function saveKeychainSecret(provider: string, secret: string): Promise<boolean> {
  if (!isTauriDesktop() || !secret.trim()) return false
  try {
    await invokeTauri('save_api_secret', { provider, secret })
    return true
  } catch {
    return false
  }
}

export async function loadKeychainSecret(provider: string): Promise<string | null> {
  if (!isTauriDesktop()) return null
  try {
    const value = await invokeTauri<string | null>('load_api_secret', { provider })
    return value || null
  } catch {
    return null
  }
}

export async function deleteKeychainSecret(provider: string): Promise<boolean> {
  if (!isTauriDesktop()) return false
  try {
    await invokeTauri('delete_api_secret', { provider })
    return true
  } catch {
    return false
  }
}

export async function checkDesktopBackendHealth(): Promise<{ ok: boolean; endpoint: string }> {
  if (isTauriDesktop()) {
    try {
      return await invokeTauri<{ ok: boolean; endpoint: string }>('check_backend_health')
    } catch {
      return { ok: false, endpoint: 'http://127.0.0.1:8000/api/health' }
    }
  }
  return { ok: true, endpoint: '/api/health' }
}
