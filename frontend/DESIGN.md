# Orrery v5 Design System & Architecture Specification

> Locked via Grill-Me + Joint Gemini × GPT-6.3-Astra Audit + Live Sandbox Benchmarks.
> Every component, page, and interactive instrument MUST obey this specification.

## 1. Visual World: Mathematician's Private Study (Style C)

- **Primary World (`paper`, default)**: Archival cotton paper (`#F6F1E7`) with subtle drafting-paper micro-texture, warm ivory elevated folio (`#FCF9F2`), recessed copperplate paper (`#EFE8D9`), hairline ink dividers (`#DFD7C5`), deep carbon-ink typography (`#1B1A17`), and warm sepia marginalia (`#7B7263`).
- **Secondary Reading World (`night-lamp`, 夜读台灯)**: Warm obsidian desk (`#161513`), lamp-lit folio (`#1E1C19`), recessed slate-ink (`#12110F`), warm parchment text (`#ECE4D4`), antique brass accent (`#D8A34F`). Knowledge Constellation canvas always remains deep night sky (`#090B0E`).
- **Anti-Reference (Strictly Banned)**: Nested dark/grey rounded admin boxes inside boxes, 3–4 column KPI stat walls on home, marketing/defense jargon (`POE-T 递进精讲`, `摸底探针`, `L3 科学计算内核校验`, `SKILL.md`, `最近一轮约 XX tokens`), glowing neon gradients, or duplicate titles/CTAs.

## 2. Semantic Color Tokens (Zero Color Collapse)

| Token | Paper (Default) | Night Lamp | Role |
|---|---|---|---|
| `--bg` | `#F6F1E7` | `#161513` | Main archival desk / folio canvas |
| `--surface` | `#FCF9F2` | `#1E1C19` | Elevated folio sheet, popovers, dialogs |
| `--surface-2` | `#EFE8D9` | `#12110F` | Subtle drafting recess, secondary input wells |
| `--rail` | `#EFE9DB` | `#12110F` | 56px slim left navigation rail |
| `--ink` | `#1B1A17` | `#ECE4D4` | Primary headings & ink text |
| `--ink-2` | `#4A443A` | `#C8BDA9` | Secondary prose & reading body |
| `--muted` | `#7B7263` | `#938876` | Marginalia, captions, calibration ticks |
| `--line` | `#DFD7C5` | `#2F2B25` | Hairline rules, book-spine divider, table rules |
| `--line-strong` | `#C5B9A1` | `#4A4338` | Interactive control boundaries (≥ 3:1 non-text) |
| `--indigo` / `--primary` | `#23486A` | `#6E9EC9` | Primary interactive actions, selected state, N₂ curve |
| `--vermilion` | `#B84A32` | `#E0785E` | `§` numerals, active navigation ink rule, NH₃ curve |
| `--brass` | `#B67822` | `#D8A34F` | Tactile slider diamond thumb, time probe, H₂ curve, warm hover |
| `--emerald` | `#2B6E57` | `#5AB895` | Verified math/physics/chemistry check, correct answer |
| `--crimson` | `#B43C38` | `#E06B67` | Wrong answer, stale/failed validation, destructive actions |

## 3. Typography & Hierarchy

- **Inquiry & Editorial Titles**: `--font-serif` (`'Source Serif 4', 'Noto Serif SC', 'Songti SC', Georgia, serif`), tight tracking `-0.02em`, `text-wrap: balance`.
- **Explanations & Controls**: `--font-sans` (`'Inter', -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif`), `15px–16px` body with unitless `line-height: 1.65`, capped measure `60–72ch`.
- **Measurements & Scientific Readouts**: `--font-mono`, strictly `font-variant-numeric: tabular-nums`.
- **Marginalia Notes**: `12.5px` warm sepia (`--muted`), left/margin annotations in the study folio.

## 4. Tier 3 Expressive Spatial Motion (Arc / Craft Benchmark)

