"""
Multi-source content acquisition & bulk exam parsing services:
1) SSRF-safe public webpage scraper (HTML -> clean title & readable study text)
2) Bulk CSV & Markdown exam paper parser (with template exports)
"""
import csv
import io
import ipaddress
import re
import socket
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import HTTPException

from app.llm.validator import GeneratedQuestion, RubricStep


class _ArticleTextParser(HTMLParser):
    """Lightweight stdlib HTML-to-plain-text extractor skipping script/style/nav chrome."""
    SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer", "aside", "iframe", "button"}
    BLOCK_TAGS = {"p", "div", "section", "article", "h1", "h2", "h3", "h4", "li", "tr", "br", "pre", "blockquote"}

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._in_title = False
        self.title_parts: list[str] = []
        self.text_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self._skip_depth += 1
        elif t == "title" and self._skip_depth == 0:
            self._in_title = True
        elif t in self.BLOCK_TAGS and self._skip_depth == 0:
            self.text_parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif t == "title":
            self._in_title = False
        elif t in self.BLOCK_TAGS and self._skip_depth == 0:
            self.text_parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_title:
            self.title_parts.append(data)
        else:
            cleaned = re.sub(r"[ \t\r]+", " ", data)
            if cleaned.strip():
                self.text_parts.append(cleaned)


MAX_HTML_BYTES = 5 * 1024 * 1024  # Strict 5 MiB HTML byte cap regardless of MAX_UPLOAD_MB


def _is_disallowed_ip(raw_ip: str) -> bool:
    ip = ipaddress.ip_address(raw_ip.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
        or not ip.is_global
    )


def _resolve_and_validate_public_url(url: str) -> tuple[str, str, str, int]:
    """
    Validate a public http(s) URL and return `(clean_url, hostname, pinned_ip, port)`.
    Every resolved address MUST be globally routable; the caller pins the connection
    directly to `pinned_ip` while preserving `hostname` for `Host` and TLS SNI verification
    so DNS rebinding between validation and connect is impossible.
    """
    s = (url or "").strip()
    try:
        parsed = urlparse(s)
        port = parsed.port
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="请输入合法的 http:// 或 https:// 网页链接（端口或格式无效）") from exc

    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise HTTPException(status_code=400, detail="请输入合法的 http:// 或 https:// 网页链接")
    if port is not None and (port < 1 or port > 65535):
        raise HTTPException(status_code=400, detail="网页链接端口号无效")

    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or host.endswith(".local"):
        raise HTTPException(status_code=400, detail="出于安全限制，不允许抓取本机或内网地址")

    resolved_port = port or (443 if parsed.scheme == "https" else 80)
    try:
        infos = socket.getaddrinfo(host, resolved_port)
        if not infos:
            raise HTTPException(status_code=400, detail="无法解析该网页域名，请检查链接是否正确")
        pinned_ip = ""
        for info in infos:
            raw_ip = str(info[4][0])
            if _is_disallowed_ip(raw_ip):
                raise HTTPException(status_code=400, detail="出于安全限制，不允许抓取私有或内网 IP 地址")
            if not pinned_ip:
                pinned_ip = raw_ip.split("%", 1)[0]
        if not pinned_ip:
            raise HTTPException(status_code=400, detail="无法解析该网页域名，请检查链接是否正确")
    except HTTPException:
        raise
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="无法解析该网页域名，请确认链接可公网访问") from exc
    return s, host, pinned_ip, resolved_port


def _validate_public_url(url: str) -> str:
    clean_url, _, _, _ = _resolve_and_validate_public_url(url)
    return clean_url


