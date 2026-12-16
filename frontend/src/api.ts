import axios from 'axios'

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '',
  timeout: 90000,
  maxContentLength: Infinity,
  maxBodyLength: Infinity,
})

export function identityHeaders(
  id = localStorage.getItem('study.user') || 'student_a',
): Record<string, string> {
  const token = localStorage.getItem('study.token')
  return token ? { Authorization: 'Bearer ' + token } : { 'X-User-Id': id }
}

let controller = new AbortController()
export function selectUser(id: string) {
  controller.abort()
  controller = new AbortController()
  const headers = api.defaults.headers.common
  delete headers.Authorization
  delete headers['X-User-Id']
  Object.assign(headers, identityHeaders(id))
  api.defaults.signal = controller.signal
}

function detail(value: unknown): string {
  if (typeof value === 'string') return value.startsWith('<') ? '' : value
  if (Array.isArray(value)) return value.map(detail).filter(Boolean).join('，')
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const loc = Array.isArray(obj.loc) ? obj.loc.slice(1).join('.') : ''
    return (loc ? loc + ' · ' : '') + detail(obj.detail ?? obj.msg ?? obj.message ?? obj.error)
  }
  return ''
}

export function errorMessage(e: unknown): string {
  if (axios.isAxiosError(e)) {
    if (e.code === 'ECONNABORTED') return '请求超时，请检查网络后重试。'
    if (!e.response) return '未能连接服务，请检查网络或稍后重试。'
    return detail(e.response.data) || '请求失败（' + e.response.status + '），请稍后重试。'
  }
  return (e instanceof Error ? e.message : detail(e)) || '操作未完成，请稍后重试。'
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
