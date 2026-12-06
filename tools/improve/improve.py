#!/usr/bin/env python3
"""
SmartMedicineLM improvement pipeline (run by the developer, on a computer or in Termux).

  python improve.py export            # read opted-in learners' signals → out/events.jsonl (anonymised)
  python improve.py analyse           # out/events.jsonl → out/report.md + out/report.json
  python improve.py propose           # show what deserves attention (dry run)
  python improve.py propose --draft   # let Claude draft the wording (needs ANTHROPIC_API_KEY)
  python improve.py propose --draft --write   # save proposals for review in the Owner dashboard
  python improve.py all --draft --write       # all of the above

Environment:
  DATABASE_URL       the same Neon connection string as in Vercel (read access is enough for export)
  IMPROVE_SALT       a long random secret used to pseudonymise learners (keep it private, keep it stable)
  ANTHROPIC_API_KEY  optional, for --draft
  ANTHROPIC_MODEL    optional, default claude-sonnet-4-5

Nothing reaches learners until you approve it in SmartMedicineLM → Owner dashboard →
Improvements to review.
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

from improve_lib import ALLOWED_STORES, Event, Proposal, analyse, candidates, draft_prompt, events_from_feedback, events_from_records, filter_existing, render_markdown

OUT = Path(__file__).with_name("out")
DEFAULT_LOOKBACK_DAYS = 90


def lookback_days_from(args=None) -> int:
    raw = getattr(args, "lookback_days", None)
    if raw is None:
        raw = os.environ.get("IMPROVE_LOOKBACK_DAYS", str(DEFAULT_LOOKBACK_DAYS))
    try:
        return max(0, int(raw))
    except (TypeError, ValueError):
        return DEFAULT_LOOKBACK_DAYS


def connect():
    url = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")
    if not url:
        sys.exit("Set DATABASE_URL to your Neon connection string (Vercel → Settings → Environment Variables).")
    try:
        import psycopg  # type: ignore
    except ImportError:
        sys.exit("Install the database driver first:  pip install -r requirements.txt")
    return psycopg.connect(url)


def salt() -> str:
    s = os.environ.get("IMPROVE_SALT", "")
    if len(s) < 16:
        sys.exit("Set IMPROVE_SALT to a long random secret (16+ characters), for example:\n  export IMPROVE_SALT=$(python -c 'import secrets;print(secrets.token_hex(24))')")
    return s


RUNS_TABLE = """CREATE TABLE IF NOT EXISTS improve_runs (
    id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
    learners int NOT NULL DEFAULT 0, proposals int NOT NULL DEFAULT 0, report jsonb NOT NULL DEFAULT '{}')"""


def say(args, text: str) -> None:
    """--quiet (used on GitHub, whose logs are public for this repository) prints counts only."""
    if not getattr(args, "quiet", False):
        print(text)


def cmd_export(args) -> None:
    days = lookback_days_from(args)
    cutoff_ms = int((time.time() - days * 86400) * 1000) if days > 0 else 0
    with connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT id FROM users WHERE improve_opt_in")
        ids = [r[0] for r in cur.fetchall()]
        print(f"Opted-in learners: {len(ids)}")
        rows: list[dict] = []
        fb: list[dict] = []
        if ids:
            if cutoff_ms > 0:
                cur.execute(
                    "SELECT user_id, store, data, deleted FROM sync_records WHERE user_id = ANY(%s) AND store = ANY(%s) AND updated_at >= %s",
                    (ids, list(ALLOWED_STORES), cutoff_ms),
                )
            else:
                cur.execute(
                    "SELECT user_id, store, data, deleted FROM sync_records WHERE user_id = ANY(%s) AND store = ANY(%s)",
                    (ids, list(ALLOWED_STORES)),
                )
            rows = [{"user_id": str(u), "store": s, "data": d, "deleted": dl} for u, s, d, dl in cur.fetchall()]
            try:
                if days > 0:
                    cur.execute(
                        "SELECT user_id, kind, message FROM feedback WHERE user_id = ANY(%s) AND created_at >= now() - make_interval(days => %s)",
                        (ids, days),
                    )
                else:
                    cur.execute("SELECT user_id, kind, message FROM feedback WHERE user_id = ANY(%s)", (ids,))
                fb = [{"user_id": str(u), "kind": k, "message": m} for u, k, m in cur.fetchall()]
            except Exception:  # no feedback table yet
                conn.rollback()
                fb = []
    s = salt()
    events = events_from_records(rows, s) + events_from_feedback(fb if ids else [], s)
    OUT.mkdir(exist_ok=True)
    with (OUT / "events.jsonl").open("w", encoding="utf-8") as f:
        for e in events:
            f.write(json.dumps(dataclasses.asdict(e), ensure_ascii=False) + "\n")
    print(f"Wrote {len(events)} anonymised events to {OUT / 'events.jsonl'}")


def load_events() -> list[Event]:
    p = OUT / "events.jsonl"
    if not p.exists():
        sys.exit("Run `python improve.py export` first.")
    return [Event(**json.loads(line)) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]


def cmd_analyse(args) -> None:
    rep = analyse(load_events(), min_attempts=args.min_attempts)
    OUT.mkdir(exist_ok=True)
    (OUT / "report.md").write_text(render_markdown(rep), encoding="utf-8")
    (OUT / "report.json").write_text(json.dumps(dataclasses.asdict(rep), indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Report written ({rep.learners} opted-in learners, {sum(rep.counts.values())} signals)")
    if args.save_report:
        report = dataclasses.asdict(rep)
        for r in report.get("reported", []):
            r.pop("examples", None)  # the dashboard summary carries counts, not learners' words
        with connect() as conn, conn.cursor() as cur:
            cur.execute(RUNS_TABLE)
            cur.execute("INSERT INTO improve_runs (learners, report) VALUES (%s, %s) RETURNING id", (rep.learners, json.dumps(report)))
            args.run_id = cur.fetchone()[0]
            conn.commit()
        print("Report saved for the Owner dashboard.")


def claude(prompt: str) -> str:
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        sys.exit("--draft needs ANTHROPIC_API_KEY.")
    body = json.dumps(
        {"model": os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-5"), "max_tokens": 300, "messages": [{"role": "user", "content": prompt}]}
    ).encode()
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=body,
        headers={"content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.loads(r.read())
    return "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text").strip()


def load_existing_proposals() -> set[tuple[str, str]]:
    """Reads (topic, kind) pairs already pending or approved so Claude is never called for duplicates."""
    if not (os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")):
        return set()
    try:
        with connect() as conn, conn.cursor() as cur:
            cur.execute("SELECT topic, kind FROM improvements WHERE status IN ('pending', 'approved')")
            return {(str(t), str(k)) for t, k in cur.fetchall()}
    except Exception:
        return set()


def cmd_propose(args) -> None:
    rep = analyse(load_events(), min_attempts=args.min_attempts)
    props = candidates(rep, min_reports=args.min_reports, min_lost=args.min_lost)
    if not props:
        print("Nothing needs attention yet. (Thresholds: --min-reports, --min-lost)")
        return
    # Check existing pending/approved items BEFORE calling Claude to avoid wasted drafting calls.
    if args.write or args.draft:
        existing = load_existing_proposals()
        if existing:
            props = filter_existing(props, existing)
            if not props:
                print("0 new proposal(s) ready (all candidates already pending or approved).")
                if args.write and getattr(args, "run_id", None):
                    with connect() as conn, conn.cursor() as cur:
                        cur.execute("UPDATE improve_runs SET proposals = 0 WHERE id = %s", (args.run_id,))
                        conn.commit()
                return
    if args.draft and not os.environ.get("ANTHROPIC_API_KEY"):
        print("No ANTHROPIC_API_KEY: proposals are saved with placeholder wording to edit before approving.")
        args.draft = False
    ready: list[Proposal] = []
    for p in props:
        if args.draft:
            text = claude(draft_prompt(p))
            if not text or text.strip().upper().startswith("NO_CHANGE"):
                say(args, f"- skip {p.kind} · {p.topic}: drafting found nothing to change")
                continue
            p = dataclasses.replace(p, text=text[:600])
        ready.append(p)
        say(args, f"- {p.kind:10} · {p.topic} ({p.evidence} signals)\n    {p.text[:200]}")
    print(f"{len(ready)} proposal(s) ready.")
    if not args.write:
        print("Dry run. Add --write to send these to the Owner dashboard for review.")
        return
    with connect() as conn, conn.cursor() as cur:
        n = 0
        for p in ready:
            cur.execute("SELECT 1 FROM improvements WHERE topic = %s AND kind = %s AND status IN ('pending','approved')", (p.topic, p.kind))
            if cur.fetchone():
                continue  # already waiting or live
            cur.execute(
                "INSERT INTO improvements (kind, topic, text, evidence, detail) VALUES (%s, %s, %s, %s, %s)",
                (p.kind, p.topic, p.text, p.evidence, json.dumps({"examples": p.examples[:5]})),
            )
            n += 1
        if getattr(args, "run_id", None):
            cur.execute("UPDATE improve_runs SET proposals = %s WHERE id = %s", (n, args.run_id))
        conn.commit()
    print(f"Saved {n} new proposal(s). Review them in SmartMedicineLM → Owner dashboard → Improvements to review.")


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description="SmartMedicineLM improvement pipeline")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("export", "analyse", "analyze", "propose", "all"):
        p = sub.add_parser(name)
        p.add_argument("--min-attempts", type=int, default=5)
        p.add_argument("--min-reports", type=int, default=2)
        p.add_argument("--min-lost", type=int, default=2)
        p.add_argument("--lookback-days", type=int, default=None, help="days of records to export (default IMPROVE_LOOKBACK_DAYS or 90; 0 = all)")
        p.add_argument("--draft", action="store_true", help="draft the wording with Claude")
        p.add_argument("--write", action="store_true", help="save proposals for review")
        p.add_argument("--save-report", action="store_true", help="store the report for the Owner dashboard")
        p.add_argument("--quiet", action="store_true", help="print counts only (for public logs)")
    args = ap.parse_args(argv)
    if args.cmd in ("export", "all"):
        cmd_export(args)
    if args.cmd in ("analyse", "analyze", "all"):
        cmd_analyse(args)
    if args.cmd in ("propose", "all"):
        cmd_propose(args)


if __name__ == "__main__":
    main()
