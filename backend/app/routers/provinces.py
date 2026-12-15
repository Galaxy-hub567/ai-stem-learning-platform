import json
from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.database import get_session
from app.models import ProvinceProfile
from app.schemas import ProvinceOut

router = APIRouter(prefix="/api/provinces", tags=["Provinces"])


def _to_out(p: ProvinceProfile) -> ProvinceOut:
    try:
        topics = json.loads(p.high_freq_topics_json or "{}")
    except json.JSONDecodeError:
        topics = {}
    return ProvinceOut(
        code=p.code,
        name=p.name,
        exam_region=p.exam_region,
        exam_mode=p.exam_mode,
        textbook_version=p.textbook_version,
        math_style=p.math_style,
        physics_style=p.physics_style,
        chemistry_style=p.chemistry_style,
        high_freq_topics=topics,
    )


@router.get("", response_model=list[ProvinceOut], summary="获取全国 31 省市高考考情列表（支持按考区卷别筛选）")
def list_provinces(
    exam_region: str | None = None,
    session: Session = Depends(get_session),
):
    stmt = select(ProvinceProfile).order_by(ProvinceProfile.code)
    if exam_region and exam_region.strip():
        stmt = stmt.where(ProvinceProfile.exam_region == exam_region.strip())
    rows = session.exec(stmt).all()
    # Keep ALL first, then sort alphabetically by name/code
    rows = sorted(rows, key=lambda r: (0 if r.code == "ALL" else 1, r.exam_region, r.code))
    return [_to_out(r) for r in rows]


@router.get("/{code}", response_model=ProvinceOut, summary="获取单个省份考情详情")
def get_province(code: str, session: Session = Depends(get_session)):
    row = session.get(ProvinceProfile, code.upper())
    if not row:
        raise HTTPException(status_code=404, detail=f"未找到省份考情配置：{code}")
    return _to_out(row)
