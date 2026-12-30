"""No live DNS or cloud credentials required for deployment contract tests."""
import json
import runpy
from pathlib import Path
from shutil import copyfile

import pytest

ROOT = Path(__file__).resolve().parents[1]
site = runpy.run_path(str(ROOT / "deploy" / "cloud_site.py"))
ICP = "浙ICP备12345678号-2"
HOST = "study.example.org"


def test_prepare_keeps_secrets_and_domain_consistent(tmp_path):
    copyfile(ROOT / ".env.production.example", tmp_path / ".env.production.example")
    site["prepare"](HOST.upper(), ICP, tmp_path)
    config = tmp_path / ".env"
    original = config.read_bytes()
    values = dict(line.split("=", 1) for line in original.decode().splitlines()
                  if line and not line.startswith("#"))
    assert values["SITE_ADDRESS"] == HOST
    assert values["PUBLIC_CANONICAL_URL"] == values["CORS_ORIGINS"].split(",")[0] == "https://" + HOST
    assert values["ICP_NUMBER"] == f"'{ICP}'"
    assert values["ALLOW_DEMO_AUTH"] == values["ALLOW_GUEST_LOGIN"] == "false"
    assert len(values["POSTGRES_PASSWORD"]) == 48 and len(values["AUTH_SECRET_KEY"]) == 64
    with pytest.raises(ValueError, match="未覆盖"):
        site["prepare"]("different.example.org", ICP, tmp_path)
    assert config.read_bytes() == original


@pytest.mark.parametrize("value", ["https://example.org", "foo.org:80", "127.0.0.1",
                                   "test..org", "study.yourdomain.com", "x.org\nBAD=1"])
def test_invalid_domains(value):
    with pytest.raises(ValueError):
        site["domain"](value)


def test_public_checks(monkeypatch):
    verify = site["verify"]
    ip = "8.8.8.8"
    monkeypatch.setattr(site["socket"], "getaddrinfo", lambda *a, **kw: [(0, 0, 0, "", (ip, 443))])
    base = "https://" + HOST
    health = dict(app="Orrery", mode="production", status="ok", database="postgresql",
                  database_ok=True, canonical_url=base, allow_demo_auth=False)
    def fetch(url, types):
        return {
            base + "/": f'<meta name="orrery-icp" content="{ICP}"><a href="https://beian.miit.gov.cn/"></a>'
                        '<script src="/assets/index-test.js"></script>',
            base + "/assets/index-test.js": "console.log(1)",
            base + "/api/health": json.dumps(health),
        }[url]
    monkeypatch.setitem(verify.__globals__, "fetch", fetch)
    verify(HOST, ICP, ip)
    with pytest.raises(ValueError, match="DNS"):
        verify(HOST, ICP, "1.1.1.1")
    with pytest.raises(ValueError, match="备案号"):
        verify(HOST, ICP + "3")
    health["allow_demo_auth"] = True
    with pytest.raises(ValueError, match="演示鉴权"):
        verify(HOST, ICP)
