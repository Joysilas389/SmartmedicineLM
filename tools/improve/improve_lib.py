"""
SmartMedicineLM improvement pipeline: the pure part (no database, no network).

Only learners who switched on "Help improve SmartMedicineLM" are ever read. From their
synced records this module keeps a small set of learning signals:

  * their questions and the answers they got (trimmed),
  * lesson ratings ("lost" / "partly" / "got"),
  * errors they reported in answers,
  * question attempts (right or wrong, by concept, subject and system),
  * feedback messages.

Uploaded documents, document chunks, highlights, bookmarks and whiteboards are never read.
User ids become salted one-way pseudonyms, and e-mail addresses, phone numbers and similar
identifiers are scrubbed from every piece of text.
"""
from __future__ import annotations

import hashlib
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Iterable

# The only synced stores the pipeline may read. Everything else (documents, chunks,
# highlights, bookmarks, boards, settings…) is excluded on purpose.
ALLOWED_STORES = ("messages", "reports", "questions", "attempts")

MAX_TEXT = 1500

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(\.[\w-]+)+")
_PHONE = re.compile(r"(?<!\w)(\+?\d[\d\s().-]{7,}\d)(?!\w)")
_URL_TOKEN = re.compile(r"https?://\S+")
_MRN = re.compile(r"\b(MRN|NHS|hospital number|patient id)[:#\s]*[A-Z0-9-]{4,}\b", re.I)
_GHANA_CARD = re.compile(r"\bGHA-\d{9}-\d\b", re.I)
# "My name is Kofi Mensah" / "I'm Ama": the intro is matched in any case, the name only when capitalised,
# so ordinary text such as "I am confused" is left alone.
_NAME_INTRO = re.compile(r"\b((?i:my name is|i am|i'm|this is))\s+([A-Z][a-z]+(\s+[A-Z][a-z]+)?)")


def pseudonym(user_id: str, salt: str) -> str:
    """A stable, one-way label for a learner. Without the salt it cannot be reversed."""
    if not salt or len(salt) < 16:
        raise ValueError("IMPROVE_SALT must be set to a long random secret (16+ characters).")
    return "L" + hashlib.sha256(f"{salt}:{user_id}".encode()).hexdigest()[:12]


def scrub(text: object, limit: int = MAX_TEXT) -> str:
    """Removes identifiers that could point to a person, then trims."""
    s = str(text or "")
    s = _EMAIL.sub("[email]", s)
    s = _GHANA_CARD.sub("[id]", s)
    s = _MRN.sub("[record number]", s)
    s = _URL_TOKEN.sub("[link]", s)
    s = _PHONE.sub("[phone]", s)
    s = _NAME_INTRO.sub(lambda m: f"{m.group(1)} [name]", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:limit]


