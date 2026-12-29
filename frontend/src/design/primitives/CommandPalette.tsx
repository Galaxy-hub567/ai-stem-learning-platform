import { commandShortcut } from '../../platform'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Command } from 'cmdk'
import {
  BookOpen,
  Compass,
  FolderKanban,
  LampDesk,
  Layers,
  Network,
  Plus,
  Search,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useTactileFeedback } from '../feedback'

export interface CommandPaletteItem {
  id: string
  label: string
  description?: string
  group?: string
  icon?: React.ReactNode
  shortcut?: string[]
  keywords?: string[]
  badge?: string
  disabled?: boolean
  onSelect: () => void
}

export interface CommandPaletteProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** Listen globally for ⌘K / Ctrl+K (default true) */
  enableShortcut?: boolean
  /** Custom or additional command entries */
  items?: ReadonlyArray<CommandPaletteItem>
  /** When true (default), auto-injects built-in navigation/lamp/sound commands when handlers are supplied */
  includeDefaults?: boolean
  /** Navigation callback for built-in space commands (`/learn`, `/explore`, `/me`, etc.) */
  onNavigate?: (path: string) => void
  /** Quick action for starting a new study inquiry */
  onNewInquiry?: () => void
  /** Current theme name (`paper` / `light` / `night-lamp` / `aurora`) */
  theme?: string
  /** Toggle between Archival Cotton Paper and Night Study Lamp */
  onToggleTheme?: () => void
  /** Include the opt-in tactile sound toggle command (default true) */
  includeSoundToggle?: boolean
  placeholder?: string
  emptyMessage?: string
  className?: string
}

/**
 * Bilingual Chinese + English fuzzy score function for cmdk.
 * Supports direct Chinese substring matching, English prefix/substring,
 * and ordered subsequence matching across value + keywords.
 */
function bilingualCommandFilter(
  value: string,
  search: string,
  keywords?: string[],
): number {
  const q = search.trim().toLowerCase()
  if (!q) return 1

  const haystacks = [value, ...(keywords ?? [])]
    .map((s) => s.toLowerCase())
    .filter(Boolean)

  let best = 0
  for (const h of haystacks) {
    if (h === q) return 1
    if (h.startsWith(q)) {
      best = Math.max(best, 0.95)
      continue
    }
    const idx = h.indexOf(q)
    if (idx !== -1) {
      best = Math.max(best, 0.85 - Math.min(0.25, idx * 0.01))
      continue
    }
    // Ordered character subsequence match (useful for initials like "njyj" or "nl")
    let qi = 0
    for (let hi = 0; hi < h.length && qi < q.length; hi += 1) {
      if (h[hi] === q[qi]) qi += 1
    }
    if (qi === q.length) {
      best = Math.max(best, 0.48)
    }
  }
  return best
}

