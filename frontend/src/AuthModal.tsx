import { useMemo, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ChevronDown,
  CircleAlert,
  Eye,
  EyeOff,
  GraduationCap,
  LogIn,
  School,
  UserPlus,
} from 'lucide-react'
import { api, errorMessage } from './api'
import {
  EASE_OUT_FAST,
  SearchCombobox,
  SegmentedControl,
  SpatialModal,
  TactileButton,
  type SearchComboboxOption,
  type SegmentedControlOption,
} from './design'
import type { AuthRegisterRequest, AuthTokenResponse, ProvinceOut, UserOut } from './types'
import { ErrorNotice, useWorkspace } from './ui'

type AuthMode = 'login' | 'register'
type Role = 'student' | 'teacher'
type Grade = '高一' | '高二' | '高三'

interface FieldErrors {
  username?: string
  password?: string
  display_name?: string
}

const KNOWN_REGIONS = ['新课标 I 卷', '新课标 II 卷', '自主命题'] as const

const MODE_OPTIONS: ReadonlyArray<SegmentedControlOption<AuthMode>> = [
  { value: 'login', label: '登录' },
  { value: 'register', label: '注册' },
]

const ROLE_OPTIONS: ReadonlyArray<SegmentedControlOption<Role>> = [
  { value: 'student', label: '学生', icon: <GraduationCap size={14} /> },
  { value: 'teacher', label: '教师', icon: <School size={14} /> },
]

const GRADE_OPTIONS: ReadonlyArray<SegmentedControlOption<Grade>> = [
  { value: '高一', label: '高一' },
  { value: '高二', label: '高二' },
  { value: '高三', label: '高三' },
]

function buildProvinceOptions(provinces: ProvinceOut[]): SearchComboboxOption[] {
  const nonAll = provinces.filter((p) => p.code !== 'ALL')
  const matched = new Set<string>()
  const options: SearchComboboxOption[] = []

  for (const region of KNOWN_REGIONS) {
    for (const p of nonAll) {
      if (p.exam_region === region) {
        matched.add(p.code)
        options.push({
          value: p.code,
          label: p.name,
          group: region,
          hint: p.exam_mode,
          keywords: [p.code, p.name, region, p.exam_mode],
        })
      }
    }
  }
  for (const p of nonAll) {
    if (!matched.has(p.code)) {
      options.push({
        value: p.code,
        label: p.name,
        group: '其他考区',
        hint: p.exam_mode,
        keywords: [p.code, p.name, p.exam_region ?? '', p.exam_mode],
      })
    }
  }
  return options
}

