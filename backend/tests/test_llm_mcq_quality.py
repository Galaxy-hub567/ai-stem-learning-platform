"""Offline fixtures for BYOK question generation and independent re-solving."""

import json
import random
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from httpx import Request
from openai import APITimeoutError

from app.llm import service
from app.llm.providers import ResolvedLLMConfig
from app.llm.validator import GeneratedQuestion, shuffle_mcq_options


CFG = ResolvedLLMConfig("user_byok", "custom", "https://fixture.invalid/v1", "fixture", "test-only", 0.3)
MATH = dict(stem="方程 2x = 6 的解为多少？", options=["3", "2", "4", "6"], answer="A",
            explanation="两边同除以 2 得 x = 3。")
PHYSICS = dict(stem="质量 2 kg 的物体加速度为 3 m/s²，合力大小为多少？",
               options=["2 N", "6 N", "3 N", "5 N"], answer="B", explanation="由 F=ma 得 6 N。")
CHEMISTRY = dict(stem="水的摩尔质量是多少？", options=["16 g/mol", "17 g/mol", "18 g/mol", "19 g/mol"],
                 answer="C", explanation="水分子含两个氢原子和一个氧原子，摩尔质量为 18 g/mol。")


def _batch(*questions):
    return json.dumps({"questions": questions}, ensure_ascii=False)


def _generate(count=1, retries=0):
    return service.generate_questions_with_llm(
        CFG, "严格输出 JSON", "生成单选题", max_retries=retries, expected_mcq=count,
        expected_short=0, verify_mcqs=True, shuffle_mcq=False,
    )


@pytest.mark.parametrize("review", ["{}", "[]", '{"letter":"E"}', '{"letter":true}', '{"letter":', "无法解析"])
def test_invalid_review_cannot_pass_verification(monkeypatch, review):
    call = Mock(side_effect=[_batch(MATH), review])
    monkeypatch.setattr(service, "_call_chat_json", call)
    with pytest.raises(ValueError, match="独立复核.*格式"):
        _generate()
    assert call.call_count == 2


@pytest.mark.parametrize("error", [
    TimeoutError("test-only-token https://fixture.invalid"),
    APITimeoutError(request=Request("POST", CFG.base_url)),
])
def test_verification_outage_stops_without_regeneration_or_raw_error(monkeypatch, error):
    call = Mock(side_effect=[_batch(MATH, PHYSICS), error])
    monkeypatch.setattr(service, "_call_chat_json", call)
    with pytest.raises(ValueError, match="独立复核.*超时") as caught:
        _generate(count=2, retries=2)
    assert "test-only-token" not in str(caught.value) and "fixture.invalid" not in str(caught.value)
    assert call.call_count == 2


def test_failed_review_never_publishes_a_remediation_quiz(tmp_path, monkeypatch):
    from sqlmodel import Session, select

    from app import worker_handlers
    from app.database import _build_engine
    from app.models import AsyncTask, Question, Quiz, WrongQuestion
    from init_db import seed_all

    engine = _build_engine(f"sqlite:///{(tmp_path / 'review.db').as_posix()}")
    monkeypatch.setattr(worker_handlers, "get_effective_llm_config", lambda *_: CFG)
    call = Mock(side_effect=[_batch(MATH), '{"letter":"unknown"}'] * 3)
    monkeypatch.setattr(service, "_call_chat_json", call)
    try:
        seed_all(engine)
        with Session(engine) as db:
            original = db.exec(select(Question).join(Quiz).where(Quiz.subject == "math")).first()
            wrong = WrongQuestion(student_id="student_a", question_id=original.id)
            db.add(wrong)
            db.flush()
            db.add(AsyncTask(id="review", user_id="student_a", task_type="remediate_wrong",
                             payload_json=json.dumps({"wrong_question_ids": [wrong.id]})))
            db.commit()
            quiz_ids = set(db.exec(select(Quiz.id)))
            task = worker_handlers.process_next_task(db)
            assert task.status == "failed" and task.result_json is None
            assert "独立复核" in task.error_msg and "格式" in task.error_msg
            assert call.call_count == 6
            assert set(db.exec(select(Quiz.id))) == quiz_ids
    finally:
        engine.dispose()


