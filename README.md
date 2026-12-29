# 「知序学堂 · ZhiXu AI 3.0」高中数理化分省个性化学习 AI 平台（选题 F）

《人工智能基础A》综合大作业旗舰级全栈软件系统。面向高中数学、物理、化学三大学科，集成 **三大学科专属动态可视化实验室（数学函数导数/圆锥曲线图像引擎、物理力学与电磁学动画仿真、化学 3D 可旋转分子构型与平衡/原电池模拟）**、**整本课本导入、全书分析与 SSE 实时 AI 精讲**、**个性化动态资源推送流**、**教师/学生真实登录注册与班级邀请码管理**、**离线中国 31 省互动高考考情地图**、**30 章交互知识图谱** 与 **Notion 式讲义笔记工作台**（共 **73 个高隔离后端接口**）。

## 核心功能全貌

- **数学 / 物理 / 化学三大学科学习馆与动态可视化引擎（`/subjects/math|physics|chemistry`）**：
  - **数学馆**：交互式函数与微积分/圆锥曲线图像引擎（自定义表达式、参数滑块、一阶导数 $f'(x)$ 叠加、可拖拽动态切线与斜率、定积分面积阴影与圆锥曲线焦点演示）。
  - **物理馆**：力学（斜面滑块、平抛、一维动量碰撞）与电磁学（匀强磁场洛伦兹力轨迹与半径/周期计算、导体棒切割）实时物理仿真动画。
  - **化学馆**：8 种 3D 可自由拖拽旋转分子与 FCC 晶胞模型（$\text{CH}_4/\text{NH}_3/\text{H}_2\text{O}/\text{BF}_3/\text{CO}_2/\text{C}_2\text{H}_4/\text{C}_6\text{H}_6$/晶胞）、动态化学平衡速率曲线与原电池离子迁移演示。
  - 每个学科馆与首页均接入**个性化动态资源推送流（`GET /api/resources/feed`）**，按省份与薄弱点靶向推送精读讲义、公开课、专题卷与教材。
- **整本课本导入、全书深度分析与 SSE 实时 AI 精讲（`/textbooks`）**：内置数理化 3 本多章精讲教材，支持上传整本 PDF/DOCX/TXT/MD 自动分章、AI 全书结构与公式分析、按章节切换风格发起实时打字机流式精讲与追问。
- **真实登录注册与班级管理（`/auth`、`/classes`、`/teacher/classes`）**：支持学生/教师真实注册登录（PBKDF2 加密 + Bearer Token，兼容演示账号一键体验，默认密码 `123456`）；教师可创建班级生成 6 位邀请码（内置示范班 `ZX2026`）、查看花名册与全班高频薄弱点，学生凭邀请码入班。
- **全国 31 省市互动高考考情地图与双省对比（32 套考情档案）**：基于本地离线中国 GeoJSON（`/geo/china.json`）的 ECharts 互动地图，按「新课标 I 卷 / 新课标 II 卷 / 自主命题」分区着色，支持点击省份透视三科命题特点、双省横向对比与一键切换目标考区。
- **高一至高三 30/30 章新课标 100% 全覆盖与交互知识图谱**：
  - 备考总控台集成动态秒级高考倒计时、今日三步 AI 备考路径、ECharts 历史得分趋势与知识点掌握雷达图、30 章通关热力矩阵。
  - 独立「交互知识图谱」页支持力导向/环形布局与按个人掌握率着色，点击章节节点联动精读讲义、专题测验与 AI 助教。
- **Notion 式精读讲义与个人笔记工作台（独立专注模块 `/notes`）**：
  - 默认纯编译精读排版视图（移动端公式表格自适应分组，点击编辑才展示源码），左侧聚合个人笔记与 **30 章官方精读讲义**，右侧支持 AI 提炼速记/公式补全/闪卡生成与导出 `.md`。
- **四大可溯源学习资料与试卷获取通道**：
  1. **权威公开资源库导航**：直达国家中小学智慧教育平台、人教社、B 站名师专题课（一数 / 黄夫人 / 李永乐 / 一化儿）、公开真题检索与知乎专栏，教师端防重一键收录。
  2. **公开教学网页 URL 一键抓取**：内建防 SSRF 校验（含重定向逐跳 IP/DNS 拦截），自动清洗正文入库并直连 AI 出题。
  3. **成套试卷 CSV / Markdown 批量导入**：可下载标准模板、本地文件载入并可选立即发布。
  4. **零手头资料 AI 按考纲生成专题讲义**：按「目标省份 + 教材章节」异步生成结构化 Markdown + LaTeX 讲义。
- **全链路沉浸式 AI 伴学与实战演练**：
  - **拍照/截图多模态识题（`/snap`）**：支持拖拽、上传、`Ctrl+V` 粘贴截图及 3 科真题一键演示，输出分步公式推导、避坑清单并支持一键转存 Notion 笔记。
  - **全站常驻 AI 伴学助教（`Ctrl+K`）** 与 **单题 AI 导师追问**：配置 BYOK Key 即调用实时大模型（GPT/DeepSeek/通义千问/智谱/Gemini/Ollama），未配 Key 时自动启用内置智能演示引擎，零门槛全流程可演示。
  - **沉浸式考场电子演草板**：在线测验内置可切换 HTML5 Canvas 草稿纸（三色画笔、橡皮擦、撤销、清空），支持鼠标与触屏推演。
- **零空章开箱预置库**：内置 **30 套高中数理化已发布专题卷（新库 150 道含 LaTeX 公式与采分点试题）**、**30 份站内精读讲义 + 14 项权威公开资源**与 **4 个测试账号**（`teacher_1` / `student_a` / `student_b` / `student_c`）。

