# Commercial Frontend Specification — 高中数理化分省个性化学习 AI 平台

## 1. Product Vision & Visual Aesthetic ("Warm Paper & Editorial Precision")
Build a **commercial-grade, calm, eye-care STEM learning web application** synthesizing:
- **Notion / Linear Workspace Calmness**: Warm off-white paper canvas (`#F7F6F3`), crisp pure white cards (`#FFFFFF`), 1px warm taupe hairlines (`#E9E7E4`), warm charcoal ink (`#37352F`), muted gray metadata (`#787774`), restrained high-intent brand blue (`#0075DE`), calm mastery teal (`#0F766E`), and muted error rose (`#BE123C`).
- **Brilliant.org / Khan Academy STEM Learning Patterns**:
  - Role-differentiated workspaces (`学生学习中心` vs `教师教研工作台`) with clean collapsible left navigation sidebar and slim sticky topbar.
  - "Active Province Exam Context" strip showing the student's active province exam mode (e.g. `广东省 · 新高考 I 卷 3+1+2 · 人教A版`) with instant province switcher.
  - **Chinese + KaTeX Typography Precision**: Exam stems at `16px` with `line-height: 1.85`, KaTeX rendered via `katex` (strictly rendering both `$...$` inline and `$$...$$` display math!), `overflow-x: auto` on display equations, max reading width `max-w-3xl` in exam mode.
  - **Split-Pane Exam Workspace**: Left/right split with sticky Answer Sheet Grid (`答题卡`: 未答 / 已答 / 标记存疑), active question card, countdown timer, and quick LaTeX symbol insertion toolbar (`\frac{}{}`, `\sqrt{}`, `\Delta`, `\le`, `\ge`, `\infty`, `^2`, `_\text{}`) with live KaTeX preview for short-answer questions!
- **STRICT ANTI-AI-SLOP RULES**:
  - NO cheesy purple/pink/cyan neon gradients, NO glassmorphic glowing orbs, NO emoji icons (use `lucide-react` crisp 1.75px stroke icons exclusively!), NO oversized pill bloat, NO cramped dense tables, NO raw unrendered `$...$` LaTeX strings anywhere in the UI.
  - Provide a subtle **Paper Mode toggle** (`暖纸护眼 #F7F6F3` default vs `纯白清爽 #FAFAFA`) in the topbar.

## 2. Tech Stack & Setup
- **Directory**: `D:\AntigravityProjects\ai-course-project-F\frontend`
- **Core**: React 18 + Vite + TypeScript + Tailwind CSS v3/v4
- **Libraries**:
  - `axios` (centralized API client injecting `X-User-Id` header + clean error normalization)
  - `lucide-react` (clean geometric icons)
  - `echarts` (crisp, responsive Score Trend line chart, Knowledge Mastery Radar chart, Adaptive Difficulty Trajectory chart, Teacher High-Error Bar chart)
  - `katex` + `@types/katex` (custom lightweight `<MathText text={...} />` component that reliably splits `$$...$$` and `$...$` and renders with `katex.renderToString(..., { throwOnError: false })`, also gracefully rendering simple markdown line breaks & bold text!)
- **Vite Dev Server**: Port `5173`, proxy `/api` to `http://127.0.0.1:8000` (while also supporting direct `VITE_API_BASE_URL` default `""` so proxy works cleanly!).

## 3. Exact Backend Contract (`frontend/openapi.json` — 41 Endpoints)
Read `frontend/openapi.json` carefully for exact request/response schemas! All business requests MUST carry `Header: X-User-Id` (`teacher_1`, `student_a`, `student_b`, `student_c`).

### Global Topbar & Drawers (Always Accessible)
1. **Test User & Role Switcher** (`GET /api/users`, `GET /api/users/me`): Switch seamlessly between `teacher_1` (张老师), `student_a` (林同学·广东), `student_b` (陈同学·浙江), `student_c` (王同学·北京). Switching user immediately refreshes active workspace data with ZERO cross-user stale state!
2. **Province Exam Profile Switcher** (`GET /api/provinces`, `PATCH /api/users/me/profile`): Shows active province badge + exam mode modal/popover allowing students to switch province (`GD / ZJ / JS / SD / BJ / SH / ALL`) & grade (`高一 / 高二 / 高三`) and read that province's 数理化 exam features.
3. **BYOK Multi-Model Config Slide-Over Drawer** (`GET /api/llm/providers`, `GET /api/llm/config`, `PUT /api/llm/config`, `DELETE /api/llm/config`, `POST /api/llm/test`):
   - Categorized provider selector: 国产大模型 (`DeepSeek`, `通义千问`, `智谱`), 海外主流 (`OpenAI GPT`, `Google Gemini`), 本地部署 (`Ollama`), 自定义 (`custom`).
   - Selecting a provider auto-fills `base_url` and suggested model pills.
   - Displays masked saved key (`AIza****9876`), active source badge (`用户自定义 BYOK` / `服务端 .env` / `未配置`), Save, Reset, and **One-Click Connectivity Test** (`POST /api/llm/test`) displaying real latency ms & clear pass/fail banner.
