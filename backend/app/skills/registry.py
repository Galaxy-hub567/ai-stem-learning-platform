from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
import re
from typing import Optional

SKILLS_ROOT = Path(__file__).resolve().parents[2] / "skills"


@dataclass
class SkillSpec:
    name: str
    title: str
    version: str
    role: str
    path: str
    triggers: list[str] = field(default_factory=list)
    tools: list[str] = field(default_factory=list)
    inspired_by: list[str] = field(default_factory=list)
    verifier: str = ""
    max_repair_rounds: int = 2
    instructions: str = ""

    def to_public_dict(self, include_instructions: bool = False) -> dict:
        data = {
            "name": self.name,
            "title": self.title,
            "version": self.version,
            "role": self.role,
            "triggers": self.triggers,
            "tools": self.tools,
            "inspired_by": self.inspired_by,
            "verifier": self.verifier,
            "max_repair_rounds": self.max_repair_rounds,
            "skill_file": self.path,
        }
        if include_instructions:
            data["instructions"] = self.instructions
        return data


def _parse_frontmatter(raw: str) -> tuple[dict, str]:
    """Minimal dependency-free YAML frontmatter parser for SKILL.md files."""
    if not raw.startswith("---"):
        return {}, raw.strip()
    parts = raw.split("---", 2)
    if len(parts) < 3:
        return {}, raw.strip()
    header_lines = parts[1].splitlines()
    body = parts[2].strip()
    meta: dict = {}
    current_list_key: Optional[str] = None
    for line in header_lines:
        if not line.strip() or line.strip().startswith("#"):
            continue
        list_m = re.match(r"^\s*-\s+(.*)$", line)
        if list_m and current_list_key:
            meta.setdefault(current_list_key, []).append(list_m.group(1).strip().strip('"').strip("'"))
            continue
        kv_m = re.match(r"^([a-zA-Z0-9_\-]+)\s*:\s*(.*)$", line)
        if kv_m:
            k = kv_m.group(1).strip()
            v = kv_m.group(2).strip().strip('"').strip("'")
            if v == "":
                meta[k] = []
                current_list_key = k
            else:
                meta[k] = v
                current_list_key = None
    return meta, body


class SkillRegistry:
    """Discovers and loads SKILL.md packages from backend/skills/*/SKILL.md."""

    def __init__(self, root: Path = SKILLS_ROOT) -> None:
        self.root = root
        self._cache: dict[str, SkillSpec] = {}
        self.reload()

    def reload(self) -> dict[str, SkillSpec]:
        loaded: dict[str, SkillSpec] = {}
        if self.root.exists():
            for skill_md in sorted(self.root.glob("*/SKILL.md")):
                raw = skill_md.read_text(encoding="utf-8")
                meta, body = _parse_frontmatter(raw)
                name = str(meta.get("name") or skill_md.parent.name)
                try:
                    max_repairs = int(meta.get("max_repair_rounds", 2))
                except (TypeError, ValueError):
                    max_repairs = 2
                spec = SkillSpec(
                    name=name,
                    title=str(meta.get("title") or name),
                    version=str(meta.get("version") or "1.0.0"),
                    role=str(meta.get("role") or "specialist_subagent"),
                    path=str(skill_md.relative_to(self.root.parent)).replace("\\", "/"),
                    triggers=list(meta.get("triggers") or []),
                    tools=list(meta.get("tools") or []),
                    inspired_by=list(meta.get("inspired_by") or []),
                    verifier=str(meta.get("verifier") or ""),
                    max_repair_rounds=max_repairs,
                    instructions=body,
                )
                loaded[name] = spec
        self._cache = loaded
        return loaded

    def list_skills(self, include_instructions: bool = False) -> list[dict]:
        if not self._cache:
            self.reload()
        return [s.to_public_dict(include_instructions=include_instructions) for s in self._cache.values()]

    def get(self, name: str) -> Optional[SkillSpec]:
        if name not in self._cache:
            self.reload()
        return self._cache.get(name)

    def match_intent(self, text: str) -> list[str]:
        low = (text or "").lower()
        hits: list[str] = []
        for spec in self._cache.values():
            if any(t.lower() in low for t in spec.triggers):
                hits.append(spec.name)
        return hits


skill_registry = SkillRegistry()
