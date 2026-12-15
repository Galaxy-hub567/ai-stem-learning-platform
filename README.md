# 「知序学堂 · ZhiXu AI 2.0」高中数理化分省个性化学习 AI 平台（选题 F）

《人工智能基础A》综合大作业旗舰级全栈软件系统。面向高中数学、物理、化学三大学科，提供 **星曜暗夜 / 明朗极简 / 暖纸护眼三主题引擎**、**离线中国 31 省互动高考考情地图与双省对比**、**30 章交互式知识图谱**、**Notion 式独立讲义与个人笔记工作台**、**拍照/截图多模态识题**、**考场 Canvas 电子演草板**、**全站常驻 AI 伴学助教（`Ctrl+K`）** 与 **57 个高隔离后端接口**。

## 核心功能全貌

- **全国 31 省市互动高考考情地图与双省对比（32 套考情档案）**：基于本地离线中国 GeoJSON（`/geo/china.json`）的 ECharts 互动地图，按「新课标 I 卷 / 新课标 II 卷 / 自主命题」分区着色，支持点击省份透视三科命题特点、双省横向对比与一键切换目标考区。
- **高一至高三 30/30 章新课标 100% 全覆盖与交互知识图谱**：
  - 备考总控台集成动态秒级高考倒计时、今日三步 AI 备考路径、ECharts 历史得分趋势与知识点掌握雷达图、30 章通关热力矩阵。
  - 独立「交互知识图谱」页支持力导向/环形布局与按个人掌握率着色，点击章节节点联动精读讲义、专题测验与 AI 助教。
- **Notion 式精读讲义与个人笔记工作台（独立专注模块 `/notes`）**：
  - 左侧聚合个人学习笔记与 **30 章官方精读讲义（全套 Markdown + LaTeX 公式表）**；右侧支持分屏/编辑/预览、公式快捷插入、AI 笔记助手（提炼速记 / 补全公式表 / 生成闪卡）与导出 `.md`，同时集成权威公开资源库与全题库检索。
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
├── backend/          # FastAPI 后端 API（57 路由）+ SQLModel(SQLite WAL) + 独立异步 worker.py
├── frontend/         # React 18 + Vite 6 + TypeScript + Tailwind + ECharts(含中国地图/图谱) + KaTeX
├── tests/            # pytest 全量自动化测试（16 项）+ 3 用户并发提交压测脚本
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

```powershell
# 1. 运行全量单元与接口自动化测试（15 项全通过）
.\backend\.venv\Scripts\python.exe -m pytest -v tests/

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