def _build_pinned_url(original_url: str, pinned_ip: str, port: int) -> tuple[str, str, dict[str, str]]:
    """Rewrite URL authority to the validated `pinned_ip` while preserving Host header & TLS SNI."""
    parsed = urlparse(original_url)
    default_port = 443 if parsed.scheme == "https" else 80
    ip_host = f"[{pinned_ip}]" if ":" in pinned_ip else pinned_ip
    netloc = f"{ip_host}:{port}" if port != default_port else ip_host
    pinned_url = parsed._replace(netloc=netloc).geturl()

    raw_host = (parsed.hostname or "").strip().lower()
    host_display = f"[{raw_host}]" if ":" in raw_host else raw_host
    host_header = f"{host_display}:{port}" if port != default_port else host_display

    extensions: dict[str, str] = {}
    if parsed.scheme == "https" and raw_host:
        try:
            extensions["sni_hostname"] = raw_host.encode("idna").decode("ascii")
        except UnicodeError:
            extensions["sni_hostname"] = raw_host
    return pinned_url, host_header, extensions


def extract_html_article(raw_html: str) -> tuple[str, str]:
    parser = _ArticleTextParser()
    parser.feed(raw_html)
    title = re.sub(r"\s+", " ", "".join(parser.title_parts)).strip()
    raw_text = "".join(parser.text_parts)
    lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
    # Filter very short noise lines while preserving formulas & bullet structure
    clean_text = "\n".join(lines)
    clean_text = re.sub(r"\n{3,}", "\n\n", clean_text).strip()
    return title, clean_text


def fetch_url_article(url: str) -> tuple[str, str]:
    current_url, _host, pinned_ip, resolved_port = _resolve_and_validate_public_url(url)
    base_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }
    from app.config import settings as _settings
    if _settings.max_upload_mb > 0:
        byte_limit = min(MAX_HTML_BYTES, _settings.max_upload_mb * 1024 * 1024)
    else:
        byte_limit = MAX_HTML_BYTES
    limit_mb_label = round(byte_limit / (1024 * 1024), 1)

    try:
        # Disable keepalive pooling across hops so pinned-IP TLS sockets are never reused for a different SNI host
        with httpx.Client(
            timeout=15.0,
            follow_redirects=False,
            limits=httpx.Limits(max_keepalive_connections=0),
        ) as client:
            content_type = ""
            text_body = ""
            for _ in range(6):
                pinned_url, host_header, extensions = _build_pinned_url(current_url, pinned_ip, resolved_port)
                req_headers = {**base_headers, "Host": host_header}
                stream_kwargs: dict[str, object] = {"headers": req_headers}
                if extensions:
                    stream_kwargs["extensions"] = extensions
                with client.stream("GET", pinned_url, **stream_kwargs) as resp:
                    if resp.is_redirect and resp.headers.get("location"):
                        next_url = urljoin(current_url, resp.headers["location"])
                        current_url, _host, pinned_ip, resolved_port = _resolve_and_validate_public_url(next_url)
                        continue
                    if resp.is_redirect:
                        raise HTTPException(status_code=400, detail="目标网页重定向次数过多，已中止抓取")
                    resp.raise_for_status()
                    raw_cl = resp.headers.get("content-length")
                    if raw_cl:
                        try:
                            if int(raw_cl) > byte_limit:
                                raise HTTPException(
                                    status_code=413,
                                    detail=f"目标网页体积超过 {limit_mb_label:g} MB 限制，请精简后导入",
                                )
                        except ValueError:
                            pass
                    content_type = (resp.headers.get("content-type") or "").lower()
                    encoding = resp.encoding or "utf-8"
                    chunks: list[bytes] = []
                    total_bytes = 0
                    for chunk in resp.iter_bytes(chunk_size=65536):
                        if not chunk:
                            continue
                        total_bytes += len(chunk)
                        if total_bytes > byte_limit:
                            raise HTTPException(
                                status_code=413,
                                detail=f"目标网页体积超过 {limit_mb_label:g} MB 限制，请精简后导入",
                            )
                        chunks.append(chunk)
                    raw_bytes = b"".join(chunks)
                    try:
                        text_body = raw_bytes.decode(encoding, errors="replace")
                    except LookupError:
                        text_body = raw_bytes.decode("utf-8", errors="replace")
                    break
            else:
                raise HTTPException(status_code=400, detail="目标网页重定向次数过多，已中止抓取")
    except HTTPException:
        raise
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="网页抓取超时（15s），请检查目标链接是否可公开访问") from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"目标网页返回 HTTP {exc.response.status_code}（部分站点可能限制爬虫，建议复制正文后用“粘贴文本”录入）",
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"网页抓取失败：{exc}") from exc

    if "text/plain" in content_type or "text/markdown" in content_type:
        cleaned = text_body.strip()
        title = cleaned.splitlines()[0].lstrip("# ").strip()[:120] if cleaned else ""
    else:
        title, cleaned = extract_html_article(text_body)

    if len(cleaned) < 30:
        raise HTTPException(
            status_code=400,
            detail="未能从该网页提取到足够的正文文本（可能为纯动态渲染页面或需要登录，请复制正文使用“粘贴文本”方式导入）",
        )
    return title, cleaned[:40000]


