import { useState } from 'react'
import { api, errorMessage } from './api'
import type { AuthRegisterRequest, AuthTokenResponse, UserOut } from './types'
import { Modal, ProvinceOptions, ErrorNotice, useWorkspace } from './ui'

export default function AuthModal({
  onSuccess,
  onClose,
}: {
  onSuccess: (u: UserOut, token: string) => void
  onClose: () => void
}) {
  const { provinces } = useWorkspace()
  const [register, setRegister] = useState(false)
  const [form, set] = useState<AuthRegisterRequest>({
    username: '',
    password: '',
    role: 'student',
    display_name: '',
    grade: '高三',
    province_code: 'GD',
  })
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  async function submit(demo?: string) {
    if (busy) return
    wait(true)
    fail('')
    const creating = register && !demo
    try {
      const body = creating
        ? { ...form, display_name: form.display_name.trim() }
        : demo
          ? { username: demo, password: '123456' }
          : { username: form.username, password: form.password }
      const { data } = await api.post<AuthTokenResponse>(
        creating ? '/api/auth/register' : '/api/auth/login',
        body,
      )
      onSuccess(data.user, data.access_token)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title="Orrery"
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <fieldset className="stack" disabled={busy}>
          <div className="subjects self-start">
            {['登录', '注册'].map((s, i) => (
              <button
                type="button"
                aria-pressed={register === !!i}
                key={s}
                onClick={() => {
                  setRegister(!!i)
                  fail('')
                }}
              >
                {s}
              </button>
            ))}
          </div>
          {register && (
            <div className="row">
              身份
              {(['student', 'teacher'] as const).map((role) => (
                <label className="row" key={role}>
                  <input
                    type="radio"
                    name="role"
                    checked={role === form.role}
                    onChange={() => set({ ...form, role })}
                  />
                  {role === 'student' ? '学生' : '教师'}
                </label>
              ))}
            </div>
          )}
          <label>
            用户名
            <input
              required
              className="field w-full"
              autoComplete="username"
              pattern={register ? '[a-zA-Z0-9_]{3,32}' : undefined}
              placeholder={register ? '3 至 32 个字母、数字或下划线' : '请输入用户名'}
              value={form.username}
              onChange={(e) => set({ ...form, username: e.target.value })}
            />
          </label>
          <label>
            密码
            <input
              required
              type="password"
              className="field w-full"
              autoComplete={register ? 'new-password' : 'current-password'}
              minLength={6}
              maxLength={64}
              placeholder="至少 6 位"
              value={form.password}
              onChange={(e) => set({ ...form, password: e.target.value })}
            />
          </label>
          {register && (
            <>
              <label>
                昵称
                <input
                  required
                  className="field w-full"
                  maxLength={40}
                  value={form.display_name}
                  onChange={(e) => set({ ...form, display_name: e.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label>
                  目标考区
                  <select
                    className="field w-full"
                    value={form.province_code}
                    onChange={(e) => set({ ...form, province_code: e.target.value })}
                  >
                    <ProvinceOptions provinces={provinces} includeAll={false} />
                  </select>
                </label>
                <label>
                  当前年级
                  <select
                    className="field w-full"
                    value={form.grade}
                    onChange={(e) => set({ ...form, grade: e.target.value as AuthRegisterRequest['grade'] })}
                  >
                    {['高一', '高二', '高三'].map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}
          <ErrorNotice error={error} />
          <button className="btn primary" disabled={register && !form.display_name.trim()}>
            {busy ? '请稍候…' : register ? '注册并登录' : '登录'}
          </button>
          <div className="border-t border-line pt-4">
            <p className="muted mb-3">演示账号一键体验 · 默认密码 123456</p>
            <div className="row">
              {['学生', '教师'].map((name, i) => (
                <button
                  key={name}
                  className="btn flex-1"
                  type="button"
                  onClick={() => submit(i ? 'teacher_1' : 'student_a')}
                >
                  {name}体验
                </button>
              ))}
            </div>
          </div>
        </fieldset>
      </form>
    </Modal>
  )
}
