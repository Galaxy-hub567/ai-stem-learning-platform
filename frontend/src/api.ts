import axios from 'axios'

const SERVER_URL_STORAGE_KEY = 'orrery.server_url'
const LEGACY_TOKEN_KEY = 'study.token'

export interface ServerHealthInfo {
  status: string
  app: string
  version: string
  mode?: 'local' | 'production' | string
  allow_demo_auth?: boolean
  allow_guest_login?: boolean
  database?: 'postgresql' | 'sqlite' | string
  database_ok?: boolean
  max_upload_mb?: number
  portable_data_dir?: string | null
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('服务器地址必须以 http:// 或 https:// 开头')
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '')
  } catch (err) {
    if (err instanceof Error && err.message.includes('http://')) throw err
    throw new Error('服务器地址格式无效，请输入类似 https://study.example.com 的完整地址')
  }
}

export function getStoredServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_URL_STORAGE_KEY)
    return saved ? normalizeServerUrl(saved) : ''
  } catch {
    return ''
  }
}

export function getDefaultServerUrl(): string {
  const envBase = (import.meta.env.VITE_API_BASE_URL || '').trim()
  return envBase.replace(/\/+$/, '')
}

export function getServerUrl(): string {
  const stored = getStoredServerUrl()
  if (stored) return stored
  return getDefaultServerUrl()
}

export const api = axios.create({
  baseURL: getServerUrl(),
  timeout: 90000,
  maxContentLength: Infinity,
  maxBodyLength: Infinity,
})

/**
 * The server base URL pinned to THIS browser tab's Axios instance.
 * Reading this instead of localStorage directly keeps multi-tab sessions
 * isolated if another tab switches servers.
 */
export function getActiveBaseUrl(): string {
  return String(api.defaults.baseURL || '').trim().replace(/\/+$/, '')
}

export function isCustomRemoteServer(): boolean {
  const active = getActiveBaseUrl()
  const envBase = getDefaultServerUrl()
  return Boolean(active && active !== envBase)
}

export function canonicalServerKey(baseUrl: string): string {
  const normalized = (baseUrl || '').trim().replace(/\/+$/, '')
  if (!normalized) return 'same-origin'
  try {
    if (typeof window !== 'undefined' && normalized === window.location.origin) {
      return 'same-origin'
    }
  } catch {
    /* ignore */
  }
  return normalized
}

export function tokenStorageKey(baseUrl: string = getActiveBaseUrl()): string {
  return `${LEGACY_TOKEN_KEY}::${canonicalServerKey(baseUrl)}`
}

export function getAuthToken(baseUrl: string = getActiveBaseUrl()): string | null {
  try {
    // Drop any legacy unscoped token without migrating it: its original target server is unknown.
    if (localStorage.getItem(LEGACY_TOKEN_KEY) !== null) {
      localStorage.removeItem(LEGACY_TOKEN_KEY)
    }
    const serverKey = canonicalServerKey(baseUrl)
    const scopedKey = `${LEGACY_TOKEN_KEY}::${serverKey}`
    return localStorage.getItem(scopedKey)
  } catch {
    return null
  }
}

let authSessionGeneration = 0

export function getAuthSessionGeneration(): number {
  return authSessionGeneration
}

export function setAuthToken(
  token: string | null,
  baseUrl: string = getActiveBaseUrl(),
): void {
  authSessionGeneration += 1
  try {
    const serverKey = canonicalServerKey(baseUrl)
    const scopedKey = `${LEGACY_TOKEN_KEY}::${serverKey}`
    if (token) localStorage.setItem(scopedKey, token)
    else localStorage.removeItem(scopedKey)
    localStorage.removeItem(LEGACY_TOKEN_KEY)
  } catch {
    /* ignore storage failures */
  }
}

export function clearAuthToken(baseUrl: string = getActiveBaseUrl()): void {
  setAuthToken(null, baseUrl)
}

