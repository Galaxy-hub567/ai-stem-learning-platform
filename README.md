<div align="center">

# Orrery（知序学堂）
### 高中数理化交互动态仿真与分省个性化 AI 学习测验平台

[![在线体验](https://img.shields.io/badge/🌐_在线直接体验-orrerylab.vip-0f766e?style=for-the-badge)](https://orrerylab.vip)
[![Windows 安装包](https://img.shields.io/badge/💻_Windows_免环境安装包-GitHub_Releases-1d4ed8?style=for-the-badge)](https://github.com/Galaxy-hub567/ai-stem-learning-platform/releases/latest)
[![MIT License](https://img.shields.io/badge/License-MIT-d97706?style=for-the-badge)](LICENSE)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI_+_SQLModel-059669?style=for-the-badge)](backend/requirements.txt)
[![React + TypeScript](https://img.shields.io/badge/Frontend-React_18_+_Vite_6-4f46e5?style=for-the-badge)](frontend/package.json)

**把高中数学、物理、化学压轴题变成「可拖拽图像 + 符号/数值科学验算 + 流式 AI 伴学」的开源全栈软件**
在线体验：[**https://orrerylab.vip**](https://orrerylab.vip) ｜ Windows 离线全量安装包：[**Releases 下载**](https://github.com/Galaxy-hub567/ai-stem-learning-platform/releases/latest) ｜ 开源协议：[**MIT License**](LICENSE)

</div>

---

## 核心交互与 AI 讲题实机预览

| **数学 · 含参导数动态切线与 SymPy 极值/零点核验** | **物理 · 组合场洛伦兹力 RK4 轨迹与 $10^{-14}$ 守恒核验** |
| :---: | :---: |
| ![数学导数动态切线与含参极值演算](docs/previews/math-derivative-lab.gif) | ![物理匀强电磁场洛伦兹力轨迹仿真](docs/previews/physics-lorentz-sim.gif) |
| **化学 · 3D 分子自由旋转与三维键长/键角实测** | **AI 精讲 · 整本课本分章与实时流式 LaTeX 推导讲题** |
| ![化学3D分子旋转与键角测量](docs/previews/chem-3d-molecule.gif) | ![课本章节实时流式AI推导讲题](docs/previews/ai-streaming-lecture.gif) |

---

## 项目简介（《人工智能基础 A》综合大作业 · 选题 F）

本项目面向**选题 F：AI 个性化学习与测验系统**，采用 **React + Vite 前端图形界面**、**FastAPI + Pydantic 独立 HTTP 后端**、**独立进程异步任务队列（`worker.py`）**、**SQLModel + SQLite（WAL 模式）持久化存储**，接入**真实大语言模型（OpenAI 兼容多模型 API / 本地 Ollama）**与**本地离线中文 OCR 深度学习模型（PDFium + RapidOCR ONNX）**，完整覆盖选题 F 全部 **8 项必做功能**与 **5 项选做功能**，并面向高中数理化三大学科构建了动态仿真实验室与确定性科学验算闭环。全栈基于宽松商业友好的 **MIT License** 开源（零 AGPL 传染依赖）。

---

## 一、 选题 F 功能覆盖对照表

### 1. 必做功能（8/8 全部实现）

| 序号 | 指导书必做要求 | 系统实现说明 | 核心模块路径 |
| :---: | :--- | :--- | :--- |
| 1 | 教师输入课程主题或上传文本资料 | 支持教师直接按考纲主题生成讲义，或上传 `.txt` / `.md` / `.pdf` / `.docx` / `.pptx` / 图片资料（含扫描版 PDF 离线中文 OCR 提取）及公开网页防 SSRF 抓取 | `backend/app/routers/resources.py`<br>`backend/app/services/file_parser.py` |
| 2 | 使用 LLM 生成选择题 | 异步任务接口（`HTTP 202` + `task_id`）提交独立 `worker.py` 调用真实 LLM 生成结构化单选题（含 LaTeX 公式、4 互斥选项、标准答案与解析，带 JSON 校验重试） | `backend/app/routers/quizzes.py`<br>`backend/app/llm/service.py` |
| 3 | 教师可以编辑并保存题目 | 教师工作台支持题库跨页搜索、逐题编辑题干/选项/答案/解析/采分点、新增或删除题目、乐观版本控制防并发改卷冲突、一键发布或撤回试卷 | `frontend/src/teacher/QuizEditor.tsx`<br>`backend/app/services/quiz_version.py` |
| 4 | 学生通过 GUI 完成在线测验 | 学生端图形界面仅拉取已发布试卷（后端自动剥离标准答案与解析），支持答题草稿自动恢复、试卷版本校验及 HTML5 Canvas 考场电子演草板 | `frontend/src/student/Exams.tsx`<br>`frontend/src/DrawingPadModal.tsx` |
| 5 | 系统自动评分并显示答案解释 | 交卷后选择题实时自动判分并返回逐题正误、标准答案与详细解析；简答题自动入队异步批改 | `backend/app/routers/submissions.py`<br>`backend/app/services/grading.py` |
| 6 | 保存学生成绩、答题记录和错题 | 所有答卷、逐题作答快照与个人错题本均写入 SQLite（WAL 模式），关闭并重启前后端服务后历史记录与错题仍完整可查 | `backend/app/models.py`<br>`backend/app/routers/wrong_questions.py` |
| 7 | 提供简单的学习进度统计 | 学生总控台与学情页提供历史得分趋势折线图、各科正确率、30 章通关矩阵与近期复习处方 | `backend/app/routers/stats_reports.py`<br>`frontend/src/student/Dashboard.tsx` |
| 8 | 支持多个学生同时答题 | 后端无全局可变用户状态，所有会话与查询严格按 `user_id` 过滤；SQLite 开启 WAL 与 `busy_timeout`，通过 3 学生并发交卷与越权隔离压测 | `backend/app/deps.py`<br>`tests/concurrency_stress.py` |

### 2. 选做功能（5/5 全部实现）

- **根据错题自动生成新题**：在个人错题本勾选错题后发起异步任务（`POST /api/wrong-questions/remediate`），按学生原始错因与目标考区生成同知识点变式巩固题。
- **按知识点分类**：每道题目绑定学科章节与细粒度 `knowledge_point`，前端渲染 ECharts 知识点掌握雷达图与 30 章力导向/环形交互知识图谱。
- **自适应题目难度**：独立自适应刷题中心（`POST /api/adaptive/start` & `/next`），根据上一题作答正误在 1~3 级难度间动态升降，缺题时可联动后台 AI 补题并绘制难度演进曲线。
- **生成简答题**：支持按教材讲义生成带结构化采分点（`rubric`）的数理化解答题，学生作答后由 LLM 按步骤给分与评语，教师可在批改台人工复核改分（`PUT /api/submissions/answers/{id}/override`）并重算总分。
- **学习报告导出**：支持学生导出个人学情诊断报告（Markdown / 打印级 PDF 视图），支持教师导出班级成绩单 CSV 与全班高频薄弱点统计。

### 3. 学科特色拓展能力

- **数理化动态可视化实验室与确定性科学校验**：数学馆（Mafs 函数/含参导数切线/定积分/圆锥曲线 + SymPy 符号求导与零点校验）、物理馆（斜面/平抛/碰撞/匀强电磁场洛伦兹力 RK4 轨迹与能量守恒残差校验）、化学馆（3D 分子构型/FCC 晶胞旋转、化学平衡速率曲线与原电池仿真）。
- **整本教材导入与 SSE 实时流式 AI 精讲**：内置数理化 3 本示范教材，支持导入长文档自动分章、全书结构分析与流式互动课堂。
- **全国 31 省市离线互动高考考情地图**、**拍照/粘贴截图多模态识题**、**FSRS 间隔重复闪卡与 Notion 式讲义笔记库**。

---

## 二、 系统分层架构与目录结构

系统遵循五层分离架构：**用户层 → 前端界面层（React + Vite） → 后端 API 服务层（FastAPI + 独立 `worker.py`） → AI 推理层（多源 LLM + 离线 RapidOCR + SymPy/NumPy 验算） → 数据持久化层（SQLModel + SQLite WAL + 本地 `uploads/` & `exports/` 文件目录）**。架构图见 [`docs/architecture_diagram.png`](docs/architecture_diagram.png)。

```text
ai-course-project-F/
├── backend/                 # FastAPI HTTP 后端、SQLModel 数据表（WAL）、LLM 适配层与独立异步 worker.py
│   ├── app/                 # 路由（routers/）、业务服务（services/）、模型调用（llm/）与初始化种子数据
│   ├── evals/               # 确定性数理化校验基准（gaokao_15_eval.py）与接口性能基准
│   ├── tests/               # 后端单元与集成回归测试套件（pytest）
│   ├── init_db.py           # 幂等数据库建表与考情/课标/演示数据初始化脚本
│   ├── worker.py            # 独立后台任务进程（处理异步出题、变式生成、简答批改与崩溃恢复）
│   └── requirements.txt     # Python 依赖清单
├── frontend/                # React 18 + Vite 6 + TypeScript + Tailwind CSS + ECharts + KaTeX + Mafs 前端
├── tests/                   # 跨模块集成测试、浏览器 E2E 回归（tests/e2e/）与 3 用户并发压测脚本
├── eval/                    # 选题 F 模型生成题目人工评估脚本（run_eval.py）、评分标准与评估 CSV 数据
├── sample_data/             # 不含隐私的高中数理化示例讲义（TXT/MD，供上传出题与评估复现）
├── scripts/                 # 干净源码交付打包与体积/敏感信息自检脚本（package_submission.py）
├── desktop/                 # 桌面端启动器与 Windows 打包脚本（构建产物发布于 GitHub Releases）
├── docs/                    # 系统分层架构图、实机 GIF 预览图（docs/previews/）与工程评审记录
├── launch_orrery.py         # 单机一体化桌面窗口启动器（内嵌 FastAPI + 后台 Worker 线程）
├── LICENSE                  # MIT 开源许可证
├── .env.example             # 本地开发与课程验收环境变量模板（严禁提交真实 .env）
└── README.md
```

### 双模式身份鉴别与多用户隔离说明

- **真实账号鉴权**：支持教师与学生注册/登录（PBKDF2-HMAC-SHA256 密码哈希 + 签名 `Authorization: Bearer <token>`），教师可创建班级并生成 6 位邀请码（演示环境内置示范班 `ZX2026`）。
- **课程验收演示用户快速切换**：当 `.env` 中设置 `ALLOW_DEMO_AUTH=true` 且 `SEED_DEMO_DATA=true`（`.env.example` 默认开启）时，`init_db.py` 会预置 4 个演示账号（`teacher_1` / `student_a` / `student_b` / `student_c`，默认登录密码 `123456`），同时允许自动化压测与演示界面通过 `X-User-Id` 请求头切换测试身份。正式生产部署（`.env.production.example`）默认关闭 `ALLOW_DEMO_AUTH`。

---

## 三、 模型获取、第三方服务与费用说明

1. **大语言模型服务（选题 F 核心生成与批改模型）**：
   - 系统基于 OpenAI 兼容协议封装统一适配层，**不会硬编码任何密钥**。使用者可通过**根目录 `.env` 文件**或启动后在**前端右上角「模型设置」页（BYOK）**配置模型服务：

   | 接入方式 | 推荐模型示例 | Base URL | 获取条件与预估费用 |
   | :--- | :--- | :--- | :--- |
   | **DeepSeek API（推荐验收）** | `deepseek-chat` | `https://api.deepseek.com/v1` | [DeepSeek 开放平台](https://platform.deepseek.com/) 注册获取 API Key；国内直连稳定，完成全流程演示与 60 道题评估总费用约 **0.5～2 元人民币** |
   | **智谱 BigModel（有免费层）** | `glm-4-flash` / `glm-4-plus` | `https://open.bigmodel.cn/api/paas/v4` | [智谱开放平台](https://open.bigmodel.cn/) 注册获取 Key；`glm-4-flash` 提供免费调用额度，零成本可跑通出题与批改 |
   | **阿里云百炼（通义千问）** | `qwen-plus` / `qwen-turbo` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | [阿里云百炼](https://bailian.console.aliyun.com/) 开通获取 Key；新账号通常赠送免费百万 Token 额度 |
   | **Google Gemini / OpenAI** | `gemini-2.5-flash` / `gpt-4o-mini` | 见 `.env.example` 注释 | 需对应平台 API Key 与可用网络环境 |
   | **本地 Ollama（纯离线免费）** | `qwen2.5:7b` | `http://127.0.0.1:11434/v1` | 本机安装 [Ollama](https://ollama.com/) 后执行 `ollama pull qwen2.5:7b`，无需外网与 API 费用（约需 6GB+ 内存/显存） |

2. **本地离线中文 OCR 深度学习模型**：
   - 扫描版 PDF 与图片文字识别使用 `pypdfium2`（PDFium 页面渲染）+ `rapidocr-onnxruntime`（PP-OCR ONNX 推理权重），在执行 `pip install -r backend/requirements.txt` 时自动随包安装至本地虚拟环境，**离线运行、无需额外下载权重或配置密钥**。

---

## 四、 快速体验与源码复现启动指南

### 方式 A：在线体验或下载免环境 Windows 安装包（零依赖即开即用）

- **在线直接体验**：浏览器打开 [**https://orrerylab.vip**](https://orrerylab.vip)
- **Windows 64 位安装包**：前往 [**GitHub Releases**](https://github.com/Galaxy-hub567/ai-stem-learning-platform/releases/latest) 下载：
  - `Orrery-Full-Setup-*-win-x64.exe`（全量离线版：内置本机 Python 后端、SQLite 数据库、异步 Worker 与离线中文 OCR，无需安装 Python 或 Node.js）；
  - `Orrery-Setup-*-win-x64.exe`（轻量云端桌面客户端，约 1 MB，默认直连在线服务，亦支持自定义切换服务器）。

### 方式 B：标准三终端源码启动（课程验收、Swagger `/docs` 与并发测试推荐）

- **运行环境要求**：Windows 10/11（或 macOS/Linux）、**Python 3.11 / 3.12**、**Node.js 20+**。

```powershell
# 0. 在仓库根目录复制环境变量模板，并按需编辑 .env 中的 LLM_API_KEY
Copy-Item .env.example .env

# 1. 创建后端独立虚拟环境、安装依赖并初始化 SQLite 数据库
#    （自动建表并灌入 32 省考情、30 章课标、4 个演示账号、30 套数理化试卷共 150 题及 3 本示范教材）
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\backend\.venv\Scripts\python.exe backend\init_db.py

# 2. 终端 1：启动独立 FastAPI HTTP 后端（接口交互文档：http://127.0.0.1:8000/docs）
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 3. 终端 2：启动独立异步 Worker 进程（处理 LLM 出题、错题变式、简答题批改与重启恢复）
cd backend
.\.venv\Scripts\python.exe worker.py

# 4. 终端 3：安装前端依赖并启动图形界面（浏览器访问：http://localhost:5173）
cd frontend
npm.cmd install
npm.cmd run dev
```

> **macOS / Linux 命令差异**：将 `.\backend\.venv\Scripts\python.exe` 替换为 `./backend/.venv/bin/python`，`Copy-Item` 替换为 `cp`，`npm.cmd` 替换为 `npm`。

### 方式 C：本机一体化桌面窗口源码启动（可选）

构建前端静态产物（`npm.cmd --prefix frontend run build`）后，直接运行 `.\backend\.venv\Scripts\python.exe launch_orrery.py`（或双击 `Orrery.bat`）即可在单机拉起无黑框独立应用窗口与内嵌后台 Worker。注意：`launch_orrery.py` 面向个人纯净使用默认设置 `ALLOW_DEMO_AUTH=false` 与 `SEED_DEMO_DATA=false`（数据独立存储于 `OrreryData/`）；若需在一体化窗口中启用 4 个课程演示账号，可在启动前设置 `$env:ALLOW_DEMO_AUTH="true"; $env:SEED_DEMO_DATA="true"`。

---

## 五、 自动化测试、三用户并发压测与模型评估

```powershell
# 1. 运行后端与跨模块自动化回归测试（使用独立临时 SQLite，无需外网模型密钥）
.\backend\.venv\Scripts\python.exe -m pytest -q

# 2. 运行前端单元测试、TypeScript 类型检查与生产构建验证
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build

# 3. 运行高考数理化 15 例确定性符号/数值/防注入基准测试
$env:PYTHONPATH="backend"; .\backend\.venv\Scripts\python.exe -m evals.gaokao_15_eval

# 4. 针对运行中的后端（需开启 ALLOW_DEMO_AUTH=true 与 SEED_DEMO_DATA=true）执行 3 学生并发交卷、越权拦截与非法输入验证
.\backend\.venv\Scripts\python.exe tests\concurrency_stress.py --base-url http://127.0.0.1:8000 --rounds 2

# 5. 选题 F 模型出题评估：调用真实 LLM 批量生成数理化试题（高于指导书 ≥30 题要求）并导出人工核验 CSV
.\backend\.venv\Scripts\python.exe eval\run_eval.py generate --prompt-version v2 --mcq 12 --short 3
# 人工按 eval/rubric_guide.md 填写 CSV 最后 6 列后，一键统计无效题比例（分子/分母/无法判定数）与分科报表：
.\backend\.venv\Scripts\python.exe eval\run_eval.py summarize eval\manual_rubric_v2.csv --out-md eval\eval_summary.md

# 6. 一键生成符合课程交付要求（<100MB、剔除虚拟环境/依赖/模型/构建产物与任何密钥）的干净源码压缩包
.\backend\.venv\Scripts\python.exe scripts\package_submission.py
```

---

## 六、 开源许可证声明与自行开发范围

本项目自身源代码采用 [**MIT License**](LICENSE) 开源；所引用的全部第三方开源库均为 **MIT / Apache-2.0 / BSD / ISC / SIL OFL** 宽松开源协议，无任何 AGPL 传染性依赖。遵循课程指导书「开源项目使用规则」，本项目未下载或套壳任何现成开源题库/在线测验完整项目。

### 1. 本组独立设计与自行完成的核心内容

1. **业务需求分析与系统数据模型（`backend/app/models.py`）**：面向选题 F 独立设计用户、班级、教材、学习资料、试卷（含乐观锁版本号）、题目（含结构化采分点 JSON）、答卷、逐题作答快照、个人错题本、自适应会话、FSRS 闪卡及异步任务队列表等完整关系模型。
2. **多源大模型结构化出题、变式巩固与简答批改引擎（`backend/app/llm/`、`backend/app/worker_handlers.py`）**：自行设计分省考情注入 Prompt（V1/V2）、JSON Schema 解析与自动纠错重试、独立 `worker.py` 状态机（`queued → running → succeeded / failed`）及进程重启遗留任务恢复逻辑。
3. **数理化确定性验算与扫描资料处理流水线（`backend/app/services/`）**：自行编写基于 SymPy/NumPy 的导数零点极值验算器、RK4 电磁场与力学能量守恒校验器、化学平衡与三维键角校验器、防 SSRF 网页正文提取及 PDF 文本/离线 OCR 多级解析器。
4. **教师端与学生端全套前端交互界面（`frontend/src/`）**：独立开发教师出题工坊、题库分页编辑器、简答人工复核台、班级学情面板，以及学生在线测验（含草稿恢复与版本冲突保护）、错题本变式训练、自适应难度刷题、三科动态仿真实验室、交互知识图谱与报告导出页面。
5. **测试、并发验收与人工评估工具链（`tests/`、`backend/tests/`、`eval/`）**：独立编写 3 用户并发提交与越权隔离压测脚本、400+ 项自动化回归测试及 30+ 题人工 Rubric 评估统计工具。

### 2. 第三方开源框架与组件清单

| 组件名称 | 项目链接 | 许可证 | 项目内使用范围 |
| :--- | :--- | :--- | :--- |
| FastAPI | https://github.com/fastapi/fastapi | MIT | 提供独立 HTTP RESTful API 路由、依赖注入与 `/docs` OpenAPI 文档 |
| Uvicorn | https://github.com/encode/uvicorn | BSD-3-Clause | ASGI HTTP 服务器运行后端应用 |
| Pydantic / pydantic-settings | https://github.com/pydantic/pydantic | MIT | 请求/响应数据结构强校验、LLM 结构化输出校验与 `.env` 配置加载 |
| SQLModel / SQLAlchemy | https://github.com/fastapi/sqlmodel | MIT | ORM 数据表映射、会话管理与 SQLite（WAL）/ PostgreSQL 持久化 |
| OpenAI Python SDK | https://github.com/openai/openai-python | Apache-2.0 | 作为统一客户端调用 DeepSeek / 通义千问 / 智谱 / OpenAI / Gemini / Ollama 兼容接口 |
| httpx | https://github.com/encode/httpx | BSD-3-Clause | HTTP 客户端、流式请求与带防 SSRF 校验的公开教学网页抓取 |
| pypdf | https://github.com/py-pdf/pypdf | BSD-3-Clause | 常规文本型 PDF 讲义与教材的页面文本提取 |
| pypdfium2 (`PDFium`) | https://github.com/pypdfium2-team/pypdfium2 | Apache-2.0 / BSD-3-Clause | 扫描版 PDF 页面光栅化渲染与 CMap 文本回退解析（替代 AGPL 组件，保持全栈宽松协议） |
| RapidOCR (`rapidocr-onnxruntime`) | https://github.com/RapidAI/RapidOCR | Apache-2.0 | 本地离线中文深度学习 OCR 模型推理（提取扫描讲义与试卷图片文字） |
| Pillow | https://github.com/python-pillow/Pillow | MIT-CMU | 上传题目截图与 OCR 图像预处理 |
| SymPy / NumPy | https://github.com/sympy/sympy / https://github.com/numpy/numpy | BSD-3-Clause | 高中数学符号求导/极值验算与物理常微分方程数值积分校验 |
| py-fsrs (`fsrs`) | https://github.com/open-spaced-repetition/py-fsrs | MIT | 错题与知识点闪卡的间隔重复记忆调度算法计算 |
| python-dotenv / python-multipart / tzdata | https://github.com/theskumar/python-dotenv | BSD-3-Clause / Apache-2.0 | 环境变量加载、Multipart 文件上传解析与跨平台 IANA 时区数据 |
| pytest | https://github.com/pytest-dev/pytest | MIT | 后端与集成自动化测试运行框架 |
| React / React DOM / React Router | https://github.com/facebook/react | MIT | 前端单页应用组件化视图与路由管理 |
| Vite / TypeScript | https://github.com/vitejs/vite / https://github.com/microsoft/TypeScript | MIT / Apache-2.0 | 前端开发服务器、TypeScript 类型编译与生产打包 |
| Tailwind CSS / PostCSS / Autoprefixer | https://github.com/tailwindlabs/tailwindcss | MIT | 前端响应式样式系统与亮/暗护眼纸张主题 |
| Axios | https://github.com/axios/axios | MIT | 前端 HTTP API 请求客户端与鉴权请求头（`Bearer` / `X-User-Id`）注入 |
| Apache ECharts | https://github.com/apache/echarts | Apache-2.0 | 历史得分趋势、知识点掌握雷达图、自适应难度曲线与离线中国 31 省考情地图 |
| KaTeX | https://github.com/KaTeX/KaTeX | MIT | 题干、解析、讲义与笔记中的数理化 LaTeX 公式渲染 |
| Mafs | https://github.com/stevenpetryk/mafs | MIT | 数学实验室交互式平面直角坐标系与函数曲线可视化基础组件 |
| D3 (`d3-force` / `d3-selection` / `d3-zoom`) | https://github.com/d3/d3-force | ISC | 30 章交互知识图谱力导向布局与缩放交互 |
| Base UI / cmdk / Sonner / Vaul / Resizable Panels / Motion / NumberFlow | https://github.com/mui/base-ui | MIT | 无障碍对话框、全局命令面板（`Ctrl+K`）、通知提示、抽屉与分栏动画交互原语 |
| Lucide React | https://github.com/lucide-icons/lucide | ISC | 界面矢量线性图标库 |
| LXGW WenKai Screen / Fontsource (Inter, JetBrains Mono, Noto Sans SC) | https://github.com/lxgw/LxgwWenKai-Screen | SIL OFL-1.1 / MIT | 阅读排版与代码/公式等宽开源字体 |
