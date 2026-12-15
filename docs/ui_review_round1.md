# Round 1 Commercial Frontend & Design-System Audit Report

**Target**: `D:\AntigravityProjects\ai-course-project-F\frontend`
**Verdict**: `NEEDS_ANOTHER_ROUND`

Fix **ALL P0, P1, and P2 items** below cleanly without modifying anything inside `backend/` or `tests/`.

---

## P0 — Must Fix (Broken Flows, API Mismatch, Severe Visual / Rendering Bugs)

1. **Teacher profile save triggers HTTP 422 Validation Error** — `src/Settings.tsx` (`ProvinceSettings`, L35–59, L80–92)
   - **Cause**: `teacher_1` has `grade: ""`, violating backend `UserProfileUpdate.grade: Optional[Literal["高一", "高二", "高三"]]`.
   - **Fix**: When `user.role === 'teacher'`, hide the `当前年级` selector (and title the drawer `"考区考情"`), sending `{ province_code: code }` without `grade`. For students, initialize `grade` with `(['高一', '高二', '高三'].includes(user.grade) ? user.grade : '高三')`.

2. **Sidebar horizontal divider cuts through the "模型设置" button** — `src/styles.css` (L390–401)
   - **Cause**: `.sidebar-foot .fold:before` uses `position: absolute; margin-top: -62px;`, placing the 1px line right across the `"模型设置"` button label.
   - **Fix**: Delete `.sidebar-foot .fold:before` and render a proper divider (`border-top: 1px solid var(--line); padding-top: 8px; margin-top: 8px;` on `.fold` wrapper or an explicit divider element).

3. **Prompt preview corrupts raw LaTeX/JSON prompt via `<MathText>`** — `src/teacher/CreateQuiz.tsx` (L282–289)
   - **Cause**: "查看完整提示词" renders `prompt` inside `<MathText text={prompt} />`, distorting raw LaTeX/JSON instructions.
   - **Fix**: Render `prompt` in `<pre className="teacher-inset mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs leading-6">{prompt}</pre>` without `<MathText>`.

4. **Printable PDF Diagnosis Report clips after page 1 & breaks `$|x-1|$` in tables** — `src/student/Dashboard.tsx` (L57–62, L87–115) & `src/student/dashboard.css` (L327–357)
   - **Cause**:
     - Printing from inside `<Modal>` (`dialog.showModal()` top-layer) clips multi-page reports at page 1 in Chromium/Edge.
     - `line.slice(1, -1).split('|')` splits inside LaTeX absolute values (`$|x-1|$`); `#`/`##`/`###` collapse identically; empty lines render empty `<p>` nodes; nested `  - ` bullets retain raw hyphens.
   - **Fix**: Render printable content via a clean print-only root outside `<dialog>` (or clean print window/iframe with KaTeX styles) so multi-page printing never clips. Split markdown table rows only on `|` outside `$...$`, skip blank lines, distinguish `h1`/`h2`/`h3` typography, and strip `/^\s*-\s+/` on bullet lines.

5. **`useLoad` wipes `data` on `reload()`, causing jarring full-page flashes & breaking `loading && !data` guards** — `src/ui.tsx` (L32–51) & `src/teacher/Review.tsx` (L192–194)
   - **Cause**: `useLoad` unconditionally runs `set({ loading: true, error: '' })` on `reload()`, wiping `data` and unmounting lists / losing scroll position (e.g. `WrongBook.tsx:89`).
   - **Fix**: Compare previous `deps` via a ref so `reload()` (same `deps`, incremented `revision`) preserves `prev.data` (`set((s) => ({ ...s, loading: true, error: '' }))`) and only clears `data` when `deps` change. In `src/teacher/Review.tsx`, add `useEffect(() => setPaper(initial), [initial])` inside `Paper` so "刷新答卷" updates displayed submission cleanly.

6. **Inline KaTeX baseline misalignment, fraction clipping, multiline `\(...\)`, and error-banner mangling** — `src/math.css` (L28–36), `src/MathText.tsx` (L41), `src/ui.tsx` (L150), `src/App.tsx` (L127, L493), `src/Settings.tsx` (L409)
   - **Cause**: `.math-inline` had `display: inline-block; vertical-align: middle; overflow-x: auto;` shifting symbols off CJK baseline & clipping tall fractions; `\\\((.+?)\\\)` fails multiline `\(...\)`; system errors/toasts pass plain text through `<MathText>`.
   - **Fix**: Set `.math-inline { display: inline; vertical-align: baseline; }` (keep horizontal scroll strictly on `.math-display`); update regex to `\\\(([\s\S]+?)\\\)`; render plain text (not `<MathText>`) in `ErrorNotice`, `toast`, `t.error_msg`, and `Settings.tsx` test `result.message`.