4. **Backend Health & Error Banner**: Polls `GET /api/health` on boot; if backend is unreachable, shows a calm, helpful top banner ("后端服务未连接，请确认 uvicorn 已在 8000 端口启动") with a retry button (satisfying Screenshot 3 requirement!).

### Student Workspace Pages (Role = `student`)
1. **学习总览 (`Dashboard`)**:
   - Compact Province Exam Context Card ("当前考区：广东省 · 新高考 I 卷" + quick launch CTAs: 开始测验 / 自适应刷题 / 错题巩固).
   - Subject filter pills (`全部学科 / 数学 / 物理 / 化学`).
   - 4-card Bento KPI strip (`累计测验`, `平均得分率`, `累计作答题数`, `待巩固错题`).
   - 2-column ECharts analytics row: Left = **历史得分趋势折线图** (`score_trend`), Right = **知识点掌握率雷达图** (`knowledge_radar`), with clean empty states when no submissions exist yet.
   - **个性化薄弱项推荐资源栏** (`recommended_resources`): displays matched blogs/videos/lectures with clickable external links or resource preview.
   - **学习报告导出操作栏**: One-click download **Markdown 诊断报告** (`GET /api/reports/student?format=markdown`) and open **可打印 PDF 诊断报告** (`GET /api/reports/student?format=html`).
2. **在线测验 (`Exams`)**:
   - Quiz library filterable by `subject` and `province_code` (`GET /api/quizzes`), showing exam badge, question count, province tag, and "开始作答" CTA; also shows "我的历史测验记录" (`GET /api/submissions/my`) with one-click detailed review (`GET /api/submissions/{id}`).
   - **Distraction-Free Split Exam View** (`GET /api/quizzes/{id}`):
     - Sticky top exam bar (Quiz title, live elapsed timer, answered counter, "交卷评分" button with confirmation).
     - Left/Right split: Left = sticky Answer Sheet Grid (`答题卡`, click to jump, mark for review flag); Right = active question card (`max-w-3xl`, crisp 16px `<MathText />`, tactile A/B/C/D option blocks for `mcq`, textarea + LaTeX quick-insert bar + live KaTeX preview for `short`).
   - **Instant Grading & Result Breakdown View** (`POST /api/quizzes/{id}/submit`):
     - Displays total score, accuracy %, and per-question review (student answer vs correct answer, teal/rose indicators, `<MathText />` explanation).
     - If `grading_task_id` is returned (`pending_short_grading`), shows a live polling progress bar (`GET /api/tasks/{task_id}`) and auto-refreshes the submission once AI step-by-step rubric grading finishes (or displays clean failure message if Worker/LLM fails)!
3. **自适应刷题 (`Adaptive`)**:
   - Setup bar: select `subject` (`数学 / 物理 / 化学`) + initial difficulty (`Level 1 / 2 / 3`) → `POST /api/adaptive/start`.
   - Split workspace: Left = active adaptive question card with current Level badge (`基础 Level 1` / `中档 Level 2` / `压轴 Level 3`), instant submit & explanation (`POST /api/adaptive/answer`), and "下一题" button; Right = **Live ECharts Difficulty Trajectory Line Chart** (`trajectory`, Y-axis 1/2/3) + accuracy counter!
   - When `pool_exhausted: true` (or via manual "AI 补充同难度新题" button): triggers `POST /api/adaptive/topup`, polls `GET /api/tasks/{task_id}` live, and automatically loads newly generated questions!
