"""
Batch STEM Question Generation & Manual Rubric Evaluation Summary Tool (Topic F).

Supports:
1) `generate`: Batch-generate 45~60 high-school Math/Physics/Chemistry questions using any
   OpenAI-compatible LLM (via .env or CLI args), supporting prompt_version=v1/v2 for ablation,
   and export an Excel-ready UTF-8-BOM CSV for manual rubric scoring.
2) `summarize`: Parse manually scored CSV(s), compute the exact Topic F metric:
       无效题比例 = 不满足预先约定标准的题数 / 总题数
   reporting numerator, denominator, undetermined count, per-subject breakdown, failure categories,
   and optional V1 vs V2 comparison Markdown table for the final report.

Examples:
    # Generate 45 questions (15 per subject: 12 MCQ + 3 Short) with V2 prompt
    .\\backend\\.venv\\Scripts\\python.exe eval\\run_eval.py generate --prompt-version v2 --mcq 12 --short 3

    # Summarize manually scored CSV (optionally comparing against V1 baseline)
    .\\backend\\.venv\\Scripts\\python.exe eval\\run_eval.py summarize eval\\manual_rubric_v2.csv --baseline eval\\manual_rubric_v1.csv
"""
import argparse
import csv
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Optional

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

from sqlmodel import Session, create_engine, select

from app.config import settings
from app.database import engine
from app.llm.prompts import build_quiz_generation_prompts
from app.llm.providers import ResolvedLLMConfig, mask_api_key, resolve_base_url
from app.llm.service import generate_questions_with_llm
from app.models import ProvinceProfile, UserLLMConfig
from init_db import seed_all


EVAL_TASKS = [
    ("math", "GD", PROJECT_ROOT / "sample_data" / "math_derivatives.md"),
    ("physics", "ZJ", PROJECT_ROOT / "sample_data" / "physics_mechanics.md"),
    ("chemistry", "SD", PROJECT_ROOT / "sample_data" / "chemistry_equilibrium.md"),
]

CSV_COLUMNS = [
    "eval_id",
    "prompt_version",
    "model_name",
    "subject",
    "province_code",
    "q_type",
    "difficulty",
    "knowledge_point",
    "stem",
    "options_text",
    "answer",
    "explanation",
    "rubric_text",
    # Manual review columns (fill 1=达标, 0=不达标, U=无法判定)
    "stem_clear_1_0",
    "options_valid_1_0",
    "answer_correct_1_0",
    "is_valid_1_0_U",
    "failure_category",
    "reviewer_notes",
]


def _resolve_saved_local_byok() -> Optional[tuple[str, str, str, str]]:
    """Fallback to a locally saved Orrery BYOK config (UI settings) when .env has no LLM_API_KEY."""
    candidates = [
        PROJECT_ROOT / "app.db",
        PROJECT_ROOT / "OrreryData" / "orrery.db",
        Path(os.environ.get("APPDATA") or Path.home()) / "Orrery" / "orrery.db",
    ]
    for db_file in candidates:
        if not db_file.is_file():
            continue
        try:
            eng = create_engine(f"sqlite:///{db_file.as_posix()}")
            with Session(eng) as s:
                for row in s.exec(select(UserLLMConfig)).all():
                    key = (row.api_key or "").strip()
                    if row.provider in {"ollama", "codex_cli"} or (key and key != "your_api_key_here"):
                        model = row.model_name
                        if row.provider == "deepseek" and model == "deepseek-reasoner":
                            model = "deepseek-chat"
                        return row.provider, row.base_url, model, key
        except Exception:
            continue
    return None


def _csv_has_manual_scores(csv_path: Path) -> bool:
    if not csv_path.is_file():
        return False
    try:
        with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                if any(
                    (row.get(col) or "").strip()
                    for col in ("stem_clear_1_0", "options_valid_1_0", "answer_correct_1_0", "is_valid_1_0_U")
                ):
                    return True
    except Exception:
        return False
    return False