## 目录结构

```text
ai-course-project-F/
├── backend/          # FastAPI 后端 API（73 路由）+ SQLModel(SQLite WAL) + 独立异步 worker.py
├── frontend/         # React 18 + Vite 6 + TypeScript + Tailwind + ECharts + 3D/物理/函数仿真引擎 + KaTeX
├── tests/            # 集成测试和 3 用户并发提交压测脚本，后端专项测试位于 backend/tests/
├── eval/             # 模型生成题目人工评估记录、指标统计与失败案例分析
├── sample_data/      # 高中数理化示例讲义（TXT/MD）
├── uploads/          # 运行时上传资料目录（不纳入 Git）
├── exports/          # 运行时导出报告目录（不纳入 Git）
├── docs/             # 架构图、方案文档与实验截图
├── .env.example      # 环境变量与多模型接入模板
└── README.md
```

## 多模型接入（BYOK）说明

系统统一基于 OpenAI 兼容协议封装多模型适配层，支持使用者在**前端「模型设置」页**或**后端 `.env`** 自由选择并接入自己的 API：

| 厂商类型 | 支持模型示例 | Base URL 示例 |
|---|---|---|
| OpenAI (GPT) | `gpt-4o-mini` / `gpt-4.1-mini` | `https://api.openai.com/v1` |
| 国产大模型 - DeepSeek | `deepseek-chat` | `https://api.deepseek.com/v1` |
| 国产大模型 - 通义千问 | `qwen-plus` / `qwen-max` | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 国产大模型 - 智谱 | `glm-4-flash` / `glm-4-plus` | `https://open.bigmodel.cn/api/paas/v4` |
| Google Gemini | `gemini-2.5-flash` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| 本地离线 Ollama | `qwen2.5:7b` | `http://127.0.0.1:11434/v1` |

> 安全约定：用户填写的 API Key 仅保存在后端受控配置中，日志与接口响应均做脱敏处理，严禁将真实 `.env` 密钥提交至 Git 仓库。

## 完整三终端启动指南（Windows PowerShell）

```powershell
# 首次初始化后端虚拟环境、依赖与数据库（自动灌入 32 考区、30 章节、24 份资源、12 套试卷共 60 题）
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python init_db.py

# 终端 1：启动 FastAPI HTTP 后端（Swagger 文档：http://127.0.0.1:8000/docs）
uvicorn app.main:app --reload --port 8000

# 终端 2：启动独立异步 Worker（处理 AI 出题、AI 讲义、错题变式、自适应补题与简答题评分）
.\.venv\Scripts\Activate.ps1
python worker.py

# 终端 3：启动 React + Vite 商业级前端（访问地址：http://localhost:5173）
cd ..\frontend
npm.cmd install
npm.cmd run dev
```

## 自动化测试、并发压测与模型评估

本地回归范围和已知限制见[首轮复评](docs/commercial-review.md)与[第二轮升级报告](docs/commercial-review-round2.md)。在仓库根目录可单独检查前端、首屏脚本体积和试卷列表性能，无需配置模型密钥。

```powershell
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
node frontend/scripts/measure-entry.mjs
# 使用临时 SQLite 库，需空闲的本机 18523 端口
.\backend\.venv\Scripts\python.exe -I backend/evals/benchmark_quiz_list.py
```

```powershell
# 1. 在仓库根目录运行 backend/tests/ 和 tests/ 两套测试
.\backend\.venv\Scripts\python.exe -m pytest -q

# 2. 针对运行中的后端执行 3 用户并发提交、越权隔离与非法输入验证
.\backend\.venv\Scripts\python.exe tests/concurrency_stress.py --base-url http://127.0.0.1:8000 --rounds 2

# 3. 批量生成 45 道数理化评估题并导出人工 Rubric CSV（详见 eval/rubric_guide.md）
.\backend\.venv\Scripts\python.exe eval/run_eval.py generate --prompt-version v2 --mcq 12 --short 3
.\backend\.venv\Scripts\python.exe eval/run_eval.py summarize eval/manual_rubric_v2.csv --out-md eval/eval_summary.md
```

## 开源组件与许可证登记

| 组件名称 | 用途 | 许可证 | 项目地址 |
|---|---|---|---|
| FastAPI | 独立 HTTP 后端框架 | MIT | https://github.com/fastapi/fastapi |
| SQLModel | ORM 与 SQLite 映射 | MIT | https://github.com/fastapi/sqlmodel |
| OpenAI Python SDK | 统一多模型 API 协议客户端 | Apache-2.0 | https://github.com/openai/openai-python |
| httpx | HTTP 客户端与安全网页抓取 | BSD-3-Clause | https://github.com/encode/httpx |
| pypdf | PDF 文本提取 | BSD-3-Clause | https://github.com/py-pdf/pypdf |
| React / Vite / TypeScript | 前端应用框架与构建工具 | MIT | https://github.com/vitejs/vite |
| Tailwind CSS | 原子化样式与护眼暖纸主题 | MIT | https://github.com/tailwindlabs/tailwindcss |
| ECharts | 成绩趋势、知识点雷达图与难度轨迹图 | Apache-2.0 | https://github.com/apache/echarts |
| KaTeX | 高中数理化 LaTeX 公式实时渲染 | MIT | https://github.com/KaTeX/KaTeX |
| Lucide React | 线性图标库 | ISC | https://github.com/lucide-icons/lucide |
| Axios | HTTP 请求与 `X-User-Id` 拦截器 | MIT | https://github.com/axios/axios |