export function setServerUrl(raw: string): string {
  const normalized = normalizeServerUrl(raw)
  const prevBase = getActiveBaseUrl()
  try {
    if (normalized) {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized)
    } else {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY)
    }
  } catch {
    /* ignore storage failures */
  }
  const nextBase = getServerUrl()
  api.defaults.baseURL = nextBase
  if (prevBase !== nextBase) {
    authSessionGeneration += 1
    // Drop cached default headers and active demo user ID so no identity leaks across servers.
    activeUserId = ''
    const headers = api.defaults.headers.common
    delete headers.Authorization
    delete headers['X-User-Id']
  }
  return normalized
}

export async function probeServerHealth(rawUrl: string): Promise<{
  url: string
  latencyMs: number
  health: ServerHealthInfo
}> {
  const url = normalizeServerUrl(rawUrl)
  const target = `${url}/api/health`
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 6000)
  const started = performance.now()
  try {
    const res = await fetch(target, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    })
    const latencyMs = Math.max(1, Math.round(performance.now() - started))
    if (!res.ok) {
      throw new Error(`服务器返回 HTTP ${res.status}，请确认该地址运行的是 Orrery 后端服务`)
    }
    const health = (await res.json()) as ServerHealthInfo
    if (!health || health.status !== 'ok') {
      throw new Error('健康检查未返回正常状态，请确认目标服务已就绪')
    }
    return { url, latencyMs, health }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('连接超时（6 秒），请检查域名、端口、HTTPS 证书或 CORS 配置')
    }
    if (err instanceof TypeError) {
      throw new Error('无法访问该服务器，请检查网络连接或服务端 CORS_ORIGINS 跨域配置')
    }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

export function userStorageKey(baseUrl: string = getActiveBaseUrl()): string {
  return `study.user::${canonicalServerKey(baseUrl)}`
}

export function getStoredUserId(baseUrl: string = getActiveBaseUrl()): string {
  try {
    if (localStorage.getItem('study.user') !== null) {
      localStorage.removeItem('study.user')
    }
    return localStorage.getItem(userStorageKey(baseUrl)) || ''
  } catch {
    return ''
  }
}

export function setStoredUserId(id: string | null, baseUrl: string = getActiveBaseUrl()): void {
  try {
    const key = userStorageKey(baseUrl)
    if (id) localStorage.setItem(key, id)
    else localStorage.removeItem(key)
    localStorage.removeItem('study.user')
  } catch {
    /* ignore storage failures */
  }
}

let activeUserId = getStoredUserId()

export function identityHeaders(
  id: string = activeUserId,
  baseUrl: string = getActiveBaseUrl(),
): Record<string, string> {
  const token = getAuthToken(baseUrl)
  if (token) return { Authorization: 'Bearer ' + token }
  return id ? { 'X-User-Id': id } : {}
}

let controller = new AbortController()
export function selectUser(id: string) {
  authSessionGeneration += 1
  activeUserId = id || ''
  controller.abort()
  controller = new AbortController()
  const headers = api.defaults.headers.common
  delete headers.Authorization
  delete headers['X-User-Id']
  Object.assign(headers, identityHeaders(activeUserId, getActiveBaseUrl()))
  api.defaults.signal = controller.signal
}

api.interceptors.request.use((config) => {
  const targetBase = String(config.baseURL ?? api.defaults.baseURL ?? '').trim().replace(/\/+$/, '')
  const fresh = identityHeaders(activeUserId, targetBase)
  if (config.headers && typeof config.headers.set === 'function') {
    config.headers.delete('Authorization')
    config.headers.delete('X-User-Id')
    for (const [k, v] of Object.entries(fresh)) {
      config.headers.set(k, v)
    }
  } else {
    const plain = (config.headers ?? {}) as Record<string, string>
    delete plain.Authorization
    delete plain['X-User-Id']
    Object.assign(plain, fresh)
    config.headers = plain as typeof config.headers
  }
  return config
})