def cmd_generate(args) -> None:
    seed_all()
    provider = args.provider or settings.llm_provider
    base_url = resolve_base_url(provider, args.base_url or settings.llm_base_url)
    api_key = args.api_key or settings.llm_api_key
    model_name = args.model or settings.llm_model

    if provider not in {"ollama", "codex_cli"} and (not api_key or api_key == "your_api_key_here"):
        saved = _resolve_saved_local_byok()
        if saved:
            s_prov, s_url, s_model, s_key = saved
            provider = args.provider or s_prov
            base_url = resolve_base_url(provider, args.base_url or s_url)
            model_name = args.model or s_model
            api_key = s_key
            print(
                f"[eval] Using saved local Orrery BYOK config: provider={provider}, "
                f"model={model_name}, key={mask_api_key(api_key)}"
            )
        else:
            print("ERROR: 请先在 .env 中配置 LLM_API_KEY、在软件模型设置页保存密钥，或通过 --api-key 参数传入。", file=sys.stderr)
            sys.exit(1)

    cfg = ResolvedLLMConfig(
        source="eval_cli",
        provider=provider,
        base_url=base_url,
        model_name=model_name,
        api_key=api_key or "ollama",
        temperature=args.temperature,
    )

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    tag = f"{args.prompt_version}_{datetime.now().strftime('%Y%m%d_%H%M')}"
    canonical_csv = Path(args.out_csv) if args.out_csv else (out_dir / f"manual_rubric_{args.prompt_version}.csv")
    if not args.out_csv and _csv_has_manual_scores(canonical_csv):
        csv_out = out_dir / f"manual_rubric_{tag}.csv"
        json_out = out_dir / f"generated_{tag}.json"
        print(f"[eval] 检测到 {canonical_csv.name} 已含人工标注，新草稿将另存为 {csv_out.name}")
    else:
        csv_out = canonical_csv
        json_out = out_dir / f"generated_{args.prompt_version}.json"

    all_rows = []
    idx = 1

    with Session(engine) as session:
        for subject, prov_code, sample_path in EVAL_TASKS:
            prov = session.get(ProvinceProfile, prov_code)
            material_text = sample_path.read_text(encoding="utf-8")
            # Split into batches of <= 5 questions per call for higher quality & lower token truncation
            remaining_mcq = args.mcq
            remaining_short = args.short
            batch_no = 1

            while remaining_mcq > 0 or remaining_short > 0:
                b_mcq = min(4, remaining_mcq)
                b_short = min(1, remaining_short) if remaining_short > 0 else 0
                if b_mcq == 0 and b_short > 0:
                    b_short = min(3, remaining_short)
                diff = ((batch_no - 1) % 3) + 1

                print(
                    f"[eval] Generating {subject}/{prov_code} ({args.prompt_version}) "
                    f"batch #{batch_no}: mcq={b_mcq}, short={b_short}, diff={diff}..."
                )
                sys_p, user_p = build_quiz_generation_prompts(
                    subject=subject,
                    material_text=material_text,
                    province=prov,
                    mcq_count=b_mcq,
                    short_count=b_short,
                    difficulty=diff,
                    prompt_version=args.prompt_version,
                )
                qs = generate_questions_with_llm(cfg, sys_p, user_p, max_retries=2)
                for q in qs:
                    opts_str = " | ".join(f"{chr(65+i)}. {o}" for i, o in enumerate(q.options))
                    rubric_str = "; ".join(f"{r.step}({r.points}分)" for r in q.rubric)
                    all_rows.append(
                        {
                            "eval_id": f"Q{idx:03d}",
                            "prompt_version": args.prompt_version,
                            "model_name": model_name,
                            "subject": subject,
                            "province_code": prov_code,
                            "q_type": q.q_type,
                            "difficulty": q.difficulty,
                            "knowledge_point": q.knowledge_point,
                            "stem": q.stem,
                            "options_text": opts_str,
                            "answer": q.answer,
                            "explanation": q.explanation,
                            "rubric_text": rubric_str,
                            "stem_clear_1_0": "",
                            "options_valid_1_0": "",
                            "answer_correct_1_0": "",
                            "is_valid_1_0_U": "",
                            "failure_category": "",
                            "reviewer_notes": "",
                        }
                    )
                    idx += 1

                remaining_mcq -= b_mcq
                remaining_short -= b_short
                batch_no += 1

    meta = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "provider": provider,
        "model_name": model_name,
        "prompt_version": args.prompt_version,
        "temperature": args.temperature,
        "total_generated": len(all_rows),
        "questions": all_rows,
    }
    json_out.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    with csv_out.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=CSV_COLUMNS)
        writer.writeheader()
        writer.writerows(all_rows)

    print(f"\nDone! Generated {len(all_rows)} questions.")
    print(f"  JSON archive: {json_out}")
    print(f"  Manual CSV  : {csv_out} (用 Excel 打开填写后运行 summarize 子命令统计指标)")