export default function AuthModal({
  onSuccess,
  onClose,
  allowDemoAuth = true,
  required = false,
  onOpenServerSettings,
}: {
  onSuccess: (u: UserOut, token: string) => void
  onClose: () => void
  allowDemoAuth?: boolean
  required?: boolean
  onOpenServerSettings?: () => void
}) {
  const { provinces } = useWorkspace()
  const [mode, setMode] = useState<AuthMode>('login')
  const [showPassword, setShowPassword] = useState(false)
  const [showDemo, setShowDemo] = useState(false)
  const [form, setForm] = useState<AuthRegisterRequest>({
    username: '',
    password: '',
    role: 'student',
    display_name: '',
    grade: '高三',
    province_code: 'GD',
  })
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [busy, setBusy] = useState(false)
  const [busyDemo, setBusyDemo] = useState<string | null>(null)
  const [error, setError] = useState('')

  const isRegister = mode === 'register'
  const role: Role = form.role === 'teacher' ? 'teacher' : 'student'
  const grade: Grade = form.grade ?? '高三'

  const provinceOptions = useMemo(() => buildProvinceOptions(provinces), [provinces])

  function updateField<K extends keyof AuthRegisterRequest>(
    key: K,
    value: AuthRegisterRequest[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }))
    if (key === 'username' || key === 'password' || key === 'display_name') {
      const errKey: keyof FieldErrors = key
      setFieldErrors((prev) =>
        prev[errKey] ? { ...prev, [errKey]: undefined } : prev,
      )
    }
    if (error) setError('')
  }

  function validate(): boolean {
    const next: FieldErrors = {}
    const uname = form.username.trim()
    if (!uname) {
      next.username = '请输入登录账号'
    } else if (isRegister && !/^[a-zA-Z0-9_]{3,32}$/.test(uname)) {
      next.username = '登录账号仅支持 3 至 32 位英文字母、数字和下划线（不能包含中文或空格）'
    }

    if (!form.password) {
      next.password = '请输入密码'
    } else if (form.password.length < 6) {
      next.password = '密码至少需要 6 位字符'
    }

    if (isRegister && !form.display_name.trim()) {
      next.display_name = '请输入用于书房展示的昵称'
    }

    setFieldErrors(next)
    return Object.keys(next).length === 0
  }

  async function submit(demo?: string) {
    if (busy) return
    if (!demo && !validate()) return

    setBusy(true)
    setBusyDemo(demo ?? null)
    setError('')
    const creating = isRegister && !demo
    try {
      const body = creating
        ? {
            username: form.username.trim(),
            password: form.password,
            display_name: form.display_name.trim(),
            role,
            province_code: form.province_code || 'GD',
            ...(role === 'student' ? { grade } : {}),
          }
        : demo
          ? { username: demo, password: '123456' }
          : { username: form.username.trim(), password: form.password }

      const { data } = await api.post<AuthTokenResponse>(
        creating ? '/api/auth/register' : '/api/auth/login',
        body,
      )
      onSuccess(data.user, data.access_token)
    } catch (e) {
      const msg = errorMessage(e)
      if (creating && /账号|用户名/.test(msg)) {
        setFieldErrors((prev) => ({ ...prev, username: msg }))
      } else {
        setError(msg)
      }
    } finally {
      setBusy(false)
      setBusyDemo(null)
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault()
    void submit()
  }

  return (
    <SpatialModal
      open
      onOpenChange={(next) => {
        if (!next && !busy && !required) onClose()
      }}
      size="sm"
      title={isRegister ? '创建账号' : '登录 Orrery'}
      description={
        isRegister
          ? '选择身份与省份，同步你的知识图谱和笔记'
          : '输入账号密码继续学习'
      }
      disablePointerDismissal={busy || required}
    >
      <form onSubmit={handleFormSubmit} noValidate className="space-y-4">
        <SegmentedControl
          ariaLabel="选择登录或注册"
          options={MODE_OPTIONS}
          value={mode}
          onChange={(next) => {
            if (busy) return
            setMode(next)
            setError('')
            setFieldErrors({})
          }}
          fullWidth
          size="md"
          tone="indigo"
          layoutId="orrery-auth-mode"
        />

        <fieldset className="space-y-3.5" disabled={busy}>
          {isRegister && (
            <div className="space-y-1.5">
              <span className="block text-caption font-medium text-[var(--ink-2)]">
                身份
              </span>
              <SegmentedControl
                ariaLabel="选择账号身份"
                options={ROLE_OPTIONS}
                value={role}
                onChange={(next) => updateField('role', next)}
                fullWidth
                size="sm"
                tone="indigo"
                layoutId="orrery-auth-role"
              />
            </div>
          )}

          {/* Username */}
          <div className="space-y-1">
            <label
              htmlFor="orrery-auth-username"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              用户名
            </label>
            <input
              id="orrery-auth-username"
              required
              className="field w-full"
              style={
                fieldErrors.username
                  ? { borderColor: 'var(--crimson)' }
                  : undefined
              }
              aria-invalid={Boolean(fieldErrors.username) || undefined}
              autoComplete="username"
              placeholder={
                isRegister ? '3 至 32 位字母、数字或下划线' : '请输入用户名'
              }
              value={form.username}
              onChange={(e) => updateField('username', e.target.value)}
            />
            {fieldErrors.username && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-caption text-[var(--crimson)] pt-0.5"
              >
                <CircleAlert size={13} className="shrink-0" />
                <span>{fieldErrors.username}</span>
              </p>
            )}
          </div>

          {/* Password with Visibility Toggle */}
          <div className="space-y-1">
            <label
              htmlFor="orrery-auth-password"
              className="block text-caption font-medium text-[var(--ink-2)]"
            >
              密码
            </label>
            <div className="relative">
              <input
                id="orrery-auth-password"
                required
                type={showPassword ? 'text' : 'password'}
                className="field w-full pr-10"
                style={
                  fieldErrors.password
                    ? { borderColor: 'var(--crimson)' }
                    : undefined
                }
                aria-invalid={Boolean(fieldErrors.password) || undefined}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                maxLength={64}
                placeholder="至少 6 位字符"
                value={form.password}
                onChange={(e) => updateField('password', e.target.value)}
              />
              <button
                type="button"
                tabIndex={-1}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                className="absolute right-2 top-1/2 -translate-y-1/2 grid h-7 w-7 place-items-center rounded text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            {fieldErrors.password && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-caption text-[var(--crimson)] pt-0.5"
              >
                <CircleAlert size={13} className="shrink-0" />
                <span>{fieldErrors.password}</span>
              </p>
            )}
          </div>

          {/* Register-Only Fields */}
          {isRegister && (
            <div className="space-y-3.5 pt-0.5">
              <div className="space-y-1">
                <label
                  htmlFor="orrery-auth-displayname"
                  className="block text-caption font-medium text-[var(--ink-2)]"
                >
                  昵称
                </label>
                <input
                  id="orrery-auth-displayname"
                  required
                  className="field w-full"
                  style={
                    fieldErrors.display_name
                      ? { borderColor: 'var(--crimson)' }
                      : undefined
                  }
                  aria-invalid={Boolean(fieldErrors.display_name) || undefined}
                  maxLength={40}
                  placeholder={role === 'teacher' ? '如：林老师' : '如：林同学'}
                  value={form.display_name}
                  onChange={(e) => updateField('display_name', e.target.value)}
                />
                {fieldErrors.display_name && (
                  <p
                    role="alert"
                    className="flex items-center gap-1.5 text-caption text-[var(--crimson)] pt-0.5"
                  >
                    <CircleAlert size={13} className="shrink-0" />
                    <span>{fieldErrors.display_name}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="orrery-auth-province"
                  className="block text-caption font-medium text-[var(--ink-2)]"
                >
                  {role === 'teacher' ? '教研参考考区' : '目标考区'}
                </label>
                <SearchCombobox
                  id="orrery-auth-province"
                  ariaLabel={role === 'teacher' ? '教研参考考区' : '目标考区'}
                  value={form.province_code || 'GD'}
                  onChange={(val) => updateField('province_code', val)}
                  options={provinceOptions}
                  disabled={busy}
                  placeholder="选择目标省份"
                  searchPlaceholder="搜索省份、卷区或简码…"
                  emptyText="未找到匹配考区"
                />
              </div>

              {role === 'student' && (
                <div className="space-y-1.5">
                  <span className="block text-caption font-medium text-[var(--ink-2)]">
                    当前年级
                  </span>
                  <SegmentedControl
                    ariaLabel="当前年级"
                    options={GRADE_OPTIONS}
                    value={grade}
                    onChange={(next) => updateField('grade', next)}
                    fullWidth
                    size="sm"
                    tone="indigo"
                    layoutId="orrery-auth-grade"
                  />
                </div>
              )}
            </div>
          )}

          {error && <ErrorNotice error={error} />}

          <TactileButton
            type="submit"
            variant="primary"
            size="md"
            className="w-full mt-1"
            loading={busy && !busyDemo}
            disabled={busy}
            iconLeft={
              isRegister ? <UserPlus size={15} /> : <LogIn size={15} />
            }
          >
            {busy && !busyDemo
              ? '请稍候…'
              : isRegister
                ? '创建账号并进入书房'
                : '登录'}
          </TactileButton>
        </fieldset>

        {/* Subtle Collapsible Demo Account Disclosure (local/portable mode only) */}
        {allowDemoAuth && (
        <div className="border-t border-[var(--line)] pt-3">
          <button
            type="button"
            disabled={busy}
            aria-expanded={showDemo}
            className="w-full flex items-center justify-center gap-1.5 py-1 text-caption text-[var(--muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            onClick={() => setShowDemo((v) => !v)}
          >
            <span>体验演示账号</span>
            <ChevronDown
              size={13}
              className={
                'transition-transform duration-150 ' +
                (showDemo ? 'rotate-180' : '')
              }
            />
          </button>

          <AnimatePresence initial={false}>
            {showDemo && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={EASE_OUT_FAST}
                className="overflow-hidden"
              >
                <div className="pt-2.5 space-y-2">
                  <p className="text-center text-caption text-[var(--muted)]">
                    内置示例档案，免注册快速预览（默认密码 123456）
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <TactileButton
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={busyDemo === 'student_a'}
                      disabled={busy}
                      iconLeft={<GraduationCap size={14} />}
                      onClick={() => void submit('student_a')}
                    >
                      学生体验
                    </TactileButton>
                    <TactileButton
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={busyDemo === 'teacher_1'}
                      disabled={busy}
                      iconLeft={<School size={14} />}
                      onClick={() => void submit('teacher_1')}
                    >
                      教师体验
                    </TactileButton>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        )}

        {onOpenServerSettings && (
          <div className="border-t border-[var(--line)] pt-2.5 text-center">
            <button
              type="button"
              disabled={busy}
              className="text-caption text-[var(--muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
              onClick={onOpenServerSettings}
            >
              切换服务器地址 / 本机便携模式
            </button>
          </div>
        )}
      </form>
    </SpatialModal>
  )
}