# ==================== BULK EXAM PAPER PARSERS ====================

CSV_TEMPLATE = (
    "q_type,stem,option_a,option_b,option_c,option_d,answer,explanation,knowledge_point,difficulty,max_score,rubric\n"
    "mcq,\"已知 $f(x)=x^2+2x$，则 $f'(1)$ 等于（  ）\",\"$2$\",\"$3$\",\"$4$\",\"$5$\",C,\"求导得 $f'(x)=2x+2$，代入 $x=1$ 得 $4$。\",导数,1,5,\n"
    "short,\"质量 $2\\,\\text{kg}$ 物体受 $6\\,\\text{N}$ 合外力，求加速度 $a$。\",,,,,\"$a=3\\,\\text{m/s}^2$\",\"由牛顿第二定律 $a=F/m=3\\,\\text{m/s}^2$。\",牛顿第二定律,1,10,\"列牛顿第二定律 F=ma(5分); 代入算得 a=3m/s^2(5分)\"\n"
)

MARKDOWN_TEMPLATE = """1. 已知函数 $f(x) = \\ln x$，则 $f'(2)$ 的值为（  ）
A. $2$
B. $\\frac{1}{2}$
C. $1$
D. $0$
【答案】B
【解析】由基本导数公式 $(\\ln x)' = \\frac{1}{x}$，代入 $x=2$ 得 $\\frac{1}{2}$。
【知识点】导数
【难度】1

2. 简述牛顿第二定律的矢量性与瞬时性，并说明轻弹簧弹力在剪断细绳瞬间为何不可突变。
【答案】加速度方向始终与合外力方向一致且同时产生、变化与消失；轻弹簧形变量不可在瞬间突变，由胡克定律 $F=kx$ 知其弹力不突变。
【解析】重点区分轻绳/刚杆与轻弹簧的形变特点。
【知识点】牛顿第二定律
【难度】2
【采分点】准确说明矢量性与瞬时性(5分); 指出轻弹簧形变量不突变导致弹力不突变(5分)
"""


def _parse_rubric_text(raw: str) -> list[RubricStep]:
    steps: list[RubricStep] = []
    for part in re.split(r"[;；\n]+", (raw or "").strip()):
        p = part.strip()
        if not p:
            continue
        m = re.search(r"[（(](\d+(?:\.\d+)?)\s*分[)）]\s*$", p)
        if m:
            pts = float(m.group(1))
            label = p[: m.start()].strip() or p
        else:
            pts = 5.0
            label = p
        steps.append(RubricStep(step=label, points=max(0.5, pts)))
    return steps