def _analyze_csv(csv_path: Path) -> dict:
    total = 0
    valid = 0
    invalid = 0
    undetermined = 0
    by_subject = defaultdict(lambda: {"total": 0, "valid": 0, "invalid": 0, "undetermined": 0})
    failures = Counter()
    defect_flags = Counter()
    model_names = set()
    prompt_versions = set()

    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            total += 1
            sub = (row.get("subject") or "unknown").strip()
            by_subject[sub]["total"] += 1
            if row.get("model_name"):
                model_names.add(row["model_name"].strip())
            if row.get("prompt_version"):
                prompt_versions.add(row["prompt_version"].strip())

            s_clear = (row.get("stem_clear_1_0") or "").strip().upper()
            o_valid = (row.get("options_valid_1_0") or "").strip().upper()
            a_corr = (row.get("answer_correct_1_0") or "").strip().upper()
            flag = (row.get("is_valid_1_0_U") or "").strip().upper()

            if s_clear == "0":
                defect_flags["题干不清晰/缺前提"] += 1
            if o_valid == "0":
                defect_flags["选项重复/双正解/干扰项异常"] += 1
            if a_corr == "0":
                defect_flags["答案或解析计算/事实错误"] += 1

            # Derive validity if is_valid_1_0_U left blank but 3 sub-criteria filled
            if not flag and any([s_clear, o_valid, a_corr]):
                if "U" in (s_clear, o_valid, a_corr):
                    flag = "U"
                elif "0" in (s_clear, o_valid, a_corr):
                    flag = "0"
                elif s_clear == "1" and a_corr == "1" and o_valid in ("1", ""):
                    flag = "1"

            if flag == "1":
                valid += 1
                by_subject[sub]["valid"] += 1
            elif flag == "0":
                invalid += 1
                by_subject[sub]["invalid"] += 1
                cat = (row.get("failure_category") or "未分类缺陷").strip()
                failures[cat] += 1
            else:
                undetermined += 1
                by_subject[sub]["undetermined"] += 1

    evaluable = total - undetermined
    invalid_ratio = (invalid / total * 100.0) if total > 0 else 0.0
    valid_ratio = (valid / evaluable * 100.0) if evaluable > 0 else 0.0
    return {
        "file": csv_path.name,
        "models": sorted(model_names),
        "prompt_versions": sorted(prompt_versions),
        "total": total,
        "valid": valid,
        "invalid": invalid,
        "undetermined": undetermined,
        "invalid_ratio_pct": round(invalid_ratio, 2),
        "valid_ratio_evaluable_pct": round(valid_ratio, 2),
        "by_subject": dict(by_subject),
        "defect_flags": dict(defect_flags),
        "failure_categories": dict(failures),
    }


