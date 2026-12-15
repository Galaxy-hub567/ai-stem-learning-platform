# 「知序学堂」高中数理化分省个性化学习 AI 平台（选题 F）

《人工智能基础A》综合大作业全栈软件系统。面向高中数学、物理、化学三大学科，覆盖**全国 31 省市高考考情 + 全国通用课标**与**高一至高三 30 章新课标完整教材体系**，支持四大数据与试卷可溯源获取通道、多模型自主接入（BYOK）、异步 AI 出题与专题讲义生成、在线测验、单题 AI 导师多轮追问、错题变式巩固、Level 1~3 自适应刷题、简答题按步骤采分点评分及学习诊断报告导出。

## 核心功能全貌

- **全国 31 省市高考考情中心（32 套考情档案）**：按「新课标 I 卷 / 新课标 II 卷 / 自主命题 / 全国通用」分组检索，呈现各省选科模式、教材版本及数理化高频考点，一键切换目标考区。
- **高一至高三 30 章新课标教材体系与备考驾驶舱**：学生端首页集成高考倒计时、今日三步个性化备考计划、30 章教材掌握矩阵、ECharts 历史得分趋势与知识点掌握雷达图。
- **四大可溯源学习资料与试卷获取通道**：
  1. **权威公开资源库导航**：直达国家中小学智慧教育平台电子教材/同步微课、人民教育出版社、B 站名师专题课（一数 / 黄夫人 / 李永乐 / 一化儿）、公开真题检索与知乎专栏，教师端支持一键收录至本校库。
  2. **公开教学网页 URL 一键抓取**：内建防 SSRF 校验（含重定向逐跳校验），自动清洗正文入库并直接用于 AI 出题。
  3. **成套试卷 CSV / Markdown 批量导入**：提供可下载的标准模板与文件载入，支持 LaTeX 公式、难度、采分点 rubric 一次性建卷并可选立即发布。
  4. **零手头资料 AI 按考纲生成专题讲义**：按「目标省份 + 教材章节」异步生成结构化 Markdown + LaTeX 复习讲义。
- **单题 AI 导师多轮追问**：测验复盘、错题本、自适应刷题作答后均可一键打开抽屉式 AI 导师，围绕当前题目、标准解析与个人错答开展多轮公式推理答疑（按学生 ID 严格隔离）。
- **开箱即用丰富预置库**：内置 **12 套高中数理化已发布专题卷（60 道含 LaTeX 公式与采分点试题）**、**24 份可溯源教学资源**与 **4 个测试账号**（`teacher_1` / `student_a` / `student_b` / `student_c`）。

## 目录结构

```text
ai-course-project-F/
├── backend/          # FastAPI 后端 API（50 路由）+ SQLModel(SQLite WAL) + 独立异步 worker.py
├── frontend/         # React 18 + Vite 6 + TypeScript + Tailwind + ECharts + KaTeX 商用级前端
├── tests/            # pytest 全量自动化测试（15 项）+ 3 用户并发提交压测脚本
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
