import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Cloud,
  Download,
  GraduationCap,
  HardDrive,
  LampDesk,
  LogIn,
  MonitorDown,
  Package,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react'
import {
  api,
  errorMessage,
  getActiveBaseUrl,
  type ServerHealthInfo,
} from './api'
import BrandMark from './BrandMark'
import {
  SearchCombobox,
  SpatialModal,
  useTactileFeedback,
  type SearchComboboxOption,
} from './design'
import type { ProvinceOut, UserOut } from './types'
import './welcome.css'

interface FolioExhibit {
  id: number
  code: string
  shortLabel: string
  title: string
  description: string
  /** Pin coordinates (% of artwork frame) tuned separately for Paper vs Night Lamp compositions */
  paperPos: { left: string; top: string; labelSide: 'left' | 'right' }
  nightPos: { left: string; top: string; labelSide: 'left' | 'right' }
}

const EXHIBITS: readonly FolioExhibit[] = [
  {
    id: 0,
    code: '01',
    shortLabel: '提问与演示',
    title: '拍题或提问，一边拆步骤一边调参数看变化',
    description:
      '输入高中数学、物理或化学问题，或直接 Ctrl+V 粘贴试卷截图——支持接入你自己的模型，一步步讲清思路，并生成可调节参数的互动演示。',
    paperPos: { left: '53.5%', top: '28%', labelSide: 'left' as const },
    nightPos: { left: '56%', top: '16%', labelSide: 'left' as const },
  },
  {
    id: 1,
    code: '02',
    shortLabel: '考纲与课本',
    title: '按省份考纲学习，整本课本和试卷直接导入',
    description:
      '选好所在省份与年级自动对齐考纲和教材版本，支持上传整本 PDF 课本、复习讲义与试卷，自动拆题识别并关联对应章节知识点。',
    paperPos: { left: '78.5%', top: '81%', labelSide: 'left' as const },
    nightPos: { left: '79%', top: '79%', labelSide: 'left' as const },
  },
  {
    id: 2,
    code: '03',
    shortLabel: '笔记与复习',
    title: '笔记、错题和复习提醒，都归你自己管理',
    description:
      '笔记、错题重做记录与个人资料按账号独立保存，按遗忘规律安排每日复习；既可本机离线使用，也能随时连入班级云端同步。',
    paperPos: { left: '76%', top: '43%', labelSide: 'right' as const },
    nightPos: { left: '81%', top: '26%', labelSide: 'right' as const },
  },
] as const

const GRADES = ['高一', '高二', '高三'] as const