_CSV_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "q_type": ("q_type", "type", "题型", "题目类型"),
    "stem": ("stem", "question", "题干", "题目", "题目内容"),
    "option_a": ("option_a", "a", "a选项", "选项a"),
    "option_b": ("option_b", "b", "b选项", "选项b"),
    "option_c": ("option_c", "c", "c选项", "选项c"),
    "option_d": ("option_d", "d", "d选项", "选项d"),
    "answer": ("answer", "key", "答案", "正确答案", "正确选项", "参考答案"),
    "explanation": ("explanation", "analysis", "解析", "解答", "详解", "思路"),
    "knowledge_point": ("knowledge_point", "point", "topic", "知识点", "考点", "专题"),
    "difficulty": ("difficulty", "level", "难度", "难度等级"),
    "max_score": ("max_score", "score", "points", "分值", "满分"),
    "rubric": ("rubric", "采分点", "评分标准"),
}

_MCQ_NUM_TO_LETTER = {"1": "A", "2": "B", "3": "C", "4": "D"}
_DIFF_CN_MAP = {"基础": 1, "简单": 1, "送分": 1, "中档": 2, "中等": 2, "综合": 2, "压轴": 3, "困难": 3, "拔高": 3}


def _normalize_csv_row(raw_row: dict[str | None, str | None]) -> dict[str, str]:
    normalized: dict[str, str] = {}
    for raw_k, raw_v in raw_row.items():
        if raw_k is None:
            continue
        k = re.sub(r"[\s_\-]+", "", raw_k.strip().lower())
        v = (raw_v or "").strip()
        for canonical, aliases in _CSV_HEADER_ALIASES.items():
            if any(re.sub(r"[\s_\-]+", "", a.lower()) == k for a in aliases):
                if canonical not in normalized or not normalized[canonical]:
                    normalized[canonical] = v
                break
    return normalized


def parse_bulk_csv(raw_text: str) -> list[GeneratedQuestion]:
    text = (raw_text or "").lstrip("\ufeff").strip()
    if not text:
        raise HTTPException(status_code=400, detail="CSV / 表格内容为空")

    first_line = text.splitlines()[0] if text.splitlines() else ""
    delimiter = "\t" if "\t" in first_line and first_line.count("\t") >= first_line.count(",") else ","

    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    questions: list[GeneratedQuestion] = []
    for idx, raw_row in enumerate(reader, start=2):
        row = _normalize_csv_row(raw_row)
        stem = row.get("stem", "").strip()
        if not stem:
            continue
        raw_type = row.get("q_type", "").strip().lower()
        if raw_type in {"short", "简答", "简答题", "解答", "解答题", "计算", "计算题", "主观", "主观题"}:
            q_type = "short"
        elif raw_type in {"mcq", "choice", "单选", "单选题", "选择", "选择题", "客观", "客观题"}:
            q_type = "mcq"
        else:
            has_opts = any(row.get(k, "").strip() for k in ("option_a", "option_b", "option_c", "option_d"))
            q_type = "mcq" if has_opts else "short"

        options: list[str] = []
        if q_type == "mcq":
            options = [
                re.sub(r"^\s*[A-Da-d]\s*[\.、．:：\)]\s*", "", row.get(k, "").strip())
                for k in ("option_a", "option_b", "option_c", "option_d")
            ]

        answer = row.get("answer", "").strip()
        if q_type == "mcq":
            clean_ans = answer.upper().replace("、", "").replace("．", "").replace(".", "").strip()
            answer = _MCQ_NUM_TO_LETTER.get(clean_ans, clean_ans)

        explanation = row.get("explanation", "").strip() or "见标准参考解析。"
        kp = row.get("knowledge_point", "").strip() or "综合"
        raw_diff = row.get("difficulty", "").strip()
        if raw_diff in _DIFF_CN_MAP:
            diff = _DIFF_CN_MAP[raw_diff]
        else:
            try:
                diff = int(raw_diff or 2)
            except ValueError:
                diff = 2
        diff = min(3, max(1, diff))
        try:
            score = float(row.get("max_score") or (5.0 if q_type == "mcq" else 10.0))
        except ValueError:
            score = 5.0 if q_type == "mcq" else 10.0
        rubric = _parse_rubric_text(row.get("rubric", "")) if q_type == "short" else []

        try:
            questions.append(
                GeneratedQuestion(
                    q_type=q_type,  # type: ignore[arg-type]
                    stem=stem,
                    options=options,
                    answer=answer,
                    rubric=rubric,
                    explanation=explanation,
                    knowledge_point=kp,
                    difficulty=diff,
                    max_score=score,
                )
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"表格第 {idx} 行校验失败：{exc}") from exc

    if not questions:
        raise HTTPException(
            status_code=400,
            detail="未能从 CSV/Excel 表格中解析出有效题目，请确认表头包含「题干 / A / B / C / D / 答案」或下载标准模板",
        )
    return questions


