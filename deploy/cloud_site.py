"""Prepare a new HTTPS site or verify the deployed public endpoint. Standard library only."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import socket
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]


def domain(value):
    host = value.strip().lower().encode("idna").decode("ascii")
    labels = host.split(".")
    if (len(host) > 253 or len(labels) < 2 or labels[-1].isdigit()
            or host == "study.yourdomain.com"
            or any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels)):
        raise ValueError("请提供完整的单个域名，不含协议、端口或路径")
    return host


def filing(value):
    number = value.strip()
    if not re.fullmatch(r"[\u4e00-\u9fff]{1,6}ICP[备证] *[0-9]{5,12}号(?:-[0-9]+)?", number):
        raise ValueError("请填写核准的网站 ICP 备案号，保留网站序号")
    return number


def prepare(host, number, root=ROOT):
    host, number = domain(host), filing(number)
    values = {
        "SITE_ADDRESS": host, "ICP_NUMBER": "'" + number + "'",
        "PUBLIC_CANONICAL_URL": "https://" + host,
        "CORS_ORIGINS": "https://" + host + ",http://127.0.0.1:18420",
        "AUTH_SECRET_KEY": secrets.token_hex(32), "POSTGRES_PASSWORD": secrets.token_hex(24),
    }
    template = (root / ".env.production.example").read_text(encoding="utf-8")
    for key, value in values.items():
        template, count = re.subn(f"^{key}=.*$", f"{key}={value}", template, flags=re.M)
        if count != 1:
            raise ValueError(f"模板字段缺失或重复：{key}")
    # Never replace existing installation keys or print their values.
    try:
        fd = os.open(root / ".env", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise ValueError(".env 已存在，未覆盖。升级时请只修改域名、备案号和来源设置。") from None
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as output:
        output.write(template)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url, expected_type):
    # The standard HTTPS handler validates both the certificate chain and the hostname.
    with build_opener(NoRedirect).open(url, timeout=12) as response:
        if response.status != 200 or response.headers.get_content_type() not in expected_type:
            raise ValueError(f"返回状态或内容类型不符：{url}")
        return response.read(2_000_000).decode("utf-8")


def verify(host, number, expected_ip=None):
    host, number = domain(host), filing(number)
    addresses = {ipaddress.ip_address(row[4][0]) for row in socket.getaddrinfo(
        host, 443, type=socket.SOCK_STREAM
    )}
    if not addresses or any(not addr.is_global for addr in addresses):
        raise ValueError("解析结果包含非公网地址或尚未完成解析")
    if expected_ip and addresses != {ipaddress.ip_address(expected_ip)}:
        raise ValueError("DNS 结果与指定的单台直连服务器不一致，请核对 A 和 AAAA 记录")
    print("DNS", *sorted(map(str, addresses)))
    base = "https://" + host
    html = fetch(base + "/", {"text/html"})
    if f'name="orrery-icp" content="{number}"' not in html or 'href="https://beian.miit.gov.cn/"' not in html:
        raise ValueError("首页备案号或工信部链接与预期不符")
    entry = re.search(r'src="(/assets/index-[a-zA-Z0-9_-]+\.js)"', html)
    if not entry or not fetch(base + entry.group(1), {"text/javascript", "application/javascript"}).strip():
        raise ValueError("前端入口脚本缺失")
    health = json.loads(fetch(base + "/api/health", {"application/json"}))
    if not isinstance(health, dict) or any(health.get(k) != v for k, v in {
        "app": "Orrery", "mode": "production", "status": "ok", "database": "postgresql",
        "canonical_url": base,
    }.items()) or health.get("database_ok") is not True or health.get("allow_demo_auth") is not False:
        raise ValueError("生产 API、数据库、正式地址或演示鉴权设置异常")
    print("HTTPS、首页、备案信息、入口脚本及 PostgreSQL 健康检查通过")
    if health.get("allow_guest_login"):
        print("提示：本站已开放访客注册，请确认模型费用限制。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["prepare", "verify"])
    parser.add_argument("--domain", required=True)
    parser.add_argument("--icp", required=True)
    parser.add_argument("--ip", help="单台直连服务器的公网地址，仅用于 verify")
    args = parser.parse_args()
    try:
        if args.action == "prepare":
            if args.ip:
                parser.error("--ip 仅用于 verify")
            prepare(args.domain, args.icp)
            print("已新建 .env。检查 DNS 和服务器端口后运行 bash deploy/deploy.sh。")
        else:
            verify(args.domain, args.icp, args.ip)
    except (ValueError, OSError, URLError) as exc:
        parser.exit(1, f"检查未通过：{exc}\n")