7. **Shared `ResourceList` depends on `Dashboard`-private CSS** — `src/ResourcePreview.tsx` (L36–39) & `src/student/dashboard.css` (L90–113, L176–186)
   - **Fix**: Move `.resource-row` and `.resource-icon` (including `.video`/`.blog` tones) into `src/styles.css` (or a dedicated CSS imported by `src/ResourcePreview.tsx`).

---

## P1 — High-Impact Commercial Polish

1. **Deduplicate MCQ option prefixes in Teacher Preview & Review** (`src/teacher/QuizEditor.tsx`, `src/teacher/Review.tsx`): Extract and share `stripOptionPrefix(text, letter)` so options never show `"A. A. ..."`.
2. **Add Exam keyboard navigation & draft index safety** (`src/student/Exams.tsx`): Add `keydown` handler (ignoring `INPUT`/`TEXTAREA`/`SELECT` or open confirm dialog): `ArrowLeft`/`ArrowRight` switch questions, `1`–`4` / `A`–`D` select MCQ option, `F` toggles review flag, plus a subtle muted shortcut hint line below the card. Clamp restored `draft.index` to `[0, total - 1]`.
3. **Improve Short-Answer LaTeX toolbar ergonomics** (`src/student/Practice.tsx`): Wrap newly inserted formulas in `$...$` (not `\(...\)`), strip escaped `\$` before parity check, and change subscript snippet to `_{}` (avoid bare `_\text{}`).
4. **Elevate ECharts craft & tooltips** (`src/Charts.tsx`, `src/student/Dashboard.tsx`, `src/teacher/Dashboard.tsx`):
   - Include `quiz_title` + raw `score / max_score` + `%` in `ScoreChart` tooltip.
   - Use `axisPointer: { type: 'shadow' }` on horizontal bar charts and semantic muted error ramp (`>=60%` `#BE123C`, `35–59%` `#B45309`, `<35%` `#477FAE`).
   - Convert `\frac{a}{b}` → `(a)/(b)` in `chartLabel` before text flattening; remove dead `$`-legend code; call `setOption` synchronously on data change without recreating `ResizeObserver`.
5. **Add Task Center navigation for `adaptive_topup`** (`src/App.tsx`): Add `"前往自适应刷题"` link (`/adaptive`) when `t.task_type === 'adaptive_topup' && t.status === 'succeeded'`.
6. **Fix semantic Toast icons** (`src/App.tsx`, `src/ui.tsx`): Extend `notify(message, tone?: 'ok' | 'error')` to render `<CheckCircle2 />` for success and `<CircleAlert />` for error.
7. **Fix sticky drawer footer 24px bottom gap** (`src/Settings.tsx`, `src/styles.css`): Eliminate bottom gap under sticky action bar in `ProvinceSettings` (use `-mx-6 -mb-6 px-6` or proper flex footer slot).
8. **Reset stale remediation CTA when WrongBook selection changes** (`src/student/WrongBook.tsx`): Clear `setQuiz(undefined)` whenever `selected` changes.
9. **Prevent duplicate offline errors on non-Dashboard routes** (`src/App.tsx`): Share `offline` state across routes so non-Dashboard routes don't show duplicate red error panels under the amber offline banner.
10. **Warm-paper skeletons instead of jarring spinners** (`src/ui.tsx`, `src/student/Dashboard.tsx`, `src/teacher/Dashboard.tsx`): Add warm-paper skeleton placeholders (`#EFECE6` subtle pulse) for KPI cards and chart boxes on initial load.

---

## P2 — Micro Polish

1. Prepend `'Inter', -apple-system, BlinkMacSystemFont` to the font stack in `src/styles.css` and sync `<meta name="theme-color">` (`#F7F6F3` / `#FAFAFA`) on canvas toggle.
2. Add `ArrowUpRight` on external links in WrongBook's recommendation rail (or reuse `<ResourceList />`), and add a direct download button on file-backed rows in Teacher Resources.
3. Add a subtle resource-only cue in `src/student/Knowledge.tsx` when `point.question_count === 0`.
4. Add optional `showRawError` prop on `<MathText />` for live editor previews (`ShortAnswer`, `QuizEditor`) so KaTeX highlights exact syntax errors in rose.
5. In `src/teacher/QuizEditor.tsx`, default new rubric step points to `Math.max(0.5, Number((+points - sum).toFixed(1)))`.
