# 高中数理化分省个性化学习 AI 平台（选题 F）

《人工智能基础A》综合大作业项目仓库。系统面向高中数学、物理、化学学科，结合不同省份高考考情档案，支持资料上传、多模型自主接入（BYOK）、异步出题、在线测验、错题变式巩固、自适应刷题、解答题按步骤采分点评分及学习报告导出。

## 目录结构

```text
ai-course-project-F/
├── backend/          # FastAPI 后端 API + SQLModel + 独立异步 worker.py（成员 A）
├── frontend/         # React + Vite + TypeScript + Tailwind + ECharts（成员 B）
├── tests/            # pytest 接口/异常测试 + 3 用户并发提交验证脚本（成员 B）
├── eval/             # 模型生成题目人工评估记录、指标统计与失败案例分析（成员 B）
├── sample_data/      # 无隐私高中数理化示例讲义（TXT/MD）
├── uploads/          # 运行时上传资料目录（不纳入 Git）
├── exports/          # 运行时导出报告目录（不纳入 Git）
├── docs/             # 架构图、方案文档与实验截图 1~7
├── .env.example      # 环境变量与多模型接入模板
└── README.md
```

## 多模型接入（BYOK）说明

系统统一基于 OpenAI 兼容协议封装多模型适配层，支持使用者在**前端配置页**或**后端 `.env`** 自由选择并接入自己的 API：

| 厂商类型 | 支持模型示例 | Base URL 示例 |
|---|---|---|
| OpenAI (GPT) | `gpt-4o-mini` / `gpt-4.1-mini` | `https://api.openai.com/v1` |
| 国产大模型 - DeepSeek | `deepseek-chat` | `https://api.deepseek.com/v1` |
| 国产大模型 - 通义千问 | `qwen-plus` / `qwen-max` | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 国产大模型 - 智谱 | `glm-4-flash` / `glm-4-plus` | `https://open.bigmodel.cn/api/paas/v4` |
| Google Gemini | `gemini-2.5-flash` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| 本地离线 Ollama | `qwen2.5:7b` | `http://127.0.0.1:11434/v1` |

> 安全约定：用户填写的 API Key 仅保存在后端受控配置/会话中，日志与接口响应均做脱敏处理，严禁将真实 `.env` 密钥提交至 Git 仓库。

## 完整三终端启动指南（Windows PowerShell）

```powershell
# 首次初始化后端虚拟环境、依赖与数据库（含 6 省考情、4 个测试用户、示例资料与三科示范试卷）
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python init_db.py

# 终端 1：启动 FastAPI HTTP 后端（Swagger 文档：http://127.0.0.1:8000/docs）
uvicorn app.main:app --reload --port 8000

# 终端 2：启动独立异步 Worker（处理 AI 出题、错题变式、自适应补题与简答题评分）
.\.venv\Scripts\Activate.ps1
python worker.py

# 终端 3：启动 React + Vite 商业级前端（访问地址：http://localhost:5173）
cd ..\frontend
npm.cmd install
npm.cmd run dev
```

## 自动化测试、并发压测与模型评估

```powershell
# 1. 运行全量单元与接口自动化测试
.\backend\.venv\Scripts\python.exe -m pytest -v tests/

# 2. 针对运行中的后端执行 3 用户并发提交、越权隔离与非法输入验证（用于截图 6 / 7）
.\backend\.venv\Scripts\python.exe tests/concurrency_stress.py --base-url http://127.0.0.1:8000 --rounds 2

# 3. 批量生成 45 道数理化评估题并导出人工 Rubric CSV（详见 eval/rubric_guide.md）
.\backend\.venv\Scripts\python.exe eval/run_eval.py generate --prompt-version v2 --mcq 12 --short 3
.\backend\.venv\Scripts\python.exe eval/run_eval.py summarize eval/manual_rubric_v2.csv --out-md eval/eval_summary.md
```

## 开源组件与许可证登记（随开发持续补充）

| 组件名称 | 用途 | 许可证 | 项目地址 |
|---|---|---|---|
| FastAPI | 独立 HTTP 后端框架 | MIT | https://github.com/fastapi/fastapi |
| SQLModel | ORM 与 SQLite 映射 | MIT | https://github.com/fastapi/sqlmodel |
| OpenAI Python SDK | 统一多模型 API 协议客户端 | Apache-2.0 | https://github.com/openai/openai-python |
| pypdf | PDF 文本提取 | BSD-3-Clause | https://github.com/py-pdf/pypdf |
| React / Vite / TypeScript | 前端应用框架与构建工具 | MIT | https://github.com/vitejs/vite |
| Tailwind CSS | 原子化样式与护眼暖纸主题 | MIT | https://github.com/tailwindlabs/tailwindcss |
| ECharts | 成绩趋势、知识点雷达图与难度轨迹图 | Apache-2.0 | https://github.com/apache/echarts |
| KaTeX | 高中数理化 LaTeX 公式实时渲染 | MIT | https://github.com/KaTeX/KaTeX |
| Lucide React | 线性图标库 | ISC | https://github.com/lucide-icons/lucide |
| Axios | HTTP 请求与 `X-User-Id` 拦截器 | MIT | https://github.com/axios/axios |