const FIELD_LABELS: Record<string, string> = {
  username: '登录账号',
  password: '登录密码',
  display_name: '名字或昵称',
  province_code: '考区省份',
  grade: '年级',
  role: '身份',
  title: '标题',
  url: '链接地址',
  query: '搜索关键词',
  message: '输入内容',
  content_text: '正文内容',
  model_name: '模型名称',
  api_key: 'API Key',
  base_url: '接口地址',
}

function humanizeFieldMsg(field: string, raw: string): string {
  const cleaned = raw.replace(/^Value error,\s*/i, '').trim()
  if (!cleaned) return ''
  // Already contains Chinese — return clean message without redundant field prefix when self-contained
  if (/[\u4e00-\u9fff]/.test(cleaned)) {
    const label = FIELD_LABELS[field]
    return label && !cleaned.includes(label) ? `${label}：${cleaned}` : cleaned
  }
  const label = FIELD_LABELS[field] || field
  if (/String should match pattern/i.test(cleaned)) {
    if (field === 'username') {
      return '登录账号仅支持英文字母、数字和下划线（不能包含中文或空格）'
    }
    return `${label}格式不符合要求，请重新输入`
  }
  const minMatch = cleaned.match(/String should have at least (\d+) characters?/i)
  if (minMatch) {
    return `${label}至少需要 ${minMatch[1]} 个字符`
  }
  const maxMatch = cleaned.match(/String should have at most (\d+) characters?/i)
  if (maxMatch) {
    return `${label}不能超过 ${maxMatch[1]} 个字符`
  }
  if (/Field required/i.test(cleaned)) {
    return `请填写${label}`
  }
  return label ? `${label}：${cleaned}` : cleaned
}

function detail(value: unknown): string {
  if (typeof value === 'string') return value.startsWith('<') ? '' : value.replace(/^Value error,\s*/i, '')
  if (Array.isArray(value)) return value.map(detail).filter(Boolean).join('；')
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    if (obj.detail !== undefined) return detail(obj.detail)
    const locParts = Array.isArray(obj.loc) ? obj.loc.slice(1).map(String) : []
    const field = locParts[locParts.length - 1] || ''
    const rawMsg = detail(obj.msg ?? obj.message ?? obj.error)
    if (field && rawMsg) return humanizeFieldMsg(field, rawMsg)
    return rawMsg
  }
  return ''
}

const RAW_FETCH_NETWORK_RE =
  /\b(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource)\b/i

export function errorMessage(e: unknown): string {
  if (axios.isAxiosError(e)) {
    if (e.code === 'ECONNABORTED') return '请求超时，请检查网络后重试。'
    if (!e.response) return '未能连接服务，请检查网络或稍后重试。'
    return detail(e.response.data) || '请求失败（' + e.response.status + '），请稍后重试。'
  }
  const isAbort =
    (typeof DOMException !== 'undefined' && e instanceof DOMException && e.name === 'AbortError') ||
    (e instanceof Error && e.name === 'AbortError')
  if (isAbort) {
    return (e as { message?: string }).message || '请求已取消'
  }
  const msg = e instanceof Error ? e.message : detail(e)
  if (msg && RAW_FETCH_NETWORK_RE.test(msg)) {
    return '网络连接中断，请检查网络或服务状态后重试'
  }
  return msg || '操作未完成，请稍后重试。'
}

api.interceptors.response.use(
  (response) => response,
  async (e: unknown) => {
    if (axios.isAxiosError(e) && e.response?.data instanceof Blob) {
      const value = await e.response.data.text()
      try {
        e.response.data = JSON.parse(value)
      } catch {
        e.response.data = value
      }
    }
    return Promise.reject(e)
  },
)

export async function download(path: string, filename: string, params?: object) {
  const { data } = await api.get<Blob>(path, { params, responseType: 'blob', timeout: 0 })
  const url = URL.createObjectURL(data)
  const anchor = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