def parse_bulk_markdown(raw_text: str) -> list[GeneratedQuestion]:
    text = (raw_text or "").replace("\r\n", "\n").strip()
    if not text:
        raise HTTPException(status_code=400, detail="试卷文本为空")

    # Split blocks starting with numbered question headers like "1. " or "1、"
    blocks = re.split(r"(?m)(?=^\s*\d+\s*[\.、．]\s+)", text)
    blocks = [b.strip() for b in blocks if b.strip()]

    questions: list[GeneratedQuestion] = []
    for idx, block in enumerate(blocks, start=1):
        block_clean = re.sub(r"^\s*\d+\s*[\.、．]\s+", "", block)

        def _extract_tag(names: list[str]) -> str:
            pat = r"(?:【(?:" + "|".join(names) + r")】|(?:" + "|".join(names) + r")\s*[:：])\s*(.+)"
            m = re.search(pat, block_clean)
            return m.group(1).strip() if m else ""

        ans = _extract_tag(["答案", "参考答案"])
        exp = _extract_tag(["解析", "详解", "思路"]) or "见标准参考解析。"
        kp = _extract_tag(["知识点", "考点"]) or "综合"
        diff_raw = _extract_tag(["难度"])
        rubric_raw = _extract_tag(["采分点", "评分标准"])

        try:
            diff = min(3, max(1, int(re.search(r"[1-3]", diff_raw).group(0)))) if diff_raw and re.search(r"[1-3]", diff_raw) else 2
        except Exception:
            diff = 2

        # Strip metadata lines from body
        body_lines = []
        for ln in block_clean.splitlines():
            if re.match(r"^\s*(?:【(?:答案|参考答案|解析|详解|思路|知识点|考点|难度|采分点|评分标准)】|(?:答案|参考答案|解析|详解|思路|知识点|考点|难度|采分点|评分标准)\s*[:：])", ln):
                continue
            body_lines.append(ln)
        body = "\n".join(body_lines).strip()

        # Extract A/B/C/D options if present
        opt_matches = list(re.finditer(r"(?m)^\s*([A-D])\s*[\.、．:：]\s*(.+)$", body))
        if len(opt_matches) >= 4:
            first_opt_pos = opt_matches[0].start()
            stem = body[:first_opt_pos].strip()
            opt_map = {m.group(1).upper(): m.group(2).strip() for m in opt_matches[:4]}
            options = [opt_map.get(ch, "") for ch in ("A", "B", "C", "D")]
            q_type = "mcq"
            max_score = 5.0
            rubric: list[RubricStep] = []
        else:
            stem = body
            options = []
            q_type = "short"
            max_score = 10.0
            rubric = _parse_rubric_text(rubric_raw)

        if not stem or not ans:
            raise HTTPException(
                status_code=400,
                detail=f"第 {idx} 题缺少题干或【答案】字段，请参考标准 Markdown 模板格式",
            )
        try:
            questions.append(
                GeneratedQuestion(
                    q_type=q_type,  # type: ignore[arg-type]
                    stem=stem,
                    options=options,
                    answer=ans,
                    rubric=rubric,
                    explanation=exp,
                    knowledge_point=kp,
                    difficulty=diff,
                    max_score=max_score,
                )
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"第 {idx} 题校验失败：{exc}") from exc

    if not questions:
        raise HTTPException(status_code=400, detail="未能解析出题目，请确认题干以 1. / 2. 编号开头")
    return questions