@pytest.mark.parametrize("review", ['{"letter":"NONE"}', '{"letter":"A"}', "{}", "bad JSON"])
def test_invalid_review_only_replaces_the_missing_question(monkeypatch, review):
    call = Mock(side_effect=[
        _batch(MATH, PHYSICS), '{"letter":"a"}', review,
        _batch(CHEMISTRY), '{"letter":"C"}',
    ])
    monkeypatch.setattr(service, "_call_chat_json", call)
    result = _generate(count=2, retries=1)
    assert [q.stem for q in result] == [MATH["stem"], CHEMISTRY["stem"]]
    assert "单选题 1 道" in call.call_args_list[3].args[1][-1]["content"]


def test_byok_tutor_preserves_history_when_provider_rejects_temperature(monkeypatch):
    client = Mock()
    reply = SimpleNamespace(content=PHYSICS["explanation"])
    client.chat.completions.create.side_effect = [
        RuntimeError("temperature is not supported"),
        SimpleNamespace(choices=[SimpleNamespace(message=reply)]),
        SimpleNamespace(choices=[]),
    ]
    monkeypatch.setattr(service, "create_openai_client", lambda cfg: client)
    history = [{"role": "user", "content": PHYSICS["stem"]}]
    assert service.chat_tutor_with_llm(CFG, "解释单位", history) == reply.content
    request = client.chat.completions.create.call_args.kwargs
    assert request["messages"] == [{"role": "system", "content": "解释单位"}, *history]
    assert "temperature" not in request
    with pytest.raises(ValueError, match="返回内容为空"):
        service.chat_tutor_with_llm(CFG, "解释单位", history)


def test_byok_without_json_mode_still_requires_independent_answer(monkeypatch):
    replies = iter([_batch(PHYSICS), '{"letter":"B","note":"2 × 3 = 6 N"}'])

    def create(**request):
        if "response_format" in request:
            raise RuntimeError("response_format json_object is not supported")
        message = SimpleNamespace(content=next(replies))
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])

    client = Mock()
    client.chat.completions.create.side_effect = create
    monkeypatch.setattr(service, "create_openai_client", lambda cfg: client)
    question, = _generate()
    assert question.answer == "B" and question.options[1] == "6 N"
    calls = client.chat.completions.create.call_args_list
    assert len(calls) == 4
    review = calls[-1].kwargs
    assert review["temperature"] == 0 and "response_format" not in review
    assert "B. 6 N" in review["messages"][1]["content"]
    assert PHYSICS["explanation"] not in review["messages"][1]["content"]


def test_duplicate_and_surplus_items_do_not_spend_extra_review_calls(monkeypatch):
    call = Mock(side_effect=[_batch(MATH, MATH, PHYSICS, CHEMISTRY), '{"letter":"A"}', '{"letter":"B"}'])
    monkeypatch.setattr(service, "_call_chat_json", call)
    assert [q.stem for q in _generate(count=2)] == [MATH["stem"], PHYSICS["stem"]]
    assert call.call_count == 3


@pytest.mark.parametrize("explanation", [
    "两边同除以 2 得 x = 3，故选 A。",
    "B、C、D 代入后均不成立。",
    "只有第一个选项满足等式。",
    "将答案代回原式，选项Ａ正确。",
])
def test_shuffle_preserves_positional_explanations(explanation):
    q = GeneratedQuestion(**{**MATH, "explanation": explanation})
    result = shuffle_mcq_options(q, random.Random(42))
    assert result.answer == "A" and result.options == MATH["options"]
    assert result.explanation == explanation


def test_shuffle_keeps_content_based_answer_and_normalizes_labels_before_validation():
    options = ["A. 3", "B. 2", "C. 4", "D. 6"]
    q = GeneratedQuestion(**{**MATH, "options": options})
    result = shuffle_mcq_options(q, random.Random(42))
    assert result.options != MATH["options"]
    assert result.options["ABCD".index(result.answer)] == "3"
    assert result.explanation == MATH["explanation"]
    with pytest.raises(ValueError, match="重复选项"):
        GeneratedQuestion(**{**MATH, "options": ["A. 3", "B. 3", "C. 4", "D. 6"]})


def test_option_normalization_preserves_ratios_and_rejects_empty_labeled_choices():
    ratios = ["a:b", "b:a", "1:2", "2:1"]
    assert GeneratedQuestion(**{**MATH, "options": ratios}).options == ratios
    labeled = ["Ａ：a:b", "Ｂ：b:a", "Ｃ：1:2", "Ｄ：2:1"]
    assert GeneratedQuestion(**{**MATH, "options": labeled}).options == ratios
    with pytest.raises(ValueError, match="非空选项"):
        GeneratedQuestion(**{**MATH, "options": ["A. 3", "B. ", "C. 4", "D. 6"]})