4. **错题本与巩固 (`WrongBook`)**:
   - Filter by `subject`, `knowledge_point`, `mastered` (`GET /api/wrong-questions/my`).
   - Each card shows knowledge point badge, difficulty, wrong count, rendered `<MathText />` stem + answer + explanation, manual "标记已掌握" toggle (`PATCH /api/wrong-questions/{id}/mastered`), and selection checkbox.
   - Sticky action bar: "针对已选错题生成变式巩固题" (`POST /api/wrong-questions/remediate`) with live async task status banner (`GET /api/tasks/{task_id}`) and direct "立即进入巩固测验" button once `succeeded`!
   - Side/bottom rail showing matched recommended videos/blogs (`recommended_resources`) for weak knowledge points!
5. **知识库与拓展资源 (`Resources & Knowledge Bank`)**:
   - Tab 1: **知识点图谱与题库** (`GET /api/knowledge-points`, `GET /api/questions` — student-safe view without leaking answers).
   - Tab 2: **学习资料与视频博客** (`GET /api/resources`, `GET /api/resources/{id}` preview modal, `GET /api/resources/{id}/download` direct file download for uploaded files, external link launch for blogs/videos).

### Teacher Workspace Pages (Role = `teacher`)
1. **教研总览与班级分析 (`TeacherDashboard`)**:
   - KPI summary (`总试卷数`, `已发布试卷`, `待复核简答题`) from `GET /api/stats/teacher`.
   - ECharts **高频错题知识点排行柱状图** (`high_error_knowledge_points`).
   - Quiz participation & average accuracy table with one-click **导出班级成绩 CSV** (`GET /api/reports/class-csv`).
2. **教学资源库管理 (`TeacherResources`)**:
   - Filterable list of all uploaded files & external links (`GET /api/resources`).
   - 3 clean creation modes in modal/tabs:
     - **上传文件** (`POST /api/resources/upload` — drag-and-drop `.txt/.md/.pdf/.docx` for 讲义/历年卷/作业)
     - **粘贴文本** (`POST /api/resources/text`)
     - **录入博客/视频外链** (`POST /api/resources/link`)
   - Preview extracted text, download original file, edit metadata (`PUT /api/resources/{id}`), delete (`DELETE /api/resources/{id}`).
3. **AI 出题与试卷工坊 (`QuizStudio`)**:
   - Left/Top panel: Quiz list (Draft & Published) + Create/Generate toolbar:
     - **Tab A: AI 异步自动出题** (`POST /api/quizzes/generate`): pick resource or enter topic text, province, subject, MCQ count, Short-answer count, difficulty, `prompt_version` (`v2` / `v1`), submit → shows live **后台任务队列状态条** polling `GET /api/tasks/{task_id}` (`queued → running → succeeded / failed`)!
     - **Tab B: 网页订阅会员辅助导入** (`POST /api/quizzes/build-prompt` → one-click copy prompt; paste JSON → `POST /api/quizzes/import-json` → instant validated draft quiz!).
     - **Tab C: 手工新建空白试卷** (`POST /api/quizzes`).
   - **Quiz Draft Editor** (`GET /api/quizzes/{id}`, `PUT /api/quizzes/{id}`, `POST/PUT/DELETE /api/quizzes/{id}/questions/{qid}`):
     - Edit quiz title, subject, province, and toggle **发布试卷 (`published`) / 撤回草稿 (`draft`)**.
     - Edit every question inline with **live `<MathText />` KaTeX preview**, edit 4 options, answer key, rubric steps, explanation, knowledge point, difficulty, and score!
4. **学生答卷与简答题复核 (`GradingReview`)**:
   - Select any published quiz (`GET /api/submissions/quiz/{quiz_id}`) → inspect any student's full submission (`GET /api/submissions/{submission_id}`).
   - View AI step-by-step rubric feedback on short-answer questions, and submit teacher score override + comment (`PUT /api/answers/{answer_id}/override`) with instant recalculated total score!

## 4. Verification Criteria
- `npm.cmd run build` (`tsc && vite build`) MUST succeed with **0 TypeScript errors and 0 Vite build warnings/errors**.
- Every single one of the 41 backend routes is wired cleanly with proper `X-User-Id` header and clean error feedback (never raw `[object Object]` or silent failures).
- KaTeX renders all seeded Math (`$e^x - 2x$`, `$\ln x - ax$`), Physics (`$\frac{1}{2}mv^2$`, `$\mu mg L \cos\theta$`), and Chemistry (`$\text{N}_2(g) + 3\text{H}_2(g) \rightleftharpoons 2\text{NH}_3(g)$`, `$K_p$`) formulas cleanly without layout breakage.
