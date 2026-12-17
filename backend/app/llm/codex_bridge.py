"""
Local bridge to OpenAI's official Codex CLI (`codex exec`), allowing users who have
an active ChatGPT Plus / Pro subscription signed in locally to use GPT models inside
ZhiXu AI without a separate OpenAI Platform API key.

Strictly invokes the documented non-interactive `codex exec` command with
`--ignore-user-config --ephemeral -s read-only --skip-git-repo-check`.
Never bypasses authentication, quotas, or sandbox boundaries.
"""
from collections.abc import Iterator
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
from typing import Optional


def find_codex_binary() -> Optional[str]:
    for candidate in ("codex", "codex.cmd", "codex.exe"):
        found = shutil.which(candidate)
        if found:
            return found
    return None


def list_codex_subscription_models() -> list[dict]:
    """Read available GPT subscription models from local `~/.codex/models_cache.json`."""
    defaults = [
        {"id": "gpt-6.3-astra", "label": "gpt-6.3-astra", "tier": "旗舰订阅"},
        {"id": "gpt-6.2-sol", "label": "gpt-6.2-sol", "tier": "深度推理"},
        {"id": "gpt-6.2-astra", "label": "gpt-6.2-astra", "tier": "均衡高效"},
        {"id": "gpt-6.1-sol", "label": "gpt-6.1-sol", "tier": "稳定推理"},
        {"id": "gpt-5.4", "label": "gpt-5.4", "tier": "经典 GPT"},
    ]
    codex_home = Path(os.getenv("CODEX_HOME") or (Path.home() / ".codex"))
    cache_path = codex_home / "models_cache.json"
    if not cache_path.exists():
        return defaults
    try:
        raw = json.loads(cache_path.read_text(encoding="utf-8", errors="replace"))
        models = raw.get("models", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: list[dict] = []
        seen: set[str] = set()
        for item in models:
            if not isinstance(item, dict):
                continue
            slug = str(item.get("slug") or item.get("id") or "").strip()
            if not slug or slug in seen or "reserve" in slug.lower():
                continue
            seen.add(slug)
            disp = str(item.get("display_name") or slug).strip()
            out.append({"id": slug, "label": disp, "tier": "ChatGPT 订阅"})
            if len(out) >= 12:
                break
        return out or defaults
    except Exception:
        return defaults


def _build_prompt(system_prompt: str, messages: list[dict]) -> str:
    parts: list[str] = [
        "【重要指令】你现在作为 Orrery AI 学习与交互可视化助手直接回答用户问题。"
        "不要执行任何文件操作或命令行工具；严格做到用户问什么答什么，不要预判对话或强塞未要求的选择题。"
        "当用户要求画图、地图、示意图、流程图或动态仿真时，直接输出一个完整自包含的 ```html（内含 SVG/Canvas 与交互脚本）代码块供右侧画板实时渲染，不要说“使用图像生成工具”或输出字符画。",
    ]
    if system_prompt.strip():
        parts.append(f"【系统角色与教材上下文】\n{system_prompt.strip()}")
    if messages:
        parts.append("【对话记录】")
        for msg in messages:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            if isinstance(content, list):
                text_bits = [c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text"]
                content = "\n".join(b for b in text_bits if b)
            role_cn = "学生" if role == "user" else "AI 讲师"
            parts.append(f"{role_cn}：{str(content).strip()}")
    parts.append("请直接给出本轮最终回复（支持 Markdown 与 $...$ / $$...$$ LaTeX 公式）：")
    return "\n\n".join(parts)


def _base_cmd(
    binary: str,
    model_name: str,
    *,
    json_mode: bool = False,
    output_file: Optional[str] = None,
    image_path: Optional[str] = None,
    reasoning_effort: str = "medium",
) -> list[str]:
    effort = reasoning_effort if reasoning_effort in {"low", "medium", "high"} else "medium"
    cmd = [
        binary,
        "exec",
        "--ignore-user-config",
        "--ephemeral",
        "-s",
        "read-only",
        "--skip-git-repo-check",
        "-c",
        'approval_policy="never"',
        "-c",
        "mcp_servers={}",
        "-c",
        f'model_reasoning_effort="{effort}"',
        "-m",
        model_name or "gpt-6.3-astra",
    ]
    if json_mode:
        cmd.append("--json")
    else:
        cmd.extend(["--color", "never"])
    if output_file:
        cmd.extend(["-o", output_file])
    if image_path:
        cmd.extend(["-i", image_path])
    cmd.append("-")
    return cmd


def _friendly_cli_error(returncode: int, stderr_text: str, stdout_text: str = "") -> str:
    combined = f"{stderr_text}\n{stdout_text}".strip()
    low = combined.lower()
    if "usage limit" in low or "rate limit" in low or "429" in low:
        return "Codex CLI 提示当前 ChatGPT 订阅已触及用量限额（429），请稍后再试或切换其他模型。"
    if "login" in low or "unauthorized" in low or "401" in low or "auth" in low:
        return "本机 Codex CLI 未登录或登录已过期，请在终端执行 `codex login` 完成官方登录后重试。"
    snippet = combined.splitlines()[-1][:220] if combined else f"退出码 {returncode}"
    return f"Codex CLI 调用失败：{snippet}"


def _clean_env() -> dict[str, str]:
    env = os.environ.copy()
    env.setdefault("PYTHONUTF8", "1")
    return env


def run_codex_cli_chat(
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    *,
    timeout: int = 180,
    image_path: Optional[str] = None,
    reasoning_effort: str = "medium",
) -> str:
    binary = find_codex_binary()
    if not binary:
        raise ValueError("未在本机检测到官方 OpenAI Codex CLI（codex）。请先安装并执行 `codex login` 后使用。")

    prompt_text = _build_prompt(system_prompt, messages)
    with tempfile.TemporaryDirectory(prefix="zhixu_codex_") as tmpdir:
        out_file = str(Path(tmpdir) / "last_message.txt")
        cmd = _base_cmd(
            binary,
            model_name,
            json_mode=False,
            output_file=out_file,
            image_path=image_path,
            reasoning_effort=reasoning_effort,
        )
        try:
            proc = subprocess.run(
                cmd,
                input=prompt_text,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
                env=_clean_env(),
            )
        except subprocess.TimeoutExpired as exc:
            raise TimeoutError(f"Codex CLI 响应超时（{timeout}s），请稍后重试或简化问题。") from exc

        reply = ""
        out_path = Path(out_file)
        if out_path.exists():
            reply = out_path.read_text(encoding="utf-8", errors="replace").strip()

        if proc.returncode != 0 and not reply:
            raise RuntimeError(_friendly_cli_error(proc.returncode, proc.stderr, proc.stdout))
        if not reply:
            raise ValueError("Codex CLI 未返回有效内容，请检查模型名称与登录状态。")
        return reply


def _effective_stream_timeout(timeout: int, reasoning_effort: str) -> int:
    return max(timeout, 300) if reasoning_effort == "high" else max(timeout, 210)


def stream_codex_cli_events(
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    *,
    timeout: int = 180,
    image_path: Optional[str] = None,
    reasoning_effort: str = "medium",
    cancel_event: Optional[threading.Event] = None,
) -> Iterator[tuple[str, str]]:
    """
    Stream structured ("thinking" | "text", delta) events from `codex exec --json`.
    Hardened for Windows:
      - Runs inside an empty temp cwd so Codex never scans workspace repos.
      - Drains stderr continuously in a daemon thread to prevent Windows pipe deadlocks.
      - Uses an active watchdog thread for real wall-clock timeout & instant cancel kill.
      - Exits immediately upon `turn.completed` instead of waiting 10s for background refreshers.
    """
    binary = find_codex_binary()
    if not binary:
        raise ValueError("未在本机检测到官方 OpenAI Codex CLI（codex）。请先安装并执行 `codex login` 后使用。")

    prompt_text = _build_prompt(system_prompt, messages)
    cmd = _base_cmd(
        binary,
        model_name,
        json_mode=True,
        image_path=image_path,
        reasoning_effort=reasoning_effort,
    )
    insert_idx = cmd.index("-m")
    cmd[insert_idx:insert_idx] = ["-c", 'model_reasoning_summary="concise"']

    with tempfile.TemporaryDirectory(prefix="orrery_codex_cwd_") as empty_cwd:
        proc = subprocess.Popen(
            cmd,
            cwd=empty_cwd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=_clean_env(),
        )
        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None

        stderr_lines: list[str] = []
        done_flag = threading.Event()
        timed_out_flag = threading.Event()

        def _drain_stderr() -> None:
            try:
                for err_ln in proc.stderr:  # type: ignore[union-attr]
                    stderr_lines.append(err_ln)
                    if len(stderr_lines) > 200:
                        del stderr_lines[:100]
            except Exception:
                pass

        eff_timeout = _effective_stream_timeout(timeout, reasoning_effort)

        def _watchdog() -> None:
            deadline = time.monotonic() + eff_timeout
            while not done_flag.is_set():
                if cancel_event is not None and cancel_event.is_set():
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    return
                if time.monotonic() >= deadline:
                    timed_out_flag.set()
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    return
                done_flag.wait(0.25)

        threading.Thread(target=_drain_stderr, daemon=True).start()
        threading.Thread(target=_watchdog, daemon=True).start()

        emitted_text = False
        error_messages: list[str] = []
        seen_reasoning_len: dict[str, int] = {}
        seen_msg_len: dict[str, int] = {}

        try:
            proc.stdin.write(prompt_text)
            proc.stdin.close()

            for raw_line in proc.stdout:
                if cancel_event is not None and cancel_event.is_set():
                    break
                line = raw_line.strip()
                if not line or not line.startswith("{"):
                    continue
                try:
                    evt = json.loads(line)
                except json.JSONDecodeError:
                    continue

                evt_type = str(evt.get("type") or "")
                if evt_type in {"error", "turn.failed"}:
                    msg = evt.get("message") or (evt.get("error") or {}).get("message") or str(evt)
                    error_messages.append(str(msg))
                    continue

                if evt_type in {"reasoning.delta", "item.reasoning.delta", "response.reasoning_summary_text.delta"}:
                    delta = evt.get("delta") or evt.get("text") or ""
                    if isinstance(delta, str) and delta:
                        yield ("thinking", delta)
                    continue

                if evt_type in {"item.delta", "agent_message.delta", "response.output_text.delta", "output_text.delta"}:
                    delta = evt.get("delta") or evt.get("text") or ""
                    if isinstance(delta, str) and delta:
                        emitted_text = True
                        delta_item_id = str(evt.get("item_id") or (evt.get("item") or {}).get("id") or "")
                        if delta_item_id:
                            seen_msg_len[delta_item_id] = seen_msg_len.get(delta_item_id, 0) + len(delta)
                        else:
                            seen_msg_len["__delta__"] = seen_msg_len.get("__delta__", 0) + len(delta)
                        yield ("text", delta)
                    continue

                if evt_type in {"item.updated", "item.completed"}:
                    item = evt.get("item") or {}
                    itype = str(item.get("type") or "")
                    item_id = str(item.get("id") or itype)
                    if itype == "reasoning":
                        rtext = str(item.get("text") or "")
                        prev_len = seen_reasoning_len.get(item_id, 0)
                        if len(rtext) > prev_len:
                            delta = rtext[prev_len:]
                            seen_reasoning_len[item_id] = len(rtext)
                            suffix = "\n" if evt_type == "item.completed" and not delta.endswith("\n") else ""
                            yield ("thinking", delta + suffix)
                    elif itype == "agent_message":
                        text = str(item.get("text") or "")
                        prev_len = seen_msg_len.get(item_id, 0)
                        if prev_len == 0 and item_id == itype and "__delta__" in seen_msg_len:
                            prev_len = seen_msg_len["__delta__"]
                        if len(text) > prev_len:
                            delta = text[prev_len:]
                            seen_msg_len[item_id] = len(text)
                            emitted_text = True
                            if evt_type == "item.completed" and prev_len == 0:
                                step = 16
                                for i in range(0, len(delta), step):
                                    if cancel_event is not None and cancel_event.is_set():
                                        break
                                    yield ("text", delta[i : i + step])
                                    time.sleep(0.01)
                            else:
                                yield ("text", delta)

                if evt_type == "turn.completed":
                    # Stop immediately once the turn finishes (avoids ~10s Codex CLI background shutdown lag)
                    break

            if timed_out_flag.is_set():
                raise TimeoutError(f"Codex CLI 流式响应超时（{eff_timeout}s）。建议把左下角思考深度调为 low 或 medium，或切至直连 API。")
            if cancel_event is not None and cancel_event.is_set():
                return

            stderr_text = "".join(stderr_lines)
            if not emitted_text:
                try:
                    rc = proc.wait(timeout=4)
                except Exception:
                    rc = -1
                if error_messages:
                    raise RuntimeError(_friendly_cli_error(rc, "\n".join(error_messages), stderr_text))
                raise RuntimeError(_friendly_cli_error(rc, stderr_text))
        finally:
            done_flag.set()
            if proc.poll() is None:
                try:
                    proc.terminate()
                    proc.wait(timeout=1.5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass


def stream_codex_cli_chat(
    model_name: str,
    system_prompt: str,
    messages: list[dict],
    *,
    timeout: int = 240,
    reasoning_effort: str = "medium",
) -> Iterator[str]:
    """Stream agent messages from `codex exec --json` as text chunks."""
    for kind, chunk in stream_codex_cli_events(
        model_name,
        system_prompt,
        messages,
        timeout=timeout,
        reasoning_effort=reasoning_effort,
    ):
        if kind == "text":
            yield chunk


def test_codex_cli_connection(model_name: str) -> tuple[bool, int, str, Optional[str]]:
    t0 = time.perf_counter()
    binary = find_codex_binary()
    if not binary:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return (
            False,
            elapsed_ms,
            "未在本机找到官方 OpenAI Codex CLI（codex）。如在云端服务器部署，请改用 OpenAI / DeepSeek / 自定义兼容 API。",
            None,
        )
    try:
        reply = run_codex_cli_chat(
            model_name=model_name or "gpt-6.3-astra",
            system_prompt="连通性测试",
            messages=[{"role": "user", "content": "请只回复 OK"}],
            timeout=60,
        )
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return True, elapsed_ms, "本机 Codex CLI（ChatGPT 订阅）连通正常", reply[:60]
    except Exception as exc:
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return False, elapsed_ms, str(exc), None
