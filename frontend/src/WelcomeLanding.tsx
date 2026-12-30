import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ChemistryEquilibriumSpecimen, MathDerivativeSpecimen, PhysicsProjectileSpecimen } from './Experiments'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  GraduationCap,
  HardDrive,
  Moon,
  MonitorDown,
  Orbit,
  Package,
  Server,
  Sigma,
  ArrowUpRight,
  Sun,
} from 'lucide-react'
import {
  api,
  errorMessage,
  getActiveBaseUrl,
  type ServerHealthInfo,
} from './api'
import { SubjectPrint } from './design/OrreryPlate'
import { SciencePlate } from './design/SciencePlate'
import BrandMark from './BrandMark'
import {
  SearchCombobox,
  SpatialModal,
  useTactileFeedback,
  type SearchComboboxOption,
} from './design'
import type { ProvinceOut, UserOut } from './types'
import './welcome.css'

type SpecimenId = 'math' | 'physics' | 'chemistry'

interface SpecimenMeta {
  id: SpecimenId
  code: string
  subject: string
  shortTitle: string
  topic: string
  accent: 'math' | 'physics' | 'chemistry'
}

const SPECIMENS: readonly SpecimenMeta[] = [
  {
    id: 'math',
    code: '01',
    subject: '数学',
    shortTitle: '导数含参单调性',
    topic: '选必二 · 导数与极值',
    accent: 'math',
  },
  {
    id: 'physics',
    code: '02',
    subject: '物理',
    shortTitle: '斜抛与矢量分解',
    topic: '必修二 · 抛体运动',
    accent: 'physics',
  },
  {
    id: 'chemistry',
    code: '03',
    subject: '化学',
    shortTitle: '合成氨平衡移动',
    topic: '选必一 · 化学平衡',
    accent: 'chemistry',
  },
] as const

const QUESTIONS = {
  math: '改变参数，函数的极值点会怎样移动？',
  physics: '用相同的初速度，怎样才能抛得更远？',
  chemistry: '恒温压缩容器，合成氨的平衡向哪边移动？',
}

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