def cmd_summarize(args) -> None:
    main_stats = _analyze_csv(Path(args.csv_path))
    base_stats: Optional[dict] = _analyze_csv(Path(args.baseline)) if args.baseline else None

    lines = [
        "# 选题 F 模型生成题目人工评估统计报告",
        "",
        f"- **统计日期**：{datetime.now().strftime('%Y-%m-%d %H:%M')}",
        f"- **评估文件**：`{main_stats['file']}`",
        f"- **模型版本**：{', '.join(main_stats['models']) or '未标注'}",
        f"- **Prompt 版本**：{', '.join(main_stats['prompt_versions']) or '未标注'}",
        "",
        "## 一、核心指标汇总（严格对应指导书公式）",
        "",
        "- **公式**：`无效题比例 = 不满足预先约定的题干、选项或答案正确性标准的题数 / 总题数`",
        f"- **分子（无效题数）**：{main_stats['invalid']}",
        f"- **分母（总题数）**：{main_stats['total']}",
        f"- **无法判定样本数**：{main_stats['undetermined']}",
        f"- **有效题数**：{main_stats['valid']}（可判定样本有效率：{main_stats['valid_ratio_evaluable_pct']}%）",
        f"- **无效题比例**：**{main_stats['invalid_ratio_pct']}%**（{main_stats['invalid']} / {main_stats['total']}）",
        "",
        "## 二、分学科统计",
        "",
        "| 学科 | 总题数 | 有效题数 | 无效题数 | 无法判定 | 无效题比例 |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for sub, st in sorted(main_stats["by_subject"].items()):
        r = round((st["invalid"] / st["total"]) * 100, 2) if st["total"] > 0 else 0.0
        lines.append(f"| {sub} | {st['total']} | {st['valid']} | {st['invalid']} | {st['undetermined']} | {r}% |")

    if main_stats["defect_flags"] or main_stats["failure_categories"]:
        lines.extend(["", "## 三、缺陷维度与失败类型分布", ""])
        for k, v in main_stats["defect_flags"].items():
            lines.append(f"- 维度缺陷 **{k}**：{v} 题")
        for k, v in main_stats["failure_categories"].items():
            lines.append(f"- 失败分类 **{k}**：{v} 题")

    if base_stats:
        delta = round(base_stats["invalid_ratio_pct"] - main_stats["invalid_ratio_pct"], 2)
        lines.extend(
            [
                "",
                "## 四、V1（基线）vs V2（省份考情+LaTeX校验）消融对比",
                "",
                "| 版本 | 总题数 | 无效题数 | 无法判定 | 无效题比例 | 相对基线变化 |",
                "|---|---:|---:|---:|---:|---:|",
                f"| 基线（{','.join(base_stats['prompt_versions']) or 'V1'}） | {base_stats['total']} | {base_stats['invalid']} | {base_stats['undetermined']} | {base_stats['invalid_ratio_pct']}% | - |",
                f"| 优化版（{','.join(main_stats['prompt_versions']) or 'V2'}） | {main_stats['total']} | {main_stats['invalid']} | {main_stats['undetermined']} | {main_stats['invalid_ratio_pct']}% | {'下降' if delta >= 0 else '上升'} {abs(delta)} 个百分点 |",
            ]
        )

    md_text = "\n".join(lines)
    print(md_text)

    if args.out_md:
        out_p = Path(args.out_md)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(md_text, encoding="utf-8")
        print(f"\nMarkdown report saved to: {out_p}")


def main():
    parser = argparse.ArgumentParser(description="Topic F LLM evaluation tool")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_gen = sub.add_parser("generate", help="Batch-generate STEM questions and export rubric CSV")
    p_gen.add_argument("--provider", default=None)
    p_gen.add_argument("--base-url", default=None)
    p_gen.add_argument("--api-key", default=None)
    p_gen.add_argument("--model", default=None)
    p_gen.add_argument("--prompt-version", choices=["v1", "v2"], default="v2")
    p_gen.add_argument("--mcq", type=int, default=12, help="MCQs per subject (default 12 x 3 = 36)")
    p_gen.add_argument("--short", type=int, default=3, help="Short answers per subject (default 3 x 3 = 9)")
    p_gen.add_argument("--temperature", type=float, default=0.3)
    p_gen.add_argument("--out-dir", default=str(PROJECT_ROOT / "eval"))
    p_gen.add_argument("--out-csv", default=None, help="Optional explicit output CSV path")
    p_gen.set_defaults(func=cmd_generate)

    p_sum = sub.add_parser("summarize", help="Summarize manually graded CSV and compute invalid ratio")
    p_sum.add_argument("csv_path", help="Path to manually scored CSV")
    p_sum.add_argument("--baseline", default=None, help="Optional V1 baseline CSV for ablation comparison")
    p_sum.add_argument("--out-md", default=None, help="Optional path to save Markdown summary")
    p_sum.set_defaults(func=cmd_summarize)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