const FALLBACK_PROVINCES: ProvinceOut[] = [
  {
    code: 'ALL',
    name: '全国通用（新课标）',
    exam_region: '全国通用',
    exam_mode: '新高考通用',
    textbook_version: '人教A版 / 人教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
  {
    code: 'GD',
    name: '广东省',
    exam_region: '新高考I卷',
    exam_mode: '3+1+2',
    textbook_version: '人教A版 / 粤教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
  {
    code: 'ZJ',
    name: '浙江省',
    exam_region: '新高考I卷',
    exam_mode: '3+3',
    textbook_version: '人教A版 / 苏教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
  {
    code: 'BJ',
    name: '北京市',
    exam_region: '自主命题',
    exam_mode: '3+3',
    textbook_version: '人教B版 / 人教版',
    math_style: '',
    physics_style: '',
    chemistry_style: '',
    high_freq_topics: {},
  },
]

interface DownloadAsset {
  filename: string
  url: string
  size_bytes: number
  kind: 'installer' | 'portable' | string
  platform: string
  version: string
}

function formatDownloadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export default function WelcomeLanding({
  provinces,
  isNightLamp,
  onToggleTheme,
  serverHealth,
  onOpenServerSettings,
  onAuthenticated,
}: {
  provinces: ProvinceOut[]
  isNightLamp: boolean
  onToggleTheme: () => void
  serverHealth: ServerHealthInfo | null
  onOpenServerSettings: () => void
  onAuthenticated: (user: UserOut, token: string, isNewAccount: boolean) => void
}) {
  const feedback = useTactileFeedback()
  const [activeExhibit, setActiveExhibit] = useState(0)
  const [sheetMode, setSheetMode] = useState<'register' | 'login' | null>(null)
  const [registerStep, setRegisterStep] = useState<1 | 2>(1)

  // Registration & login state
  const [role, setRole] = useState<'student' | 'teacher'>('student')
  const [provinceCode, setProvinceCode] = useState('GD')
  const [grade, setGrade] = useState<string>('高三')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [guestBusy, setGuestBusy] = useState(false)
  const [error, setError] = useState('')
  const [downloads, setDownloads] = useState<DownloadAsset[]>([])
  const [downloadModalOpen, setDownloadModalOpen] = useState(false)

  const isDesktopClient =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { __ORRERY_DESKTOP_CLIENT__?: unknown }).__ORRERY_DESKTOP_CLIENT__ ||
        (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__,
    )

  useEffect(() => {
    if (isDesktopClient) return
    let cancelled = false
    api
      .get<{ items?: DownloadAsset[] }>('/api/downloads/manifest')
      .then(({ data }) => {
        if (!cancelled && Array.isArray(data?.items)) {
          setDownloads(data.items)
        }
      })
      .catch(() => {
        /* silently ignore when server does not host desktop installers */
      })
    return () => {
      cancelled = true
    }
  }, [isDesktopClient])

  const resolveDownloadHref = (item: DownloadAsset): string => {
    const base = getActiveBaseUrl()
    return base ? `${base}${item.url}` : item.url
  }

  const availableProvinces = provinces.length > 0 ? provinces : FALLBACK_PROVINCES

  useEffect(() => {
    if (!availableProvinces.some((p) => p.code === provinceCode) && availableProvinces[0]) {
      setProvinceCode(availableProvinces[0].code)
    }
  }, [availableProvinces, provinceCode])

  const provinceOptions = useMemo<SearchComboboxOption[]>(
    () =>
      availableProvinces.map((p) => ({
        value: p.code,
        label: p.name,
        group: p.exam_region || '全国考区',
        hint: p.exam_mode || '',
        keywords: [p.code, p.name, p.exam_region, p.exam_mode, p.textbook_version].filter(
          (x): x is string => Boolean(x),
        ),
      })),
    [availableProvinces],
  )

  const selectedProvince = useMemo(
    () => availableProvinces.find((p) => p.code === provinceCode) ?? availableProvinces[0],
    [availableProvinces, provinceCode],
  )

  const exhibit = EXHIBITS[activeExhibit] ?? EXHIBITS[0]
  const activeRemoteUrl = getActiveBaseUrl()
  const isCloudProd = serverHealth?.mode === 'production' || serverHealth?.database === 'postgresql'

  function openRegister() {
    feedback.click()
    setError('')
    setRegisterStep(1)
    setSheetMode('register')
  }

  function openLogin() {
    feedback.click()
    setError('')
    setSheetMode('login')
  }

  async function handleGuestEntry() {
    if (guestBusy || busy) return
    feedback.click()
    setError('')
    setGuestBusy(true)
    try {
      const { data } = await api.post<{ access_token: string; user: UserOut }>('/api/auth/guest', {
        province_code: provinceCode,
        grade,
      })
      onAuthenticated(data.user, data.access_token, true)
    } catch (err) {
      setError(errorMessage(err))
      setSheetMode('login')
    } finally {
      setGuestBusy(false)
    }
  }

  function selectExhibit(idx: number) {
    feedback.click()
    setActiveExhibit(idx)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError('')

    const cleanUser = username.trim()
    if (sheetMode === 'register') {
      if (cleanUser.length < 3 || cleanUser.length > 32) {
        setError('登录账号需要 3 至 32 位字符（例如 zhangsan 或 study_01）')
        return
      }
      if (!/^[a-zA-Z0-9_]+$/.test(cleanUser)) {
        setError('登录账号仅支持英文字母、数字和下划线，不能包含中文或空格（中文称呼请填在下方「你的名字或昵称」）')
        return
      }
      if (!displayName.trim()) {
        setError('请填写你的名字或昵称')
        return
      }
      if (password.length < 6) {
        setError('密码至少需要 6 位字符')
        return
      }
      if (password !== confirmPassword) {
        setError('两次输入的密码不一致，请核对')
        return
      }
    } else {
      if (!cleanUser || !password) {
        setError('请输入登录账号和密码')
        return
      }
    }

    setBusy(true)
    try {
      if (sheetMode === 'register') {
        const { data } = await api.post<{ access_token: string; user: UserOut }>('/api/auth/register', {
          username: cleanUser,
          password,
          display_name: displayName.trim(),
          role,
          province_code: provinceCode,
          grade: role === 'teacher' ? '高三' : grade,
        })
        setSheetMode(null)
        onAuthenticated(data.user, data.access_token, true)
      } else {
        const { data } = await api.post<{ access_token: string; user: UserOut }>('/api/auth/login', {
          username: cleanUser,
          password,
        })
        setSheetMode(null)
        onAuthenticated(data.user, data.access_token, false)
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="orrery-welcome" data-welcome-ready="true">
      {/* Top Minimalist Editorial Chrome */}
      <header className="orrery-welcome__header">
        <div className="orrery-welcome__brand">
          <BrandMark size={28} />
          <span className="orrery-welcome__wordmark">Orrery</span>
          <span className="orrery-welcome__mode-tag">
            {isCloudProd || activeRemoteUrl ? <Cloud size={12} /> : <HardDrive size={12} />}
            {isCloudProd || activeRemoteUrl ? '云端版' : '本机离线版'}
          </span>
        </div>

        <div className="orrery-welcome__nav-actions">
          {!isDesktopClient && downloads.length > 0 && (
            <button
              type="button"
              className="orrery-welcome__ghost-btn"
              onClick={() => {
                feedback.click()
                setDownloadModalOpen(true)
              }}
              aria-label="下载 Windows 桌面客户端"
              title="下载 Orrery Windows 64位桌面客户端"
            >
              <Download size={14} />
              <span className="hide-xs">下载桌面版</span>
            </button>
          )}

          <button
            type="button"
            className="orrery-welcome__ghost-btn"
            onClick={() => {
              feedback.click()
              onOpenServerSettings()
            }}
            aria-label={activeRemoteUrl ? '远程服务器设置' : '连接服务器'}
            title="切换本机便携库或连接班级云服务器"
          >
            <Server size={14} />
            <span className="hide-xs">{activeRemoteUrl ? '远程服务器' : '连接服务器'}</span>
          </button>

          <button
            type="button"
            className="orrery-welcome__ghost-btn orrery-welcome__icon-btn"
            onClick={onToggleTheme}
            aria-label={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
            title={isNightLamp ? '切换到浅色纸张' : '切换到深色护眼'}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={isNightLamp ? 'sun' : 'lamp'}
                initial={{ opacity: 0, rotate: -22, scale: 0.8 }}
                animate={{ opacity: 1, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, rotate: 22, scale: 0.8 }}
                transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                className="inline-flex"
              >
                {isNightLamp ? <Sun size={15} /> : <LampDesk size={15} />}
              </motion.span>
            </AnimatePresence>
          </button>

          <button
            type="button"
            className="orrery-welcome__ghost-btn"
            onClick={openLogin}
          >
            <LogIn size={14} />
            <span>登录</span>
          </button>
        </div>
      </header>

      {/* Full-Bleed High-Res Bespoke Orrery Editorial Art Stage */}
      <div className="orrery-welcome__art-stage" aria-hidden={false}>
        <div className="orrery-welcome__art-frame">
          <AnimatePresence mode="wait" initial={false}>
            <motion.img
              key={isNightLamp ? 'night' : 'paper'}
              src={isNightLamp ? '/art/welcome-night.jpg' : '/art/welcome-paper.jpg'}
              alt="Orrery 科学演示主视觉"
              className="orrery-welcome__art-img"
              initial={{ opacity: 0, scale: 1.015 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
            />
          </AnimatePresence>

          {/* 3 Interactive Museum-Plate Callout Pins directly anchored on the artwork */}
          {EXHIBITS.map((item, idx) => {
            const pos = isNightLamp ? item.nightPos : item.paperPos
            const isActive = idx === activeExhibit
            return (
              <button
                key={item.code}
                type="button"
                className={'orrery-welcome__pin' + (isActive ? ' is-active' : '')}
                style={{ left: pos.left, top: pos.top }}
                onClick={() => selectExhibit(idx)}
                aria-label={`导览 ${item.code}：${item.shortLabel}`}
                aria-pressed={isActive}
              >
                <span>{item.code}</span>
                {isActive && (
                  <motion.span
                    layoutId="orrery-pin-label"
                    className={
                      'orrery-welcome__pin-label' +
                      (pos.labelSide === 'left' ? ' is-left' : '')
                    }
                    initial={{ opacity: 0, x: pos.labelSide === 'left' ? 4 : -4 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                  >
                    {item.shortLabel}
                  </motion.span>
                )}
              </button>
            )
          })}
        </div>
        <div className="orrery-welcome__veil" aria-hidden="true" />
      </div>

      {/* Main Left Editorial Spine */}
      <main className="orrery-welcome__main">
        <motion.section
          className="orrery-welcome__spine"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.48, ease: [0.23, 1, 0.32, 1] }}
        >
          <h1 className="orrery-welcome__headline">
            哪一步卡住了？
            <br />
            拍下来，<span className="orrery-welcome__headline-accent">一步步弄懂</span>。
          </h1>

          <p className="orrery-welcome__lead">
            高中数理化答疑与互动演示工具，把笔记、课本和错题收在一起，按节奏复习巩固。
          </p>

          <div className="orrery-welcome__cta-row">
            <button
              type="button"
              className="orrery-welcome__primary-cta"
              onClick={openRegister}
            >
              <Sparkles size={16} />
              <span>开始使用</span>
              <ArrowRight size={15} />
            </button>

            <button
              type="button"
              className="orrery-welcome__secondary-cta"
              onClick={openLogin}
            >
              <span>登录</span>
            </button>

            {serverHealth?.allow_guest_login && (
              <button
                type="button"
                className="orrery-welcome__secondary-cta"
                disabled={guestBusy}
                onClick={() => void handleGuestEntry()}
              >
                <span>{guestBusy ? '正在进入…' : '免登录先体验'}</span>
              </button>
            )}
          </div>

          {/* Interactive Folio Exhibit Walkthrough (synced with pins 01 / 02 / 03) */}
          <div className="orrery-welcome__folio" role="region" aria-label="功能导览">
            <div className="orrery-welcome__folio-top">
              <div className="orrery-welcome__folio-tabs" role="tablist" aria-label="三步了解 Orrery">
                {EXHIBITS.map((item, idx) => (
                  <button
                    key={item.code}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeExhibit}
                    tabIndex={idx === activeExhibit ? 0 : -1}
                    onKeyDown={event => {
                      const count = EXHIBITS.length
                      const next = { ArrowLeft: (idx + count - 1) % count, ArrowRight: (idx + 1) % count,
                        Home: 0, End: count - 1 }[event.key]
                      if (next === undefined) return
                      event.preventDefault()
                      selectExhibit(next)
                      event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                    }}
                    className={'orrery-welcome__folio-tab' + (idx === activeExhibit ? ' is-active' : '')}
                    onClick={() => selectExhibit(idx)}
                  >
                    <span className="orrery-welcome__folio-num">{item.code}</span>
                    <span>{item.shortLabel}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="orrery-welcome__folio-next"
                onClick={() => selectExhibit((activeExhibit + 1) % EXHIBITS.length)}
              >
                <span>下一项</span>
                <ArrowRight size={13} />
              </button>
            </div>

            <AnimatePresence mode="wait">
              <motion.div
                key={exhibit.code}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              >
                <h2 className="orrery-welcome__folio-title">{exhibit.title}</h2>
                <p className="orrery-welcome__folio-desc">{exhibit.description}</p>
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.section>

        {/* Right column intentionally open to breathe over the brass Orrery sculpture */}
        <div aria-hidden="true" />
      </main>

      {/* Quiet Footer */}
      <footer className="orrery-welcome__footer">
        <span className="orrery-welcome__footer-note">
          <ShieldCheck size={14} />
          个人数据按账号独立保存，支持本机离线与班级云端切换
        </span>
      </footer>

      {/* Centered Editorial 2-Step Guided Onboarding & Login Modal */}
      <SpatialModal
        open={sheetMode !== null}
        onOpenChange={(open) => {
          if (!open) setSheetMode(null)
        }}
        size="sm"
        className="orrery-welcome__modal"
        title={
          sheetMode === 'login'
            ? '登录 Orrery'
            : registerStep === 1
              ? '选择身份和省份'
              : '创建账号'
        }
        description={
          sheetMode === 'login'
            ? '输入账号和密码继续学习。'
            : registerStep === 1
              ? '按省份考纲和年级准备你的学习内容。'
              : '设置账号密码，完成后直接进入。'
        }
      >
        {sheetMode === 'register' && registerStep === 1 ? (
          <div className="space-y-6">
            <div className="space-y-2.5">
              <label className="block text-[13.5px] font-medium text-[var(--ink-2)]">
                1. 请选择使用身份
              </label>
              <div className="orrery-role-grid">
                <button
                  type="button"
                  className={'orrery-role-card' + (role === 'student' ? ' is-selected' : '')}
                  onClick={() => {
                    feedback.click()
                    setRole('student')
                  }}
                >
                  <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                    <GraduationCap size={16} className="text-[var(--vermilion,var(--accent))]" />
                    <span>学生</span>
                  </div>
                  <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                    AI 分步讲解、互动演示、错题重做与每日复习
                  </p>
                </button>

                <button
                  type="button"
                  className={'orrery-role-card' + (role === 'teacher' ? ' is-selected' : '')}
                  onClick={() => {
                    feedback.click()
                    setRole('teacher')
                  }}
                >
                  <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                    <BookOpen size={16} className="text-[var(--teal,var(--emerald))]" />
                    <span>教师 / 教研</span>
                  </div>
                  <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                    创建班级与邀请码、上传校本资料试卷、查看班级薄弱点
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                id="welcome-province-label"
              >
                2. 选择高考省份 / 考区（支持搜索）
              </label>
              <SearchCombobox
                value={provinceCode}
                onChange={setProvinceCode}
                options={provinceOptions}
                ariaLabelledBy="welcome-province-label"
                placeholder="请选择高考省份…"
                searchPlaceholder="搜索省份、卷型（如：广东、浙江、新高考I卷）…"
                emptyText="未找到匹配考区"
              />
              {selectedProvince && (
                <p className="m-0 text-[13px] text-[var(--muted)]">
                  当前考区：{selectedProvince.name}
                  {selectedProvince.exam_region ? ` · ${selectedProvince.exam_region}` : ''}
                  {selectedProvince.exam_mode ? `（${selectedProvince.exam_mode}）` : ''}
                </p>
              )}
            </div>

            {role === 'student' && (
              <div className="space-y-2">
                <span className="block text-[13.5px] font-medium text-[var(--ink-2)]">
                  3. 当前年级
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {GRADES.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={
                        'h-10 rounded-[var(--radius-md)] border text-sm font-medium transition-colors cursor-pointer ' +
                        (grade === g
                          ? 'border-[var(--vermilion,var(--accent))] bg-[color-mix(in_srgb,var(--vermilion,#c85a32)_9%,var(--surface))] text-[var(--ink)]'
                          : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink-2)] hover:border-[var(--line-strong)]')
                      }
                      onClick={() => {
                        feedback.click()
                        setGrade(g)
                      }}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 space-y-3">
              <button
                type="button"
                className="orrery-welcome__primary-cta w-full"
                onClick={() => {
                  feedback.click()
                  setError('')
                  setRegisterStep(2)
                }}
              >
                <span>下一步</span>
                <ArrowRight size={15} />
              </button>

              <div className="flex items-center justify-between text-[13px] text-[var(--muted)] pt-1">
                <button
                  type="button"
                  className="bg-transparent border-0 p-0 text-[13px] text-[var(--ink-2)] underline underline-offset-4 cursor-pointer hover:text-[var(--ink)]"
                  onClick={() => {
                    setError('')
                    setSheetMode('login')
                  }}
                >
                  已有账号？直接登录
                </button>
                <button
                  type="button"
                  className="bg-transparent border-0 p-0 text-[13px] text-[var(--muted)] cursor-pointer hover:text-[var(--ink)]"
                  onClick={() => {
                    setSheetMode(null)
                    onOpenServerSettings()
                  }}
                >
                  切换远程 / 本机服务器
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            {sheetMode === 'register' && (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-[13px] text-[var(--ink-2)]">
                <span>
                  {role === 'teacher' ? '教师' : `学生 · ${grade}`} · {selectedProvince?.name || provinceCode}
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 bg-transparent border-0 p-0 text-[13px] text-[var(--vermilion,var(--accent))] cursor-pointer hover:underline"
                  onClick={() => {
                    setError('')
                    setRegisterStep(1)
                  }}
                >
                  <ArrowLeft size={13} />
                  修改
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-[13.5px] font-medium text-[var(--ink-2)]" htmlFor="welcome-username">
                登录账号（仅支持字母、数字、下划线）
              </label>
              <input
                id="welcome-username"
                className="field w-full"
                autoComplete="username"
                placeholder={
                  sheetMode === 'register'
                    ? '3~32 位英文/数字/下划线，如 zhangsan'
                    : '输入注册时的登录账号'
                }
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label className="block text-[13.5px] font-medium text-[var(--ink-2)]" htmlFor="welcome-displayname">
                  你的名字或昵称
                </label>
                <input
                  id="welcome-displayname"
                  className="field w-full"
                  placeholder={role === 'teacher' ? '例如：陈老师' : '例如：小远'}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-[13.5px] font-medium text-[var(--ink-2)]" htmlFor="welcome-password">
                登录密码
              </label>
              <input
                id="welcome-password"
                type="password"
                className="field w-full"
                autoComplete={sheetMode === 'register' ? 'new-password' : 'current-password'}
                placeholder={sheetMode === 'register' ? '至少 6 位字符' : '请输入密码'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label className="block text-[13.5px] font-medium text-[var(--ink-2)]" htmlFor="welcome-password-confirm">
                  确认密码
                </label>
                <input
                  id="welcome-password-confirm"
                  type="password"
                  className="field w-full"
                  autoComplete="new-password"
                  placeholder="再次输入密码"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-[var(--radius-sm)] border border-[var(--crimson)]/35 bg-[var(--crimson-soft)] px-3 py-2 text-[13px] text-[var(--crimson)]"
              >
                {error}
              </div>
            )}

            <div className="pt-2 space-y-3">
              <button
                type="submit"
                disabled={busy}
                className="orrery-welcome__primary-cta w-full disabled:opacity-60"
              >
                <span>
                  {busy
                    ? '正在处理…'
                    : sheetMode === 'register'
                      ? '完成注册并进入'
                      : '登录'}
                </span>
                {!busy && <ArrowRight size={15} />}
              </button>

              <div className="flex items-center justify-between text-[13px] text-[var(--muted)] pt-1">
                {sheetMode === 'register' ? (
                  <button
                    type="button"
                    className="bg-transparent border-0 p-0 text-[13px] text-[var(--ink-2)] underline underline-offset-4 cursor-pointer hover:text-[var(--ink)]"
                    onClick={() => {
                      setError('')
                      setSheetMode('login')
                    }}
                  >
                    已有账号？直接登录
                  </button>
                ) : (
                  <button
                    type="button"
                    className="bg-transparent border-0 p-0 text-[13px] text-[var(--ink-2)] underline underline-offset-4 cursor-pointer hover:text-[var(--ink)]"
                    onClick={() => {
                      setError('')
                      setRegisterStep(1)
                      setSheetMode('register')
                    }}
                  >
                    第一次使用？创建新账号
                  </button>
                )}

                <button
                  type="button"
                  className="bg-transparent border-0 p-0 text-[13px] text-[var(--muted)] cursor-pointer hover:text-[var(--ink)]"
                  onClick={() => {
                    setSheetMode(null)
                    onOpenServerSettings()
                  }}
                >
                  切换远程 / 本机服务器
                </button>
              </div>
            </div>
          </form>
        )}
      </SpatialModal>

      <SpatialModal
        open={downloadModalOpen}
        onOpenChange={(open) => setDownloadModalOpen(open)}
        size="sm"
        className="orrery-welcome__modal"
        title="下载 Orrery 桌面客户端"
        description="Windows 10 / 11（64位）原生客户端，无需安装 Python，安装后自动同步云端学习记录。"
      >
        <div className="space-y-3">
          {downloads.map((item) => {
            const isInstaller = item.kind === 'installer'
            return (
              <a
                key={item.filename}
                href={resolveDownloadHref(item)}
                download={item.filename}
                onClick={() => feedback.click()}
                className="flex items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--bg)] px-4 py-3.5 text-left no-underline transition-colors hover:border-[var(--ink-2)]"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]">
                    {isInstaller ? <MonitorDown size={18} /> : <Package size={18} />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <span>{isInstaller ? 'Windows 安装包（推荐）' : '绿色免安装便携版'}</span>
                      {isInstaller && (
                        <span className="rounded px-1.5 py-0.5 text-[12px] font-medium bg-[var(--vermilion-soft)] text-[var(--vermilion)]">
                          推荐
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[13px] text-[var(--muted)]">
                      {isInstaller
                        ? '免管理员权限，自动创建桌面与开始菜单快捷方式'
                        : '解压后直接双击 Orrery.exe 运行，U盘随身携带'}
                    </div>
                    <div className="mt-1 font-mono text-[12.5px] text-[var(--muted)] truncate">
                      {item.filename} · {formatDownloadSize(item.size_bytes)}
                    </div>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--ink)] px-3 py-1.5 text-[13px] font-medium text-[var(--surface)]">
                  <Download size={14} />
                  <span>下载</span>
                </span>
              </a>
            )
          })}

          <p className="m-0 pt-1 text-[13px] leading-relaxed text-[var(--muted)]">
            若 Windows SmartScreen 提示未知发布者，点击「更多信息」→「仍要运行」即可安装。
          </p>
        </div>
      </SpatialModal>
    </div>
  )
}