def norm_topic(s: object) -> str:
    """'Nephrotic Syndrome — basics' and 'nephrotic syndrome' group together."""
    t = str(s or "").split(" — ")[0].split(" - ")[0]
    t = re.sub(r"[^a-z0-9\s]", " ", t.lower())
    t = re.sub(r"\b(the|a|an|of|and|in|on|for|to|teach me|explain|what is|about|from absolute zero|basics?)\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()[:80]


@dataclass
class Event:
    learner: str
    kind: str  # question | answer | rating | report | attempt | feedback
    topic: str = ""
    subject: str = ""
    system: str = ""
    text: str = ""
    value: str = ""  # rating value, 'correct'/'wrong', feedback kind
    at: int = 0


def events_from_records(rows: Iterable[dict], salt: str) -> list[Event]:
    """
    rows: dicts with user_id, store, data (the synced record), deleted.
    Returns anonymised events. Rows from any store outside ALLOWED_STORES are dropped.
    """
    out: list[Event] = []
    questions: dict[str, dict] = {}
    rows = [r for r in rows if r.get("store") in ALLOWED_STORES and not r.get("deleted") and isinstance(r.get("data"), dict)]
    for r in rows:
        if r["store"] == "questions":
            questions[str(r["data"].get("id"))] = r["data"]
    for r in rows:
        d, who = r["data"], pseudonym(str(r["user_id"]), salt)
        at = int(d.get("createdAt") or d.get("at") or 0)
        if r["store"] == "messages":
            if d.get("error"):
                continue
            topic = norm_topic(d.get("concept") or "")
            if d.get("role") == "user":
                out.append(Event(who, "question", topic, text=scrub(d.get("content"), 600), at=at))
            elif d.get("role") == "assistant":
                out.append(Event(who, "answer", topic, system=str(d.get("system") or ""), text=scrub(d.get("content"), 600), value=str(d.get("mode") or ""), at=at))
                if d.get("rating") in ("lost", "partly", "got"):
                    out.append(Event(who, "rating", topic, system=str(d.get("system") or ""), value=d["rating"], text=scrub(d.get("content"), 400), at=at))
        elif r["store"] == "reports":
            out.append(Event(who, "report", norm_topic(d.get("concept")), text=scrub(d.get("note"), 600), at=at))
        elif r["store"] == "attempts":
            q = questions.get(str(d.get("questionId")), {})
            out.append(
                Event(
                    who,
                    "attempt",
                    norm_topic(d.get("concept") or q.get("concept")),
                    subject=str(q.get("subject") or ""),
                    system=str(d.get("system") or q.get("system") or ""),
                    value="correct" if d.get("correct") else "wrong",
                    text=scrub(d.get("errorType") or "", 40),
                    at=at,
                )
            )
    return out


def events_from_feedback(rows: Iterable[dict], salt: str) -> list[Event]:
    return [
        Event(pseudonym(str(r["user_id"]), salt), "feedback", "", text=scrub(r.get("message"), 800), value=str(r.get("kind") or ""), at=0)
        for r in rows
        if r.get("user_id")
    ]


@dataclass
class Report:
    learners: int = 0
    counts: dict = field(default_factory=dict)
    top_topics: list = field(default_factory=list)
    confusing: list = field(default_factory=list)  # topics rated "lost" most often
    reported: list = field(default_factory=list)  # topics with reported errors
    hardest: list = field(default_factory=list)  # lowest question accuracy (min attempts)
    by_subject: list = field(default_factory=list)
    by_system: list = field(default_factory=list)
    error_types: list = field(default_factory=list)
    feedback: dict = field(default_factory=dict)


def analyse(events: list[Event], min_attempts: int = 5, top: int = 15) -> Report:
    rep = Report()
    rep.learners = len({e.learner for e in events})
    rep.counts = dict(Counter(e.kind for e in events))
    rep.top_topics = Counter(e.topic for e in events if e.kind == "question" and e.topic).most_common(top)

    ratings: dict[str, Counter] = defaultdict(Counter)
    for e in events:
        if e.kind == "rating" and e.topic:
            ratings[e.topic][e.value] += 1
    rep.confusing = sorted(
        (
            {"topic": t, "lost": c["lost"], "partly": c["partly"], "got": c["got"], "lost_rate": round(c["lost"] / max(1, sum(c.values())), 2)}
            for t, c in ratings.items()
            if c["lost"] >= 1
        ),
        key=lambda x: (-x["lost"], -x["lost_rate"]),
    )[:top]

    reports: dict[str, list] = defaultdict(list)
    for e in events:
        if e.kind == "report":
            reports[e.topic or "(no topic)"].append(e.text)
    rep.reported = sorted(({"topic": t, "count": len(v), "examples": v[:5]} for t, v in reports.items()), key=lambda x: -x["count"])[:top]

    def accuracy(key: str) -> list:
        tally: dict[str, list] = defaultdict(lambda: [0, 0])
        for e in events:
            if e.kind == "attempt" and getattr(e, key):
                tally[getattr(e, key)][0] += e.value == "correct"
                tally[getattr(e, key)][1] += 1
        return sorted(({key: k, "attempts": n, "accuracy": round(c / n, 2)} for k, (c, n) in tally.items()), key=lambda x: x["accuracy"])

    rep.hardest = [x for x in accuracy("topic") if x["attempts"] >= min_attempts][:top]
    rep.by_subject = accuracy("subject")
    rep.by_system = accuracy("system")
    rep.error_types = Counter(e.text for e in events if e.kind == "attempt" and e.value == "wrong" and e.text).most_common()
    rep.feedback = dict(Counter(e.value for e in events if e.kind == "feedback"))
    return rep


@dataclass
class Proposal:
    kind: str  # correction | teaching
    topic: str
    text: str
    evidence: int
    examples: list


def candidates(rep: Report, min_reports: int = 2, min_lost: int = 2) -> list[Proposal]:
    """
    What deserves the owner's attention, before any wording is drafted:
      * topics where 2+ learners' reports point at an error → correction
      * topics rated "lost me" 2+ times → teaching note
    The text here is a placeholder built from the evidence; `propose --draft` rewrites it.
    """
    out: list[Proposal] = []
    for r in rep.reported:
        if r["count"] >= min_reports and r["topic"] != "(no topic)":
            out.append(Proposal("correction", r["topic"], f"Learners reported problems with answers on {r['topic']}: " + " | ".join(r["examples"][:3]), r["count"], r["examples"]))
    for c in rep.confusing:
        if c["lost"] >= min_lost:
            out.append(Proposal("teaching", c["topic"], f"Learners often got lost on {c['topic']} ({c['lost']} 'lost me' ratings). Build it from the underlying mechanism step by step, define every term first, and check understanding before adding detail.", c["lost"], []))
    return out


def filter_existing(props: Iterable[Proposal], existing: set[tuple[str, str]]) -> list[Proposal]:
    """Drops proposals whose (topic, kind) is already pending or approved so drafting is skipped."""
    return [p for p in props if (p.topic, p.kind) not in existing]


def render_markdown(rep: Report) -> str:
    def table(rows, cols):
        if not rows:
            return "_None yet._\n"
        head = "| " + " | ".join(cols) + " |\n|" + "---|" * len(cols) + "\n"
        return head + "".join("| " + " | ".join(str(r.get(c, "")) for c in cols) + " |\n" for r in rows)

    lines = [
        "# SmartMedicineLM improvement report",
        "",
        f"Opted-in learners: **{rep.learners}**  ",
        "Signals: " + ", ".join(f"{k} {v}" for k, v in sorted(rep.counts.items())),
        "",
        "## Most asked topics",
        table([{"topic": t, "questions": n} for t, n in rep.top_topics], ["topic", "questions"]),
        "## Where learners got lost",
        table(rep.confusing, ["topic", "lost", "partly", "got", "lost_rate"]),
        "## Reported errors",
        table([{"topic": r["topic"], "count": r["count"], "example": r["examples"][0][:120] if r["examples"] else ""} for r in rep.reported], ["topic", "count", "example"]),
        "## Hardest topics in questions",
        table(rep.hardest, ["topic", "attempts", "accuracy"]),
        "## Accuracy by subject",
        table(rep.by_subject, ["subject", "attempts", "accuracy"]),
        "## Accuracy by system",
        table(rep.by_system, ["system", "attempts", "accuracy"]),
        "## Why questions were missed",
        table([{"error type": k, "count": n} for k, n in rep.error_types], ["error type", "count"]),
        "## Feedback received",
        table([{"kind": k, "count": n} for k, n in sorted(rep.feedback.items())], ["kind", "count"]),
    ]
    return "\n".join(lines)


DRAFT_PROMPT = """You help maintain SmartMedicineLM, an AI tutor for USMLE students. Learners reported problems
or confusion on one topic. Draft ONE short instruction (at most 2 sentences, under 60 words) that future
answers on this topic should follow.

- For a correction: state the correct, current, evidence-based fact plainly, so the tutor stops making the
  error. If the reports are wrong or unclear, reply exactly: NO_CHANGE
- For a teaching note: say how to explain the topic so learners stop getting lost.
- Never include personal details. Do not quote the learners.

Kind: {kind}
Topic: {topic}
Evidence:
{evidence}
"""


def draft_prompt(p: Proposal) -> str:
    ev = "\n".join(f"- {scrub(x, 300)}" for x in (p.examples or [p.text])[:6])
    return DRAFT_PROMPT.format(kind=p.kind, topic=p.topic, evidence=ev)