function formatProvinceSummary(p: ProvinceOut): string {
  const parts = [p.name]
  if (p.exam_region && !p.name.includes(p.exam_region)) parts.push(p.exam_region)
  if (p.exam_mode) parts.push(p.exam_mode)
  return parts.join(' · ')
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
  onAuthenticated: (user: UserOut, token: string) => void
}) {
  const feedback = useTactileFeedback()
  const [demoOpen, setDemoOpen] = useState(false)
  const [activeSpecimen, setActiveSpecimen] = useState<SpecimenId>('math')
  const [mathParamA, setMathParamA] = useState(1.0)
  const [physicsAngle, setPhysicsAngle] = useState(45)
  const [chemPressure, setChemPressure] = useState(35)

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
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [guestBusy, setGuestBusy] = useState(false)
  const [error, setError] = useState('')
  const [downloads, setDownloads] = useState<DownloadAsset[]>([])
  const [downloadModalOpen, setDownloadModalOpen] = useState(false)

  const usernameInputRef = useRef<HTMLInputElement | null>(null)
  const tabRefs = useRef<Record<SpecimenId, HTMLButtonElement | null>>({
    math: null,
    physics: null,
    chemistry: null,
  })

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

  // Auto-focus username input when entering login or register step 2 for keyboard flow
  useEffect(() => {
    if (sheetMode === 'login' || (sheetMode === 'register' && registerStep === 2)) {
      const raf = window.requestAnimationFrame(() => {
        usernameInputRef.current?.focus({ preventScroll: true })
      })
      return () => window.cancelAnimationFrame(raf)
    }
  }, [sheetMode, registerStep])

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

  const currentSpecimen =
    SPECIMENS.find((item) => item.id === activeSpecimen) ?? SPECIMENS[0]
  const activeRemoteUrl = getActiveBaseUrl()
  const isCloudProd = serverHealth?.mode === 'production' || serverHealth?.database === 'postgresql'
  const isRemoteOrCloud = Boolean(isCloudProd || activeRemoteUrl)
  const icpNumber = typeof document !== 'undefined' && document.querySelector<HTMLMetaElement>('meta[name="orrery-icp"]')?.content
  const siteName = icpNumber && document.querySelector<HTMLMetaElement>('meta[name="orrery-site"]')?.content

  function openRegister() {
    feedback.click()
    setError('')
    setShowPassword(false)
    setRegisterStep(1)
    setSheetMode('register')
  }

  function openLogin() {
    feedback.click()
    setError('')
    setShowPassword(false)
    setSheetMode('login')
  }

  function selectSpecimen(id: SpecimenId) {
    if (id !== activeSpecimen) {
      feedback.click()
      setActiveSpecimen(id)
    }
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
      onAuthenticated(data.user, data.access_token)
    } catch (err) {
      setError(errorMessage(err))
      setSheetMode('login')
    } finally {
      setGuestBusy(false)
    }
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
        setError(
          '登录账号仅支持英文字母、数字和下划线，不能包含中文或空格（中文称呼请填在下方「你的名字或昵称」）',
        )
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
        const { data } = await api.post<{ access_token: string; user: UserOut }>(
          '/api/auth/register',
          {
            username: cleanUser,
            password,
            display_name: displayName.trim(),
            role,
            province_code: provinceCode,
            grade: role === 'teacher' ? '高三' : grade,
          },
        )
        setSheetMode(null)
        onAuthenticated(data.user, data.access_token)
      } else {
        const { data } = await api.post<{ access_token: string; user: UserOut }>(
          '/api/auth/login',
          {
            username: cleanUser,
            password,
          },
        )
        setSheetMode(null)
        onAuthenticated(data.user, data.access_token)
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="orrery-welcome" data-welcome-ready="true">
      <a href="#welcome-main-content" className="orrery-welcome__skip">
        跳至主要内容
      </a>

      <header className="edition-nav">
        <div className="edition-logo"><BrandMark size={29} />Orrery</div>
        <nav aria-label="产品导航">
          <a href="#experiments">互动实验</a>
          <a href="#guide">学习方式</a>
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
              <Download size={15} aria-hidden="true" />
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
            <Server size={15} aria-hidden="true" />
            <span className="hide-xs">{activeRemoteUrl ? '远程服务器' : '连接服务器'}</span>
          </button>

        </nav>
        <div className="edition-actions">
          <button type="button" className="edition-theme" onClick={onToggleTheme}
            aria-label={isNightLamp ? '切换到浅色模式' : '切换到深色模式'}
            title={isNightLamp ? '切换到浅色模式' : '切换到深色模式'}>
            {isNightLamp ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button type="button" onClick={openLogin}>登录</button>
          <button type="button" className="edition-signup" onClick={openRegister}>注册</button>
        </div>
      </header>
      <main id="welcome-main-content" className="edition-page" tabIndex={-1}>
        <section className="edition-hero">
          <div className="edition-intro">
            <h1>把公式变成<br />看得见的实验<span className="print-stop">。</span></h1>
            <p>拍下没看懂的题，跟着图解一步步推导。<br className="edition-break" />拖动图中的参数，亲手验证你的猜想。</p>
            <div className="edition-buttons">
              <button type="button" className="orrery-welcome__primary-cta" onClick={openRegister}>
                开始使用 <ArrowRight size={18} />
              </button>
              {serverHealth?.allow_guest_login ? (
                <button className="edition-guest" type="button" disabled={guestBusy} onClick={() => void handleGuestEntry()}>
                  {guestBusy ? '正在进入…' : '免登录先体验'}<ArrowUpRight size={16} />
                </button>
              ) : <a className="edition-guest" href="#experiments">试做实验 <ArrowUpRight size={16} /></a>}
            </div>
          </div>
          <SciencePlate />
        </section>
        <section id="experiments" className="edition-experiments" aria-labelledby="experiments-title">
          <div className="edition-heading">
            <h2 id="experiments-title">互动实验</h2>
            <span>选一门学科，直接动手试试</span>
          </div>
          <div className="edition-catalog">
            {SPECIMENS.map(item => (
              <button type="button" key={item.id} className="edition-subject" aria-haspopup="dialog"
                onClick={() => { selectSpecimen(item.id); setDemoOpen(true) }}>
                <div className="print-field"><SubjectPrint subject={item.id} /></div>
                <span className="edition-subject-index">{item.subject}　/　{item.topic.split(' · ')[0]}</span>
                <span className="edition-name">{item.shortTitle}<ArrowUpRight size={25} strokeWidth={1.6} /></span>
                <span className="edition-question">{QUESTIONS[item.id]}</span>
              </button>
            ))}
          </div>
        </section>
        <section id="guide" className="edition-guide">
          <h2>学习方式</h2>
          <div>
            <h3>学生如何开始？</h3>
            <p>上传题目照片，或直接输入问题。在课堂中追问每一步，把关键推导存成笔记。</p>
          </div>
          <div>
            <h3>教师如何备课？</h3>
            <p>导入自己的讲义，围绕考点出卷。查看全班的易错题，再安排一次有针对性的练习。</p>
          </div>
        </section>
        <footer className="edition-footer">
          <span><BrandMark size={20} />{siteName || 'Orrery'}</span>
          {icpNumber && (
            <a className="edition-filing" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
              {icpNumber}
            </a>
          )}
          <button type="button" onClick={onOpenServerSettings}>
            {isRemoteOrCloud ? <Cloud size={15} /> : <HardDrive size={15} />}
            {isRemoteOrCloud ? '班级云端' : '本机离线版'} <ArrowUpRight size={14} />
          </button>
        </footer>
      </main>
      <SpatialModal open={demoOpen} onOpenChange={setDemoOpen} size="lg" title={QUESTIONS[activeSpecimen]}
        className="experiment-modal" bodyClassName="experiment-body">
        <section className="orrery-specimen" aria-label="高中数理化互动教学演示">
          <div className="orrery-specimen__header">
            <div className="orrery-specimen__meta">
              <span className="orrery-specimen__kicker">互动演示台</span>
              <span className="orrery-specimen__topic">{currentSpecimen.topic}</span>
            </div>

            <div
              className="orrery-specimen__tabs"
              role="tablist"
              aria-label="切换数理化教学演示"
            >
              {SPECIMENS.map((item, idx) => {
                const isSelected = item.id === activeSpecimen
                const Icon =
                  item.id === 'math'
                    ? Sigma
                    : item.id === 'physics'
                      ? Orbit
                      : FlaskConical
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      tabRefs.current[item.id] = el
                    }}
                    id={`welcome-tab-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`welcome-panel-${item.id}`}
                    tabIndex={isSelected ? 0 : -1}
                    className={
                      `orrery-specimen__tab is-${item.accent}` +
                      (isSelected ? ' is-active' : '')
                    }
                    onClick={() => selectSpecimen(item.id)}
                    onKeyDown={(event) => {
                      const count = SPECIMENS.length
                      const nextIdx = {
                        ArrowLeft: (idx + count - 1) % count,
                        ArrowRight: (idx + 1) % count,
                        Home: 0,
                        End: count - 1,
                      }[event.key]
                      if (nextIdx === undefined) return
                      event.preventDefault()
                      const nextItem = SPECIMENS[nextIdx]!
                      selectSpecimen(nextItem.id)
                      tabRefs.current[nextItem.id]?.focus()
                    }}
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>{item.subject}</span>
                    <span className="orrery-specimen__tab-sub">{item.shortTitle}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div
            id={`welcome-panel-${activeSpecimen}`}
            role="tabpanel"
            aria-labelledby={`welcome-tab-${activeSpecimen}`}
            className="orrery-specimen__panel"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeSpecimen}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              >
                {activeSpecimen === 'math' && (
                  <MathDerivativeSpecimen
                    paramA={mathParamA}
                    onChangeA={setMathParamA}
                  />
                )}
                {activeSpecimen === 'physics' && (
                  <PhysicsProjectileSpecimen
                    angleDeg={physicsAngle}
                    onChangeAngle={setPhysicsAngle}
                  />
                )}
                {activeSpecimen === 'chemistry' && (
                  <ChemistryEquilibriumSpecimen
                    pressureMpa={chemPressure}
                    onChangePressure={setChemPressure}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>
      </SpatialModal>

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
        {sheetMode === 'register' && (
          <div className="orrery-step-bar" aria-label={`注册进度：第 ${registerStep} 步，共 2 步`}>
            <span className={'orrery-step-pill' + (registerStep === 1 ? ' is-current' : ' is-done')}>
              {registerStep > 1 ? <Check size={12} aria-hidden="true" /> : '1'}
              <span>身份与考区</span>
            </span>
            <span className="orrery-step-line" aria-hidden="true" />
            <span className={'orrery-step-pill' + (registerStep === 2 ? ' is-current' : '')}>
              <span>2</span>
              <span>设置账号</span>
            </span>
          </div>
        )}

        {sheetMode === 'register' && registerStep === 1 ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <span
                id="welcome-role-label"
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
              >
                1. 请选择使用身份
              </span>
              <div
                className="orrery-role-grid"
                role="radiogroup"
                aria-labelledby="welcome-role-label"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={role === 'student'}
                  className={'orrery-role-card' + (role === 'student' ? ' is-selected' : '')}
                  onClick={() => {
                    feedback.click()
                    setRole('student')
                  }}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <GraduationCap size={16} className="text-[var(--vermilion,var(--accent))]" aria-hidden="true" />
                      <span>学生</span>
                    </span>
                    {role === 'student' && (
                      <Check size={15} className="text-[var(--vermilion,var(--accent))]" aria-hidden="true" />
                    )}
                  </div>
                  <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                    分步讲解、互动演示、错题重做与每日复习
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={role === 'teacher'}
                  className={'orrery-role-card' + (role === 'teacher' ? ' is-selected' : '')}
                  onClick={() => {
                    feedback.click()
                    setRole('teacher')
                  }}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <BookOpen size={16} className="text-[var(--teal,var(--emerald))]" aria-hidden="true" />
                      <span>教师 / 教研</span>
                    </span>
                    {role === 'teacher' && (
                      <Check size={15} className="text-[var(--teal,var(--emerald))]" aria-hidden="true" />
                    )}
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
                <p className="m-0 text-[13px] leading-relaxed text-[var(--muted)]">
                  当前考区：{formatProvinceSummary(selectedProvince)}
                </p>
              )}
            </div>

            {role === 'student' && (
              <div className="space-y-2">
                <span
                  id="welcome-grade-label"
                  className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                >
                  3. 当前年级
                </span>
                <div
                  className="grid grid-cols-3 gap-2"
                  role="radiogroup"
                  aria-labelledby="welcome-grade-label"
                >
                  {GRADES.map((g) => (
                    <button
                      key={g}
                      type="button"
                      role="radio"
                      aria-checked={grade === g}
                      className={
                        'orrery-grade-btn' + (grade === g ? ' is-selected' : '')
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

            <div className="pt-1 space-y-2">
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
                <ArrowRight size={15} aria-hidden="true" />
              </button>

              <div className="orrery-modal-links">
                <button
                  type="button"
                  className="orrery-modal-link is-underline"
                  onClick={() => {
                    setError('')
                    setSheetMode('login')
                  }}
                >
                  已有账号？直接登录
                </button>
                <button
                  type="button"
                  className="orrery-modal-link"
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
                  {role === 'teacher' ? '教师' : `学生 · ${grade}`} ·{' '}
                  {selectedProvince?.name || provinceCode}
                </span>
                <button
                  type="button"
                  className="orrery-modal-inline-btn"
                  onClick={() => {
                    setError('')
                    setRegisterStep(1)
                  }}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                  <span>修改</span>
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                htmlFor="welcome-username"
              >
                登录账号（仅支持字母、数字、下划线）
              </label>
              <input
                ref={usernameInputRef}
                id="welcome-username"
                className="field w-full orrery-welcome__input"
                autoComplete="username"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'welcome-form-error' : undefined}
                placeholder={
                  sheetMode === 'register'
                    ? '3~32 位英文/数字/下划线，如 zhangsan'
                    : '输入注册时的登录账号'
                }
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                  if (error) setError('')
                }}
                required
              />
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label
                  className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                  htmlFor="welcome-displayname"
                >
                  你的名字或昵称
                </label>
                <input
                  id="welcome-displayname"
                  className="field w-full orrery-welcome__input"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'welcome-form-error' : undefined}
                  placeholder={role === 'teacher' ? '例如：陈老师' : '例如：小远'}
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value)
                    if (error) setError('')
                  }}
                  required
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                htmlFor="welcome-password"
              >
                登录密码
              </label>
              <div className="orrery-password-wrap">
                <input
                  id="welcome-password"
                  type={showPassword ? 'text' : 'password'}
                  className="field w-full orrery-welcome__input orrery-password-input"
                  autoComplete={sheetMode === 'register' ? 'new-password' : 'current-password'}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'welcome-form-error' : undefined}
                  placeholder={sheetMode === 'register' ? '至少 6 位字符' : '请输入密码'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (error) setError('')
                  }}
                  required
                />
                <button
                  type="button"
                  className="orrery-password-toggle"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label
                  className="block text-[13.5px] font-medium text-[var(--ink-2)]"
                  htmlFor="welcome-password-confirm"
                >
                  确认密码
                </label>
                <input
                  id="welcome-password-confirm"
                  type={showPassword ? 'text' : 'password'}
                  className="field w-full orrery-welcome__input"
                  autoComplete="new-password"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'welcome-form-error' : undefined}
                  placeholder="再次输入密码"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value)
                    if (error) setError('')
                  }}
                  required
                />
              </div>
            )}

            {error && (
              <div
                id="welcome-form-error"
                role="alert"
                className="rounded-[var(--radius-sm)] border border-[var(--crimson)]/35 bg-[var(--crimson-soft)] px-3 py-2 text-[13px] leading-relaxed text-[var(--crimson)]"
              >
                {error}
              </div>
            )}

            <div className="pt-1 space-y-2">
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
                {!busy && <ArrowRight size={15} aria-hidden="true" />}
              </button>

              <div className="orrery-modal-links">
                {sheetMode === 'register' ? (
                  <button
                    type="button"
                    className="orrery-modal-link is-underline"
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
                    className="orrery-modal-link is-underline"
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
                  className="orrery-modal-link"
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
                className="orrery-download-card"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]">
                    {isInstaller ? (
                      <MonitorDown size={18} aria-hidden="true" />
                    ) : (
                      <Package size={18} aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[var(--ink)]">
                      <span>{isInstaller ? 'Windows 安装包（推荐）' : '绿色免安装便携版'}</span>
                      {isInstaller && (
                        <span className="rounded px-1.5 py-0.5 text-[12px] font-medium bg-[var(--vermilion-soft)] text-[var(--vermilion-text,var(--vermilion))]">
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
                <span className="orrery-download-card__action">
                  <Download size={14} aria-hidden="true" />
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
