import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Cloud,
  GraduationCap,
  HardDrive,
  LampDesk,
  LogIn,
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
    shortLabel: '提问与推演',
    title: '一题一境，交互仿真与严谨板书同步生成',
    description:
      '输入任何高中数学、物理或化学问题，或直接 Ctrl+V 粘贴试卷截图——支持接入你自己的 GPT、Gemini 或国产模型，实时推导步骤并生成可调节参数的动态实验模型。',
    paperPos: { left: '53.5%', top: '28%', labelSide: 'left' as const },
    nightPos: { left: '56%', top: '16%', labelSide: 'left' as const },
  },
  {
    id: 1,
    code: '02',
    shortLabel: '析理与考纲',
    title: '对齐全国 31 省新高考考纲，整本课本随心导入',
    description:
      '按你所在的省份与年级精准匹配考纲与教材版本，不限体积上传整本课本 PDF、复习讲义与大试卷，自动拆题 OCR 并串联对应章节知识点。',
    paperPos: { left: '78.5%', top: '81%', labelSide: 'left' as const },
    nightPos: { left: '79%', top: '79%', labelSide: 'left' as const },
  },
  {
    id: 2,
    code: '03',
    shortLabel: '归档与记忆',
    title: '专属个人数据库与 FSRS-5 科学遗忘曲线',
    description:
      '所有笔记、错题重做轨迹与个人资料均归属于你的独立账号，按 FSRS-5 记忆算法安排每日复习；既可本机离线便携保存，也能随时连入班级云端多人同步。',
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
  const [error, setError] = useState('')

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
      if (cleanUser.length < 2) {
        setError('登录账号至少需要 2 个字符（建议使用英文或拼音，便于多设备登录）')
        return
      }
      if (!displayName.trim()) {
        setError('请填写你在书房里的称呼或姓名')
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
            {isCloudProd || activeRemoteUrl ? <Cloud size={11} /> : <HardDrive size={11} />}
            {isCloudProd || activeRemoteUrl ? '云端多人版' : '本机便携书房'}
          </span>
        </div>

        <div className="orrery-welcome__nav-actions">
          <button
            type="button"
            className="orrery-welcome__ghost-btn"
            onClick={() => {
              feedback.click()
              onOpenServerSettings()
            }}
            title="切换本机便携库或连接班级云服务器"
          >
            <Server size={14} />
            <span className="hide-xs">{activeRemoteUrl ? '远程服务器' : '连接服务器'}</span>
          </button>

          <button
            type="button"
            className="orrery-welcome__ghost-btn orrery-welcome__icon-btn"
            onClick={onToggleTheme}
            aria-label={isNightLamp ? '切换至棉纸白昼' : '点亮夜读台灯'}
            title={isNightLamp ? '切换至棉纸白昼' : '点亮夜读台灯'}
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
              alt="Orrery 科学星盘与光学棱镜典藏主视觉"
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
          <div className="orrery-welcome__eyebrow">§ High School STEM Studio</div>

          <h1 className="orrery-welcome__headline">
            一页静纸，
            <br />
            推演<span className="orrery-welcome__headline-accent">万物数理</span>。
          </h1>

          <p className="orrery-welcome__lead">
            面向高中数学、物理与化学的个人科学书房。从零开始沉淀你的笔记、课本与错题，让实时动态仿真与 FSRS-5 复习节律陪伴每一次顿悟。
          </p>

          <div className="orrery-welcome__cta-row">
            <button
              type="button"
              className="orrery-welcome__primary-cta"
              onClick={openRegister}
            >
              <Sparkles size={16} />
              <span>开启我的书房</span>
              <ArrowRight size={15} />
            </button>

            <button
              type="button"
              className="orrery-welcome__secondary-cta"
              onClick={openLogin}
            >
              <span>已有账号登录</span>
            </button>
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
                <span>下一览</span>
                <ArrowRight size={12} />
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

      {/* Quiet Colophon Footer */}
      <footer className="orrery-welcome__footer">
        <span className="orrery-welcome__footer-note">
          <ShieldCheck size={13} />
          纯净零预置数据 · 每位同学与教师的数据按独立账号严格隔离
        </span>
        <span>
          点按画中 <strong className="font-mono text-[var(--ink-2)]">01 · 02 · 03</strong> 编号可浏览核心体验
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
        sectionMarker={
          sheetMode === 'login'
            ? '§ 回到书房'
            : `§ 引导设置 · 第 ${registerStep} / 2 步`
        }
        title={
          sheetMode === 'login'
            ? '登录你的 Orrery 账号'
            : registerStep === 1
              ? '定制你的身份与考区'
              : '创建专属账号'
        }
        description={
          sheetMode === 'login'
            ? '输入用户名和密码，恢复你的个人知识库、笔记与复习进度。'
            : registerStep === 1
              ? '我们会按你所在的省份考纲与身份，为你准备好干净的专属学习空间。'
              : '账号密码仅用于保护你的个人学习记录，注册完成即刻进入书房。'
        }
      >
        {sheetMode === 'register' && registerStep === 1 ? (
          <div className="space-y-6">
            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-[var(--ink-2)]">
                1. 请选择你的使用身份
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
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                    <GraduationCap size={16} className="text-[var(--vermilion,var(--accent))]" />
                    <span>学生</span>
                  </div>
                  <p className="m-0 text-xs leading-relaxed text-[var(--muted)]">
                    AI 实时推演讲堂、个人知识库、错题重做与 FSRS-5 每日记忆卡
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
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                    <BookOpen size={16} className="text-[var(--teal,var(--emerald))]" />
                    <span>教师 / 教研</span>
                  </div>
                  <p className="m-0 text-xs leading-relaxed text-[var(--muted)]">
                    创建班级与邀请码、上传校本资料试卷、查看班级薄弱点热力图
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label
                className="block text-xs font-medium text-[var(--ink-2)]"
                id="welcome-province-label"
              >
                2. 选择所在高考省份 / 考区（支持搜索）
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
                <p className="m-0 text-xs text-[var(--muted)]">
                  当前考区：{selectedProvince.name}
                  {selectedProvince.exam_region ? ` · ${selectedProvince.exam_region}` : ''}
                  {selectedProvince.exam_mode ? `（${selectedProvince.exam_mode}）` : ''}
                </p>
              )}
            </div>

            {role === 'student' && (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[var(--ink-2)]">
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
                <span>下一步 · 创建登录账号</span>
                <ArrowRight size={15} />
              </button>

              <div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1">
                <button
                  type="button"
                  className="bg-transparent border-0 p-0 text-xs text-[var(--ink-2)] underline underline-offset-4 cursor-pointer hover:text-[var(--ink)]"
                  onClick={() => {
                    setError('')
                    setSheetMode('login')
                  }}
                >
                  已有账号？直接登录
                </button>
                <button
                  type="button"
                  className="bg-transparent border-0 p-0 text-xs text-[var(--muted)] cursor-pointer hover:text-[var(--ink)]"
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
          <form className="space-y-4" onSubmit={handleSubmit}>
            {sheetMode === 'register' && (
              <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--ink-2)]">
                <span>
                  {role === 'teacher' ? '教师' : `学生 · ${grade}`} · {selectedProvince?.name || provinceCode}
                </span>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 bg-transparent border-0 p-0 text-xs text-[var(--vermilion,var(--accent))] cursor-pointer hover:underline"
                  onClick={() => {
                    setError('')
                    setRegisterStep(1)
                  }}
                >
                  <ArrowLeft size={12} />
                  修改
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[var(--ink-2)]" htmlFor="welcome-username">
                登录账号（用户名）
              </label>
              <input
                id="welcome-username"
                className="field w-full"
                autoComplete="username"
                placeholder="例如：zhangsan 或 my_study_01"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>

            {sheetMode === 'register' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--ink-2)]" htmlFor="welcome-displayname">
                  你的名字 / 书房称呼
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
              <label className="block text-xs font-medium text-[var(--ink-2)]" htmlFor="welcome-password">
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
                <label className="block text-xs font-medium text-[var(--ink-2)]" htmlFor="welcome-password-confirm">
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
                className="rounded-[var(--radius-sm)] border border-[var(--crimson)]/35 bg-[var(--crimson-soft)] px-3 py-2 text-xs text-[var(--crimson)]"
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
                      ? '完成创建并进入书房'
                      : '登录并进入书房'}
                </span>
                {!busy && <ArrowRight size={15} />}
              </button>

              <div className="flex items-center justify-between text-xs text-[var(--muted)] pt-1">
                {sheetMode === 'register' ? (
                  <button
                    type="button"
                    className="bg-transparent border-0 p-0 text-xs text-[var(--ink-2)] underline underline-offset-4 cursor-pointer hover:text-[var(--ink)]"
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
                    className="bg-transparent border-0 p-0 text-xs text-[var(--ink-2)] underline underline-offset-4 cursor-pointer hover:text-[var(--ink)]"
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
                  className="bg-transparent border-0 p-0 text-xs text-[var(--muted)] cursor-pointer hover:text-[var(--ink)]"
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
    </div>
  )
}