export function CommandPalette({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  enableShortcut = true,
  items = [],
  includeDefaults = true,
  onNavigate,
  onNewInquiry,
  theme = 'paper',
  onToggleTheme,
  includeSoundToggle = true,
  placeholder = '搜索页面、实验、主题或快捷操作…',
  emptyMessage = '未找到匹配的操作',
  className,
}: CommandPaletteProps): React.JSX.Element | null {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen

  const [search, setSearch] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const feedback = useTactileFeedback()

  const setOpen = useCallback(
    (next: boolean) => {
      if (next && !isOpen) {
        feedback.thunk()
      }
      if (!isControlled) {
        setUncontrolledOpen(next)
      }
      onOpenChange?.(next)
      if (!next) {
        setSearch('')
      }
    },
    [feedback, isControlled, isOpen, onOpenChange],
  )

  useEffect(() => {
    if (!enableShortcut || typeof window === 'undefined') return
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(!isOpen)
      } else if (event.key === 'Escape' && isOpen) {
        event.preventDefault()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [enableShortcut, isOpen, setOpen])

  useEffect(() => {
    if (!isOpen) return
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 20)
    return () => window.clearTimeout(timer)
  }, [isOpen])

  const isNightLamp = theme === 'night-lamp'

  const mergedItems = useMemo<CommandPaletteItem[]>(() => {
    const builtIn: CommandPaletteItem[] = []

    if (includeDefaults) {
      if (onNewInquiry) {
        builtIn.push({
          id: 'orrery-new-inquiry',
          group: '快捷操作',
          label: '新建提问',
          description: '开始一道新的数学、物理或化学问题',
          icon: <Plus size={15} strokeWidth={1.9} />,
          shortcut: ['N'],
          keywords: ['new', 'inquiry', 'ask', 'question', 'xinjian', 'tanjiu', '新建', '提问'],
          onSelect: onNewInquiry,
        })
      }

      if (onNavigate) {
        builtIn.push(
          {
            id: 'orrery-nav-learn',
            group: '主要页面',
            label: '学习',
            description: '分步讲解、拍照识题与互动演示',
            icon: <BookOpen size={15} strokeWidth={1.8} />,
            shortcut: ['G', 'L'],
            keywords: ['learn', 'study', 'desk', 'xuexi', '学习', '提问'],
            onSelect: () => onNavigate('/learn'),
          },
          {
            id: 'orrery-nav-explore',
            group: '主要页面',
            label: '探索 · 科学展馆',
            description: '浏览数学、物理、化学互动演示与公开作品',
            icon: <Compass size={15} strokeWidth={1.8} />,
            shortcut: ['G', 'E'],
            keywords: ['explore', 'gallery', 'science', 'tansuo', 'zhanguan', '探索', '展馆', '实验'],
            onSelect: () => onNavigate('/explore'),
          },
          {
            id: 'orrery-nav-me',
            group: '主要页面',
            label: '我的',
            description: '查看知识图谱、复习闪卡、错题本与笔记',
            icon: <FolderKanban size={15} strokeWidth={1.8} />,
            shortcut: ['G', 'M'],
            keywords: ['me', 'profile', 'archive', 'wode', '我的', '档案', '错题', '笔记'],
            onSelect: () => onNavigate('/me'),
          },
          {
            id: 'orrery-nav-graph',
            group: '主要页面',
            label: '知识图谱',
            description: '查看各科知识点关联与掌握度',
            icon: <Network size={15} strokeWidth={1.8} />,
            keywords: ['graph', 'constellation', 'map', 'xingtu', 'tupu', '星图', '图谱'],
            onSelect: () => onNavigate('/graph'),
          },
          {
            id: 'orrery-nav-flashcards',
            group: '主要页面',
            label: '复习闪卡',
            description: '巩固关键定理、化学平衡与物理模型记忆',
            icon: <Layers size={15} strokeWidth={1.8} />,
            keywords: ['flashcards', 'review', 'memory', 'shanka', '闪卡', '复习'],
            onSelect: () => onNavigate('/flashcards'),
          },
        )
      }

      if (onToggleTheme) {
        builtIn.push({
          id: 'orrery-toggle-theme',
          group: '外观与设置',
          label: isNightLamp ? '切换到浅色纸张' : '切换到深色护眼',
          description: isNightLamp
            ? '浅色暖纸底色，适合白天阅读'
            : '深色暖灯护眼配色，适合夜间学习',
          icon: isNightLamp ? (
            <Sun size={15} strokeWidth={1.8} />
          ) : (
            <LampDesk size={15} strokeWidth={1.8} />
          ),
          badge: isNightLamp ? '深色' : '浅色',
          keywords: ['theme', 'paper', 'night', 'lamp', 'dark', 'light', 'zhuti', 'yedu', '台灯', '夜间', '浅色', '纸张'],
          onSelect: onToggleTheme,
        })
      }

      if (includeSoundToggle) {
        builtIn.push({
          id: 'orrery-toggle-sound',
          group: '外观与设置',
          label: feedback.enabled ? '关闭按键音效' : '开启按键音效',
          description: '滑块刻度和按钮的轻触音效反馈',
          icon: feedback.enabled ? (
            <Volume2 size={15} strokeWidth={1.8} />
          ) : (
            <VolumeX size={15} strokeWidth={1.8} />
          ),
          badge: feedback.enabled ? '已开启' : '静音',
          keywords: ['sound', 'audio', 'tactile', 'mute', 'yinxiao', 'shengyin', '音效', '声音', '触感'],
          onSelect: () => feedback.toggleEnabled(),
        })
      }
    }

    // Deduplicate by id (custom items override defaults if same id)
    const customIds = new Set(items.map((item) => item.id))
    return [...items, ...builtIn.filter((item) => !customIds.has(item.id))]
  }, [
    feedback,
    includeDefaults,
    includeSoundToggle,
    isNightLamp,
    items,
    onNavigate,
    onNewInquiry,
    onToggleTheme,
  ])

  const grouped = useMemo(() => {
    const map = new Map<string, CommandPaletteItem[]>()
    for (const item of mergedItems) {
      const heading = item.group ?? '快捷指令'
      const list = map.get(heading) ?? []
      list.push(item)
      map.set(heading, list)
    }
    return Array.from(map.entries())
  }, [mergedItems])

  const runItem = useCallback(
    (item: CommandPaletteItem) => {
      if (item.disabled) return
      feedback.click()
      setOpen(false)
      item.onSelect()
    },
    [feedback, setOpen],
  )

  if (typeof document === 'undefined') {
    return null
  }

  return createPortal(
    isOpen ? (
      <>
        <div
          className="orrery-cmdk-backdrop"
          onClick={() => setOpen(false)}
        />
        <div className="orrery-cmdk-shell" role="dialog" aria-modal="true" aria-label="快捷指令面板">
          <div className={['orrery-cmdk', className].filter(Boolean).join(' ')}>
              <Command
                label="Orrery 快捷指令面板"
                filter={bilingualCommandFilter}
                loop
              >
                <div className="orrery-cmdk__input-wrap">
                  <Search
                    size={16}
                    strokeWidth={1.9}
                    className="orrery-cmdk__search-icon"
                    aria-hidden="true"
                  />
                  <Command.Input
                    ref={inputRef}
                    value={search}
                    onValueChange={setSearch}
                    placeholder={placeholder}
                    className="orrery-cmdk__input"
                  />
                  <kbd className="orrery-kbd">ESC</kbd>
                </div>

                <Command.List className="orrery-cmdk__list">
                  <Command.Empty className="orrery-cmdk__empty">
                    {emptyMessage}
                  </Command.Empty>

                  {grouped.map(([heading, groupItems], groupIdx) => (
                    <React.Fragment key={heading}>
                      {groupIdx > 0 && <Command.Separator />}
                      <Command.Group heading={heading}>
                        {groupItems.map((item) => (
                          <Command.Item
                            key={item.id}
                            value={`${item.label} ${item.description ?? ''}`}
                            keywords={item.keywords}
                            disabled={item.disabled}
                            onSelect={() => runItem(item)}
                            className="orrery-cmdk__item"
                          >
                            <div className="orrery-cmdk__item-main">
                              <span className="orrery-cmdk__item-icon" aria-hidden="true">
                                {item.icon ?? <Sparkles size={14} strokeWidth={1.8} />}
                              </span>
                              <div className="orrery-cmdk__item-text">
                                <span className="orrery-cmdk__item-label">
                                  {item.label}
                                </span>
                                {item.description && (
                                  <span className="orrery-cmdk__item-desc">
                                    {item.description}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="orrery-cmdk__item-meta">
                              {item.badge && (
                                <span className="orrery-cmdk__badge">
                                  {item.badge}
                                </span>
                              )}
                              {item.shortcut?.map((key, idx) => (
                                <kbd key={idx} className="orrery-kbd">
                                  {key}
                                </kbd>
                              ))}
                            </div>
                          </Command.Item>
                        ))}
                      </Command.Group>
                    </React.Fragment>
                  ))}
                </Command.List>

                <div className="orrery-cmdk__footer">
                  <span className="orrery-section-num">Orrery</span>
                  <div className="orrery-cmdk__footer-hints">
                    <span className="orrery-cmdk__footer-hint">
                      <kbd className="orrery-kbd">↑↓</kbd> 选择
                    </span>
                    <span className="orrery-cmdk__footer-hint">
                      <kbd className="orrery-kbd">↵</kbd> 执行
                    </span>
                    <span className="orrery-cmdk__footer-hint">
                      <kbd className="orrery-kbd">{commandShortcut}</kbd> 唤起
                    </span>
                  </div>
                </div>
              </Command>
            </div>
          </div>
        </>
      ) : null,
    document.body,
  )
}
