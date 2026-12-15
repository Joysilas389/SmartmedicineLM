# SmartMedicineLM

**An AI medical educator built for clinical reasoning, first-principles mastery, and high-stakes licensing exams.**

SmartMedicineLM teaches medicine from plain-English intuition to exact board terminology (problem representation → pivot clue → mechanism → look-alike differentiation → decisive clinical action), grounds answers in your own exam-scoped documents with page-level citations, and turns every lesson into spaced-repetition flashcards.

## Exam Modes

| Mode | Scope | Status |
|---|---|---|
| **USMLE Mode** | Step 1 (basic science), Step 2 CK (clinical decisions), Step 3 (CCS & longitudinal care) | Live |
| **CRE Mode (MDC Ghana)** | Common Registration Examination (200 MCQs) — Internal Medicine, Surgery, Obs & Gynae, Paediatrics, Community Health & Ghana STG | Live |
| **PRIMARIES Mode** | Ghana & West African Colleges (GCPS / WACP / WACS) | Under construction |

## Core Capabilities

- **Clinical Reasoning & First-Principles Engine:** Composable teaching modules adapt to intent (learn from zero, pasted vignette, compare, review, active recall, illustrated notes, spot the error) and learner level. Study tools under every answer support *Clinical reasoning*, *Change 1 clue*, *Trace backward*, *Disease timeline*, *Build the case*, and *Distractor check*.
- **Interactive Visuals & Practice Labs:** Declarative zero-overlap medical diagrams, motion SVG studio, 10-second ECG strip generator, physiology models (O₂-Hb, LV pressure-volume, acid-base), imaging/auscultation pin labs, calculation drills, whiteboard, and Step 3-style case simulations.
- **Exam-Scoped Document Library:** Upload PDF, DOCX, TXT, Markdown, CSV, or images. Layout-aware parsing + hybrid BM25/semantic search cite exact pages (`[S1]`) that open directly in the built-in PDF viewer. USMLE and CRE documents are automatically scoped to their exam track.
- **Active Recall & Mistake Coach:** FSRS/SM-2 flashcards, adaptive Today study plan, knowledge graph (~340 seeded concepts with prerequisite detection), Prior Study Notes linking related past cases, Study Reminders, and Mistake Coach for root-cause remediation.
- **Offline-First & Portable:** Local-first PWA (IndexedDB) with one-click lossless Excel (`.xlsx`) backup/restore, offline answers from your own material when disconnected or out of API credit, and optional Postgres cross-device sync.
- **Model-Agnostic AI:** Supports Anthropic (Claude), DeepSeek, Google Gemini, OpenAI-compatible APIs, Hugging Face (MedGemma), automatic failover, optional fast-model routing (`FAST_PROVIDER` / `FAST_MODEL`), and demo mode.

## Quick Deploy (Vercel)

1. Import this repository on [vercel.com](https://vercel.com) and deploy (see [docs/DEPLOY.md](docs/DEPLOY.md)).
2. Add at least one provider key in **Settings → Environment Variables** and redeploy:

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API key (recommended; supports vision & optional web evidence) |
| `DEEPSEEK_API_KEY` | DeepSeek API key |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Google Gemini key (aistudio.google.com/apikey) and model name (default `gemini-4-neon`), `GEMINI_THINKING` (`none` / `low` / `medium` / `high`, default `low`) |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` | Any OpenAI-compatible provider |
| `HF_TOKEN`, `HF_ENDPOINT_URL`, `HF_MODEL` | MedGemma on Hugging Face (see [docs/MEDGEMMA.md](docs/MEDGEMMA.md)) |
| `MODEL_PROVIDER` / `MODEL_FALLBACK` | Primary provider (`anthropic`, `deepseek`, `gemini`, `openai`, `medgemma`, `demo`) and failover (`auto` / `none`) |
| `FAST_PROVIDER`, `FAST_MODEL` | Optional fast model for quick Q&A, recall, and spot-the-error turns |
| `DATABASE_URL` | Optional Vercel/Neon Postgres for accounts, sync, and usage limits |
| `OWNER_EMAIL` | Unlocks the Owner dashboard (stats, feedback inbox, review approvals) |
| `APP_ACCESS_CODE` | Optional shared passcode when accounts are off |

## Project Layout

```text
api/           Vercel Edge Functions (/api/chat, /api/generate, /api/auth, /api/sync, /api/models, /api/health)
ai/            Model providers, composable teaching controller, pedagogy modules, question/task generators
frontend/      Offline-first PWA (Bootstrap 5, IndexedDB, PDF viewer, FSRS flashcards, visual & ECG labs)
database/      PostgreSQL + pgvector schema and migrations
tools/         Manifest builder & opt-in Python improvement pipeline (tools/improve)
docs/          Deployment, MedGemma setup, architecture
tests/         Node test suite (node --test) + Python unit tests
```

## Local Development

```bash
npm install && npm test   # run JS test suite
npm run local             # run locally on any device with automatic Excel backup
npx vercel dev            # serve frontend + Edge API routes at http://localhost:3000
```

## Safety

SmartMedicineLM is an educational tool and does not replace clinical judgement, local guidelines, or senior review. Only upload materials you own or are licensed to use.

---
© Joysilas389 · joysilas389@gmail.com