- **Core Library**: `motion/react` (`motion@^12.0.0`), `@base-ui/react`, `@number-flow/react`, `sonner`, `vaul`, `cmdk`, `react-resizable-panels`.
- **Press & Hover Tactility**:
  - Buttons press to `scale(0.935)` with snappy spring (`stiffness: 420, damping: 24, mass: 0.75`), hover lift `y: -1.5px` with warm brass/ink micro-shadow (guarded behind `@media (hover: hover)`).
  - Active navigation / segmented tabs glide via `motion.span layoutId` with elastic overshoot (`duration: 0.44, bounce: 0.30`).
  - Popovers & scholarly `§` citation slips originate from their trigger (`--transform-origin`) with subtle `blur(4px) → 0` + spring (`duration: 0.36, bounce: 0.32`).
  - Experiment cards expand into full instrument stages via shared-element spatial transitions (`duration: 0.48, bounce: 0.24`).
  - Live telemetry numerals animate via `NumberFlow` (`@number-flow/react`).
- **Hard Guardrails**:
  1. **UI springs NEVER distort scientific truth**: chemical equilibrium curves, RK4 trajectories, and Mafs plots compute exact physical values with ZERO artificial overshoot.
  2. **Long-form reading prose stays calm**: streaming text never yanks a user who scrolled up.
  3. **Full `prefers-reduced-motion` support**: wrap root in `<MotionConfig reducedMotion="user">`.

## 5. Defeating Style C's #1 Risk ("Static Textbook Illusion")

To guarantee Style C feels like a **living precision drafting instrument** rather than a static PDF:
1. **Live Interactive Hint Chrome on Canvas**: Subtle machined brass circular grip on the vertical time probe (`⇄ 拖动探针`), hairline crosshair + live hover readout tooltip on canvas pointer move, and a subtle pulse-free brass ring cursor cue.
2. **Tactile Drafting-Ruler Sliders**: Visible engraved ruler tick marks, raised machined brass diamond thumb (`rotate(45deg)`), hover/drag scale feedback + subtle optional Web Audio detent click, plus click-to-edit exact numeric value inline.
3. **Ghost Baseline Comparison (`锁定 1× 基线`)**: One click pins the current curve as a dashed sepia/vermilion ghost baseline (`1× 基线`) while dragging parameters (`2× 催化剂` → `4×`) immediately reveals delta arrows (`4.61 → 2.30 τ₀`, `40.63% → 40.63%`) right in the monograph table.
4. **Live Visual Previews in Gallery**: Every card in `探索 · 科学展馆` renders an actual crisp SVG/Canvas scientific specimen thumbnail (ammonia curve, benzene/methane 3D wireframe, charged-particle trajectory, parameter derivative curve) — ZERO text-only admin cards!

## 6. Three Pure Spaces (Student IA) & Teacher Isolation

- **56px Slim Left Rail**:
  - Top: `BrandMark` (`Orrery`)
  - Primary 3 Spaces: **学习** (`/learn`), **探索** (`/explore` + `/gallery`), **我的** (`/me` unifying Knowledge Constellation `/graph`, Flashcards `/flashcards`, Wrong Book, Notes, Classes)
  - Bottom utility: `⌘K` Command Palette trigger, Night Study Lamp toggle (`paper` ↔ `night-lamp`), Opt-in Tactile Sound toggle, Account/Role switcher.
- **Teacher Space** (`/teacher/*`): Cleanly isolated under teacher role, never polluting the student study desk.

## 7. P0 Data Contract Guarantees

1. `POST /api/shares`: `is_public_gallery` defaults to `False` (private share link unless user explicitly opts into public gallery).
2. `POST /api/shares/{slug}/fork`: accepts optional `{ payload_override, verification_override, title_override }` so modified experiment parameters and live verification state are faithfully carried into the forked `LearningSession`.
3. Every interactive scene immediately marks verification stale on any parameter edit, propagates live snapshot + verification up to `ShareArtifactPage` via `onStateChange`, and guards async re-verification with monotonic `requestId` against race conditions.
4. All `slug` values strictly obey `<= 24` chars.
