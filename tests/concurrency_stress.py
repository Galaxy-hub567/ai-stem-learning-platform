"""
3-User Concurrent Quiz Submission, Isolation & Error-Handling Verification Script.
Designed for course acceptance testing & Report Screenshots 6 & 7.

Usage (ensure FastAPI backend is running on http://127.0.0.1:8000):
    .\\backend\\.venv\\Scripts\\python.exe tests\\concurrency_stress.py --base-url http://127.0.0.1:8000 --rounds 2
"""
import argparse
import json
import platform
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import httpx

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


def run_stress(base_url: str, rounds: int, output_json: Path) -> bool:
    base = base_url.rstrip("/")
    print("=" * 72)
    print(f"3-User Concurrent Acceptance & Isolation Test | Target: {base}")
    print(f"OS: {platform.platform()} | Python: {platform.python_version()} | Rounds: {rounds}")
    print("=" * 72)

    # 1. Health check & locate published math demo quiz
    with httpx.Client(base_url=base, timeout=15.0) as client:
        h = client.get("/api/health")
        h.raise_for_status()
        quizzes = client.get("/api/quizzes", headers={"X-User-Id": "student_a"}).json()
        math_quiz = next((q for q in quizzes if "导数与单调性示范测验" in q["title"]), quizzes[0])
        qz_detail = client.get(f"/api/quizzes/{math_quiz['id']}", headers={"X-User-Id": "student_a"}).json()
        mcqs = [q for q in qz_detail["questions"] if q["q_type"] == "mcq"]
        assert len(mcqs) >= 3, "Expected at least 3 MCQs in the math demo quiz"

    print(f"Target Quiz: [id={math_quiz['id']}] {math_quiz['title']} ({len(mcqs)} MCQs)\n")

    # Distinct answer profiles for 3 concurrent students so any cross-user mixup is immediately caught
    student_plans = [
        ("student_a", "林同学(广东)", ["A", "B", "B"], 15.0),  # 3/3 correct
        ("student_b", "陈同学(浙江)", ["A", "C", "C"], 5.0),   # 1/3 correct
        ("student_c", "王同学(北京)", ["D", "D", "D"], 0.0),   # 0/3 correct
    ]

    all_records = []
    all_passed = True

    def _submit_worker(round_idx: int, sid: str, label: str, picks: list[str], expected_score: float) -> dict:
        t0 = time.perf_counter()
        with httpx.Client(base_url=base, timeout=20.0) as c:
            resp = c.post(
                f"/api/quizzes/{math_quiz['id']}/submit",
                headers={"X-User-Id": sid},
                json={
                    "mode": "exam",
                    "answers": [
                        {"question_id": mcqs[i]["id"], "student_answer": picks[i]}
                        for i in range(3)
                    ],
                },
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            body = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {"raw": resp.text}
            ok = (
                resp.status_code == 201
                and body.get("student_id") == sid
                and float(body.get("total_score", -1)) == expected_score
            )
            return {
                "round": round_idx,
                "student_id": sid,
                "label": label,
                "http_status": resp.status_code,
                "submission_id": body.get("submission_id"),
                "expected_score": expected_score,
                "actual_score": body.get("total_score"),
                "elapsed_ms": elapsed_ms,
                "passed": ok,
            }

    # 2. Fire concurrent rounds
    for r in range(1, rounds + 1):
        print(f"--- Round {r}: 3 students submitting simultaneously ---")
        with ThreadPoolExecutor(max_workers=3) as pool:
            futs = [
                pool.submit(_submit_worker, r, sid, label, picks, exp)
                for sid, label, picks, exp in student_plans
            ]
            round_results = [f.result() for f in futs]

        for rec in round_results:
            all_records.append(rec)
            if not rec["passed"]:
                all_passed = False
            status_tag = "PASS" if rec["passed"] else "FAIL"
            print(
                f"  [{status_tag}] {rec['student_id']} ({rec['label']}) | "
                f"sub_id={rec['submission_id']} | HTTP {rec['http_status']} | "
                f"score={rec['actual_score']}/{rec['expected_score']} | {rec['elapsed_ms']}ms"
            )

    # 3. Verify strict cross-user isolation
    print("\n--- Isolation & Cross-User Access Verification ---")
    isolation_checks = []
    with httpx.Client(base_url=base, timeout=15.0) as c:
        for sid, label, _, exp_score in student_plans:
            hist = c.get("/api/submissions/my", headers={"X-User-Id": sid}).json()
            own_only = all(item["quiz_id"] == math_quiz["id"] for item in hist) and len(hist) >= rounds
            latest_ok = hist[0]["total_score"] == exp_score if hist else False
            ok = own_only and latest_ok
            if not ok:
                all_passed = False
            isolation_checks.append({"student_id": sid, "history_count": len(hist), "latest_score": hist[0]["total_score"] if hist else None, "passed": ok})
            print(f"  [{'PASS' if ok else 'FAIL'}] {sid} history isolated (count={len(hist)}, latest_score={hist[0]['total_score'] if hist else None})")

        # Cross-user peek must return 403
        sub_a_id = next(r["submission_id"] for r in all_records if r["student_id"] == "student_a")
        r_cross = c.get(f"/api/submissions/{sub_a_id}", headers={"X-User-Id": "student_b"})
        cross_blocked = r_cross.status_code == 403
        if not cross_blocked:
            all_passed = False
        print(f"  [{'PASS' if cross_blocked else 'FAIL'}] student_b reading student_a submission #{sub_a_id} -> HTTP {r_cross.status_code} (expected 403)")

    # 4. Negative / illegal-input checks (for Screenshot 7)
    print("\n--- Illegal Input & Error Handling Verification ---")
    negative_checks = []
    with httpx.Client(base_url=base, timeout=15.0) as c:
        cases = [
            ("missing_user_header", lambda: c.get("/api/users/me"), 401),
            ("student_upload_forbidden", lambda: c.post("/api/resources/link", headers={"X-User-Id": "student_a"}, json={"title": "x", "resource_type": "blog", "subject": "math", "source_url": "https://example.com"}), 403),
            ("invalid_file_extension", lambda: c.post("/api/resources/upload", headers={"X-User-Id": "teacher_1"}, data={"title": "bad", "resource_type": "homework", "subject": "math"}, files={"file": ("virus.exe", b"MZ01234567890123456789", "application/octet-stream")}), 400),
            ("invalid_province_code", lambda: c.patch("/api/users/me/profile", headers={"X-User-Id": "student_a"}, json={"province_code": "MARS"}), 400),
            ("invalid_question_id_submit", lambda: c.post(f"/api/quizzes/{math_quiz['id']}/submit", headers={"X-User-Id": "student_a"}, json={"answers": [{"question_id": 999999, "student_answer": "A"}]}), 400),
        ]
        for name, fn, expected_code in cases:
            resp = fn()
            ok = resp.status_code == expected_code
            if not ok:
                all_passed = False
            detail = resp.json().get("detail", "") if resp.headers.get("content-type", "").startswith("application/json") else resp.text
            negative_checks.append({"case": name, "http_status": resp.status_code, "expected": expected_code, "detail": detail, "passed": ok})
            print(f"  [{'PASS' if ok else 'FAIL'}] {name} -> HTTP {resp.status_code}: {detail}")

    report = {
        "timestamp": datetime.now().isoformat(timespec="seconds"),
        "target": base,
        "environment": {"os": platform.platform(), "python": platform.python_version()},
        "overall_passed": all_passed,
        "concurrent_submissions": all_records,
        "isolation_checks": isolation_checks,
        "cross_user_blocked_403": cross_blocked,
        "negative_checks": negative_checks,
    }
    output_json.parent.mkdir(parents=True, exist_ok=True)
    output_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("=" * 72)
    print(f"OVERALL RESULT: {'ALL PASSED' if all_passed else 'FAILED'} | Report saved: {output_json}")
    print("=" * 72)
    return all_passed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="3-User concurrency and error-handling test")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    parser.add_argument("--rounds", type=int, default=2)
    parser.add_argument("--output", default=str(Path(__file__).resolve().parent / "concurrency_report.json"))
    args = parser.parse_args()
    ok = run_stress(args.base_url, args.rounds, Path(args.output))
    sys.exit(0 if ok else 1)
