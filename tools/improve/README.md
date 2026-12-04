# SmartMedicineLM improvement pipeline (Python)

SmartMedicineLM gets better from how learners use it, **with their permission**:

1. A learner switches on **Settings → Help improve SmartMedicineLM** (off by default).
2. You run this pipeline. It reads only those learners' questions, answers, lesson ratings ("Lost me"), reported errors and question results. Names, emails, phone numbers and IDs are removed, and each learner becomes a random label.
3. It writes a report (what's asked most, where learners get lost, which answers were reported as wrong, accuracy by subject and system) and **proposes** corrections and teaching notes.
4. You review each proposal in the app (**Owner dashboard → Improvements to review**), edit the wording, then approve or reject it.
5. Approved corrections and notes are checked by every answer on that topic from then on.

**Never read:** uploaded documents and their text, highlights, bookmarks, whiteboards, settings. **No AI model is trained** on anyone's data, and nothing about one learner is shown to another.

## Setup (once)

On a computer or in Termux (`pkg install python`):

```bash
cd tools/improve
pip install -r requirements.txt
export DATABASE_URL='postgres://…'          # Vercel → Settings → Environment Variables → DATABASE_URL
export IMPROVE_SALT="$(python -c 'import secrets;print(secrets.token_hex(24))')"   # save it, keep it the same each run
export ANTHROPIC_API_KEY='sk-ant-…'         # optional: lets Claude draft the wording (--draft)
```

Keep `IMPROVE_SALT` private and the same between runs, so the same learner gets the same label. Without it, labels cannot be traced back to anyone.

## Run

```bash
python improve.py all                    # export → report → list what needs attention (dry run)
python improve.py all --draft            # same, with Claude drafting each correction / teaching note
python improve.py all --draft --write    # save the proposals for review in the app
```

The output goes to `tools/improve/out/` (`events.jsonl`, `report.md`, `report.json`). That folder is git-ignored; delete it when you're done.

Thresholds: a topic needs at least `--min-reports 2` reports from learners, or `--min-lost 2` "Lost me" ratings, before it's proposed. One learner's complaint is never enough on its own. A proposal already waiting or approved is not added twice.

## Tests

```bash
python -m unittest discover tools/improve                                   # privacy and analysis
TEST_DATABASE_URL=postgres://… node --test tests/improve.e2e.test.js        # the whole loop on a real database
```
