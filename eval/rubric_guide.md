# 选题 F 人工模型评估标准（Rubric）与操作指南

对照《人工智能基础A》指导书「评估要求」：生成至少 30 道题目（本组建议生成 **45 道题**：数/理/化各 12 道单选 + 3 道解答题，并可额外抽 15 道做 V1 基线对照），由人工逐题核验并统计**无效题比例**。

## 一、事前约定的人工判定标准（三项全达标才判为“有效题”）

| CSV 字段 | 含义 | 填 `1`（达标） | 填 `0`（不达标） |
|---|---|---|---|
| `stem_clear_1_0` | 题干清晰度 | 条件完整、公式 LaTeX 渲染正常、表述无歧义、贴合目标省份课标 | 缺少关键已知条件、公式乱码、或表述含糊导致无法作答 |
| `options_valid_1_0` | 选项合理性（简答题可留空） | 4 个选项互斥、唯一正确答案、干扰项具有合理区分度 | 存在重复选项、两个以上等价正解、或明显无厘头选项 |
| `answer_correct_1_0` | 答案与解析准确性 | 标准答案计算/推导无误，与给定讲义及科学事实一致；简答题采分点总分等于满分 | 数值算错、方程式未配平、解析自相矛盾、或编造教材外的错误结论 |
| `is_valid_1_0_U` | 综合判定 | 三项全为 `1`（有效题） | 任一项为 `0`（无效题）；若存疑填 `U`（无法判定） |

## 二、建议失败案例分类标签（填入 `failure_category`）
1. `计算/推导错误`（数理化算错最终数值或漏解）
2. `双正解/选项歧义`（选择题存在两个等价正确选项或无正解）
3. `公式/格式缺陷`（LaTeX 语法错误导致渲染异常或 JSON 字段缺失）
4. `超纲/偏离考情`（偏离给定讲义或目标省份考纲要求）
5. `采分点不合理`（简答题 Rubric 漏关键步骤或分值与满分不符）

## 三、执行命令

```powershell
# 1. 批量生成 45 道题（V2 省份考情+校验版），自动导出 CSV
.\backend\.venv\Scripts\python.exe eval\run_eval.py generate --prompt-version v2 --mcq 12 --short 3

# （可选加分项）再用 V1 基线 Prompt 生成 15 道题做消融对比
.\backend\.venv\Scripts\python.exe eval\run_eval.py generate --prompt-version v1 --mcq 4 --short 1

# 2. 用 Excel 打开生成的 eval/manual_rubric_*.csv 逐题填写最后 6 列并保存

# 3. 一键计算无效题比例并生成 Markdown 统计表（直接贴进实验报告）
.\backend\.venv\Scripts\python.exe eval\run_eval.py summarize eval\manual_rubric_v2.csv --baseline eval\manual_rubric_v1.csv --out-md eval\eval_summary.md
```
