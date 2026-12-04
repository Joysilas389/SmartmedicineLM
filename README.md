# SmartMedicineLM

An AI medical educator, not a chatbot. SmartMedicineLM teaches medicine from first principles (problem → mechanism → patient → investigations → treatment → differentials → USMLE reasoning → active recall), grounds its answers in **your own documents** with page-level citations, and turns lessons into spaced-repetition flashcards.

Built from the *SmartMedicineLM Engineering Specification* (83 sections). This repository implements **Phases 1, 2 and 3** (spec §71–73), including accounts and semantic vector search.

## What works now

- **Teaching engine**: a controller that detects how you asked (short question, "from absolute zero", "2-minute review", "test me", image) and assembles composable policy modules instead of one giant prompt. Depth: Quick / Standard / Deep / Full.
- **Claude-style workspace**: collapsible sidebar (off-canvas on phones), chat history with search, favourites, archive, rename, export to Markdown, streaming answers with a stop button.
- **Rich lessons**: rendered causal chains, Mermaid diagrams (validated and auto-repaired, colour-coded red = pathology, purple = mechanism, amber = compensation, green = normal), memory/high-yield/clinical callouts, inline flashcard decks.
- **Library**: upload PDF, DOCX, TXT, Markdown, CSV and images. PDFs are rebuilt layout-aware, split into heading-aware semantic chunks, topic-tagged, and indexed for retrieval (BM25 + medical synonyms).
- **Knowledge modes**: *My library* (source-locked: refuses rather than guesses), *Hybrid*, *General*.
- **Citations**: `[S1]` tags open the exact page in the built-in PDF viewer.
- **PDF viewer**: thumbnails, zoom, fit-width, in-document search, and page actions: *Explain this page*, *Teach this section*, *Generate questions*, *Create flashcards*.
- **Flashcard decks**: every card is filed under a basic-science discipline (Anatomy, Physiology, Biochemistry & Genetics, Pathology, Pharmacology, Microbiology, Immunology…) or a clinical specialty (Cardiology, Nephrology, Obstetrics & Gynecology, Pediatrics, Infectious disease…), from its linked concept and its wording, so a large collection stays organised. Review one deck or everything; existing cards are filed automatically the first time you open the page.
- **Flashcards**: FSRS spaced repetition (difficulty, stability, retrievability per card; SM-2 selectable), a live "recall now" estimate for every card and a due-count badge.
- **Learn**: system-by-system topic launcher.
- **Model-agnostic**: Anthropic (Claude), **MedGemma** (Google's medical model, via a Hugging Face endpoint, with automatic fallback to Claude; see `docs/MEDGEMMA.md`), any OpenAI-compatible API (OpenAI, Groq, OpenRouter, Ollama, vLLM…), or **demo mode** when no key is set, so a fresh deployment always works.
- **Responsive**: tested at 390 px (phone) and 1366 px (desktop), light and dark themes, reduced-motion support.

### Illustrated notes and study booklets
- **One page for anything:** pick **Illustrated notes** in the composer's Mode menu and send a topic, a concept or a pasted USMLE question. It comes back as one self-contained page: boxed vignette with underlined and highlighted clues, handwritten margin notes decoding them, answer with an accuracy audit (a red correction box when a source is wrong), foundational concept, first-principles mechanism chain, a hand-drawn illustration, a handwritten bedside synthesis, a clinical-differentiation box, therapy and prevention, and a three-question active recall check whose answers are hidden until tapped (and added to your flashcards).
- **Illustration styles:** visual sketch-note (coloured pencil and handwriting on a spiral-bound notebook page, with colour-coded comparison boxes) or shaded medical illustration in the Netter tradition. Drawings are vector graphics written by the model and sanitised before display (no scripts, links or external resources).
- **Booklets:** Learn → **Illustrated notes**, or Mode menu → *Make a multi-question booklet…*: choose the topic, 1–150 questions and 1–3 per batch. A progress bar and **Next** button write the following batch; questions are linked by "bridge" lines into one clinical story, never repeat a teaching point, and can spell out every abbreviation and avoid tables.
- **Print / save as PDF:** one page or the whole booklet with a cover, one question per printed page, recall answers shown.

### Learning tools
- **Step-through drawings:** illustrations that show a process are built in stages; **Step through** reveals one stage at a time with a caption, **Test me** asks what comes next before revealing it. Printing shows the whole drawing.
- **Story map:** a booklet's questions as one connected path (diagnosis, organism, and the bridge sentence leading to the next question); tap a stop to jump to its page. Printed after the cover.
- **Spot the error** (Mode menu): a short explanation with three planted, exam-style mistakes. Tap the sentences you think are wrong, press Check: found, missed (with the correction and why) and false alarms are marked in the browser, and the corrections can become flashcards.
- **Repair booklet** (Notebook → Mistakes): an illustrated page for each open mistake, built on your own question, with a section on why the option you chose was tempting.
- **Look-alike pairs** (Flashcards): pairs that questions use as distractors for each other, with the single pivot feature that separates them and why; previewed, then added as cards.
- **Physiology lab** (Practice): SmartMedicineLM writes a patient scenario and sets the model before and after the change; you predict, then the app animates the change on the oxygen–haemoglobin curve, the left ventricular pressure–volume loop or the acid–base model, and the explanation follows. Sliders stay for exploring; the models compute every number.
- **ECG strips** (Practice): SmartMedicineLM writes each case (patient, rhythm description, choices, systematic reading, mechanism, look-alike, management) for any topic you name; the app draws the 10-second lead II strip from that description on standard paper (any combination of atrial activity, AV conduction, ventricular waveform and ectopy, including fibrillation, flutter ratios, every heart block, ventricular tachycardia and fibrillation, torsades, pre-excitation, ST shifts and electrolyte patterns), so the drawing always matches the case.
- **Case simulator** (Practice): a patient who evolves with time and with your orders, in the style of the Step 3 computer-based case simulations: vital-sign monitor, results that take realistic time, nurse responses, and a scored debrief with the ideal sequence. Resumable on the same device.
- **Tutor dialogue** (headphones under any answer): the answer rewritten as a short tutor–student conversation, read aloud with two voices, transcript highlighted as it plays; kept with the answer so replaying is free.

### Phase 2

- **Knowledge graph** (§30): ~340 seeded concepts across 18 systems covering Step 1, Step 2 CK and Step 3 (basic sciences, organ systems, psychiatry, paediatrics, obstetrics & gynecology, surgery & emergency, dermatology, pharmacology, biostatistics, ethics and prevention) with prerequisites and clinical relations (causes, presents with, diagnosed by, treated by, differential of…). Every full lesson returns a hidden structured block that adds new concepts and relations, so the graph grows as you study. Browse it under **Knowledge**, with a map diagram per concept.
- **Prerequisite engine** (§29): before each lesson the app finds the topic's prerequisite chain and, from your learner model, tells the teacher to *teach*, *briefly review* or *skip* each one. The chosen plan is shown above the answer.
- **Learner model** (§28): every concept tracks understanding, recall and application separately, plus confidence calibration, errors by type and review dates. Evidence comes from lesson self-ratings ("How well did this make sense?"), flashcard reviews and question attempts.
- **Question engine** (§26, §51): USMLE-style vignettes by topic, system, weak areas, a document in your library (optionally source-locked) or your saved bank. Tutor mode explains after each question; timed exam mode has a 90 s/question timer, navigation grid, mark-for-review, answer changes and post-test analysis. Options can be eliminated, confidence is recorded, and options are shuffled so the answer position is unbiased. Every question explains why the answer is right, why each distractor is wrong and what finding would make it right, the clues, the mechanism chain and the high-yield point.
- **Error analysis** (§27): each miss is classified into the spec's eight error types (a suggestion is pre-selected from the distractor you chose and your confidence), linked to its prerequisites, and turned into a flashcard automatically.
- **Progress dashboard** (§52–53): overall and per-system mastery split into understanding / recall / application, weakness map (strong, moderate, needs review, critical gap), prerequisite bottlenecks with the chain that explains them, error-type breakdown with advice, and a 7-day review forecast.
- **Study plan** (§54): from exam date, hours per day and an optional first-pass target: phases, need-weighted system rotation, today's tasks with one-tap start, and a weekly plan. It is recomputed from your learner model every time, so it adapts.

### Learning from use (opt-in, Python)
- Learners can switch on **Settings → Help improve SmartMedicineLM** (off by default).
- The developer runs `tools/improve` (Python), which reads only opted-in learners' questions, answers, ratings, reported errors and question results. Data is anonymised, and documents are never read.
- It writes a report and proposes corrections and teaching notes. You approve them in **Owner dashboard → Improvements to review**, and approved ones are then checked by every answer on that topic. See [tools/improve/README.md](tools/improve/README.md).

### Home page, menu, feedback and install
- **Public home page** for signed-out visitors: a live patient-monitor animation (drawn at full screen sharpness), a typed teaching demo, why SmartMedicineLM exists, how it works, what's inside, real reviews, and Support. **Sign in** and **Create account** open as a pop-up.
- **Menu:** grouped sidebar on computers (Study · My stuff · Insights), one *Search everything* button, chats in their own scrolling list, and one account menu. On phones there's a bottom tab bar (Today · Chat · Study · Library · Me). Sources is a tab inside Library; Concept map is a tab inside Progress.
- **Feedback:** *Send feedback* in the account menu, the Me tab and Settings (stars, kind, message; optionally a public review under first name and exam).
- **Owner dashboard** (`OWNER_EMAIL` only): total accounts, new and active learners, feedback inbox, and approval of reviews. Reviews appear on the home page only after you approve them, and only when their author allowed it.
- **Add to Home Screen:** installs like an app on Android (one tap), iPhone/iPad (guided Share → Add to Home Screen) and computers.
- **Visits:** Vercel Web Analytics (enable it in the project's Analytics tab).
- **Steps and subjects:** the home page covers Step 1, Step 2 CK and Step 3. Flashcard decks and the Questions page use the 13 Step 1 subjects as question banks list them (Anatomy … Physiology), alongside organ systems.
- **Share:** WhatsApp, Telegram, Facebook, X, LinkedIn, email, copy link or the phone's share sheet, on the home page and in the app (account menu / Me tab). Shared links show a preview card.
- **Answers that fit:** every answer is told how much room it has and plans to finish cleanly; if one still runs out, the app fetches the rest automatically (up to two rounds) into the same message.

### Web evidence when your library has nothing
- Library passages count as sources only when they share the question's distinctive terms (or match it strongly by meaning), so an unrelated note no longer gets forced into an answer.
- When nothing in your library is relevant, Claude searches reputable, evidence-based medical sites (NIH and StatPearls, CDC, WHO, NICE, USPSTF, Cochrane, major journals and specialty societies) and cites them as numbered **[W1]** links with a **Web sources** list under the answer.
- Composer **Knowledge** menu or Settings → **Web evidence**: *When my library has nothing* (default), *Always add web references* (merges web evidence with your [S#] library sources and flags conflicts), or *Off*. **Source-locked** mode never searches.
- Needs Claude with web search allowed for your API organisation (Anthropic charges about $10 per 1,000 searches plus tokens). If it is not allowed, answers carry on from general knowledge.

### Accounts, sync and semantic search

- **Accounts (optional)**: connect Vercel's Postgres and learners sign in (PBKDF2-hashed passwords, signed HttpOnly session cookies, lock-out after repeated failures, sign out everywhere, account deletion, optional sign-up code). Without a database the app stays single-user.
- **Cross-device sync**: every device keeps a full local copy; changes queue in an outbox and sync in the background (last write wins), including settings. Signing out leaves the device clean; a second person on the same device never sees the first person's data.
- **Semantic search**: passages are embedded in the browser with all-MiniLM-L6-v2 (Web Worker, WebAssembly) and fused with BM25 by reciprocal rank fusion, so "why do my ankles swell" finds a passage about oncotic pressure. No API key; a 23 MB model downloads once. Toggle in Settings.

### Study system

- **Today**: one screen with the day's session in order — due flashcards (interleaved across decks), open mistakes to re-test, 10 mixed questions from weak areas, your weakest concepts to re-learn, and a calculation drill — with an estimated time and your exam countdown.
- **Notebook**: *Mistakes* (missed questions not yet answered correctly, grouped by error type, with one-tap re-tests, plus lessons you rated "lost me"), *Highlights* by ink colour (each can become a fill-in-the-blank card), *Bookmarks* (saved passages with notes), and *Reports*.
- **Practice**: calculation cases written by SmartMedicineLM (anion gap, Winter's formula, A–a gradient, corrected calcium, osmolality, creatinine clearance, 2×2 tables, NNT): the model writes the vignette and chooses coherent values, the formula computes the answer and the worked steps (random numbers only if no AI can be reached); and image-reading practice on your own library images.
- **Search** across lessons, flashcards, questions, highlights, bookmarks, concepts and library documents.
- **Practice exam scores** (Progress): enter NBME/UWSA results; after three, a line through your own scores relates app mastery to real results, shown with its error.
- **Full-length blocks**: 40 questions, timed at exam pace.
- **Under every answer**: *Explain differently*, *Explain it back* (your explanation is graded), *Listen* (read aloud), *Print summary* (one page), *Report an error* (open reports are checked in future answers on that topic), *From my sources* (dims what is not cited from your documents), *Deeper / Simpler* on each section, and an estimated cost.
- **Knowledge**: *Map it yourself* — rebuild a concept's links from memory, with distractors; *Explain it back*.
- **Clinical rotation** (Settings): lessons add an "On the ward" note for your current rotation.
- **Guideline flags**: management points that commonly change appear in a "Check the current guideline" box.
- **Sharing**: share a flashcard deck or question block as a link; the items travel inside the link, nothing is uploaded.
- **Chat tags**: tag chats and filter with `#tag` in the chat search.
- **Offline**: once visited, flashcards, notebook, practice and saved lessons work without a connection (network-first, so updates are never hidden).

### When AI credit runs out: offline answers

If the provider reports that your credit has run out, or the AI service cannot be reached, a question is answered from **your own material** instead of failing: the most relevant sentences from your documents (recommendation language preferred; methods, references and footers excluded; distinctive words weighted over ubiquitous ones) with page citations, the most relevant paragraphs from lessons the AI already wrote for you, what the knowledge map says about the concept, and your related flashcards. Nothing is generated, so nothing can be invented. Settings → Answers can also switch to *Save credits* (always answer this way, no AI cost) or turn the fallback off. The sidebar shows "AI credit used up · offline answers" until AI answers work again. Questions you already have (Question bank), flashcards, Practice calculations, the notebook and search all work with no credit.

Why not train a private model on the documents? Training or fine-tuning needs GPU time and money, and a trained model still blends what it absorbed and cannot cite the page a claim came from. Retrieval answers only from what is there, with sources, at no cost.

### Prompt coach

As you type or paste, the app works out what you have (a topic, a passage from a book, a question vignette, lab values, a question) and offers the prompts most likely to produce understanding: for a vignette, *walk me through it*, *hint only, no answer*, *next best step* or *mechanism* depending on your exam, *what if one detail changed*; for a passage, *explain in plain language*, *what must I remember*, *what does it assume I know*; for a topic, prompts built from the knowledge graph such as *compare with its classic differential*, *why does it cause its hallmark finding* and *what do I need first*. The lightbulb in the composer opens a categorised library of prompt templates.

Typeface: Apple's system font (San Francisco) on iPhone, iPad and Mac, then Helvetica Neue / Helvetica, across the whole interface, lessons, diagrams and whiteboard. These fonts come with the device, so nothing is downloaded; devices without them (most Android phones and Windows PCs) use their closest built-in equivalent (Roboto or Arial). Hand-written booklet notes keep Caveat.

### The teaching engine

The master education specification (learner levels, layered architecture, the 80/20 knowledge hierarchy, first-principles derivation, "why" and "why not" reasoning, negative findings, misconceptions and exceptions, analogies with their limits, cross-linking, cognitive-load management, synthesis and retention, evidence honesty and safety) lives in `ai/teacher/pedagogy.js` as composable modules rather than one giant prompt. The controller assembles only what the turn needs:

- **Learner level** (Settings → Teach me as a): beginner, medical student, exam candidate, resident, specialist, or detected from your question.
- **Subject frameworks** switch on from the question itself: ECG (rate → rhythm → axis → intervals → ST/T), imaging, acid–base (pH → primary → compensation → gap → delta), laboratory interpretation, pharmacology (target → mechanism → effect → adverse → contraindications), anatomy, microbiology, physiology-first, pathology, emergency ABCDE, and differential frameworks. At most two per answer.
- **Situational modes**: *compare* ("X vs Y") builds a discriminator table; *case* ("give me a clinical case") withholds the diagnosis and makes you reason; *re-explain* fires on "I don't understand" (or the **Explain differently** button on any answer) and is forbidden from repeating the same explanation.
- **Lean when it should be**: a one-line factual question gets a short brief, not the whole doctrine; a full lesson gets hierarchy, misconceptions, synthesis and a quality self-check.

### Phase 3: images, interactive diagrams, whiteboard

- **Medical image understanding**: when you attach an image, choose ECG, X-ray/CT/MRI, histology, pathology, clinical photo or diagram (or auto-detect). Each type gets a systematic read (e.g. ECG: rate → rhythm → axis → intervals → P → QRS → ST/T → interpretation), then the mechanism behind every finding.
- **Image practice**: "Let me read it first" hides the answer and gives you a checklist; your reading is then graded against the image (what you got right, what you missed, the systematic reading, mechanism, memory anchor, error types).
- **Interactive diagrams**: tap any box in a diagram or step in a causal chain to ask about it; "Test me" hides a chain's steps so you rebuild it from memory. On Knowledge pages, diagram boxes open that concept.
- **Whiteboard**: pen (pressure-sensitive with a stylus), highlighter, arrow, line, box, text, eraser, undo/redo, image backgrounds for annotating ECGs or X-rays, PNG export. **Ask SmartMedicine** sends the drawing to be explained or checked, and **Draw from memory** challenges you to sketch a mechanism and have it graded.

### Where your data lives (no subscription needed)

The browser's IndexedDB is only a fast working copy. The lasting record is an **Excel workbook** you control, with one sheet per kind of data (Flashcards, Progress, Chats, Messages, Questions, Attempts, Documents, Document text, Whiteboards, Settings, Files). Readable columns are for reading in Excel; the `Record` columns hold the exact data so restoring is lossless (long lessons are split over several cells because Excel caps a cell at 32,767 characters).

| How | Where it works | What happens |
|---|---|---|
| **Save / restore a backup** | everywhere, including the hosted site | One tap writes `SmartMedicineLM-<date>.xlsx` to Downloads, originals included. Restore merges (newest wins) or replaces. The sidebar nags when a backup is overdue. |
| **A folder on your computer** | Chrome/Edge on desktop | Pick a folder once; `SmartMedicineLM.xlsx` is kept up to date automatically, the previous copy is kept, and PDFs/images go into `files/`. |
| **Local mode (Termux)** | Android/any computer with Node | `npm run local` serves the app from your device and writes the workbook to your storage (`Internal storage/SmartMedicineLM/`) with 10 hourly backups. Clearing the browser loses nothing: the app reloads from the file. |

You can edit the **Flashcards** sheet in Excel: change a question, answer or concept, or type new cards into empty rows, and they come back when you restore (the review schedule is preserved). Accounts and server sync remain optional extras, not a requirement.

Everything is **local-first**: chats, documents, flashcards, questions and progress live in the browser's IndexedDB. No database is required to deploy. The PostgreSQL + pgvector schema for the server phase is in `database/`.

## Quick deploy

1. Push this folder to GitHub (see [docs/DEPLOY.md](docs/DEPLOY.md) for Termux step-by-step).
2. On [vercel.com](https://vercel.com) → **Add New… → Project** → import the repository → **Deploy**. No settings to change: there is no build step.
3. Add an API key under **Settings → Environment Variables**, then **Redeploy**:

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Use Claude (recommended) |
| `ANTHROPIC_MODEL` | Optional, defaults to `claude-sonnet-5` |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_MODEL` | Any OpenAI-compatible service instead |
| `OPENAI_VISION` | `true` if that model accepts images |
| `HF_TOKEN`, `HF_ENDPOINT_URL`, `HF_MODEL` | MedGemma on a Hugging Face Inference Endpoint (see `docs/MEDGEMMA.md`) |
| `MODEL_PROVIDER` | Force `anthropic`, `openai`, `medgemma` or `demo` |
| `CHAT_PROVIDER`, `QUESTIONS_PROVIDER` | Optional: a different provider for lessons/chat or for question writing |
| `MODEL_FALLBACK` | `auto` (default): another configured provider answers if the chosen one fails; `none` to turn off |
| `WEB_SEARCH` | `off` to never search the web (default: on, with Claude) |
| `WEB_SEARCH_MAX_USES` | Searches allowed per answer, 1–8 (default 4) |
| `WEB_SEARCH_DOMAINS` | Comma-separated sites to search instead of the built-in reputable list |
| `OWNER_EMAIL` | Your account email (comma-separate several). Unlocks the **Owner dashboard**: user stats, the feedback inbox and review approval |
| `PAYSTACK_DONATE_URL` | Optional: your Paystack Payment Page link (`https://paystack.com/pay/...`). Shows a **Support SmartMedicineLM** button in the sidebar and Settings; hidden when unset |
| `APP_ACCESS_CODE` | Optional password so strangers cannot spend your API credit |

Without a key the app runs in demo mode and explains how to connect a model.

## Project layout

```
api/              Vercel edge functions: /api/chat (streaming), /api/generate (questions), /api/auth, /api/sync, /api/models, /api/health
ai/providers/     ModelProvider abstraction: anthropic, openai-compatible, huggingface (MedGemma), demo, fallback
ai/teacher/       Teaching policy modules + controller (intent, mode, depth, sources, prerequisites)
ai/tasks/         Structured generation tasks (question writer) + demo items
frontend/         Static Bootstrap 5 app (served as-is)
  js/             app (router), chat, render, library, ingestion, retrieval, viewer,
                  flashcards, learn, settings, validators, store (IndexedDB), state, ui,
                  graph-seed + graph (knowledge graph), learner-model, knowledge-store,
                  srs (FSRS/SM-2), questions + question-parse, progress, study-plan, knowledge,
                  account + sync, embeddings + embed-worker (semantic search), whiteboard
  css/app.css     Design system (light/dark, responsive)
database/         PostgreSQL + pgvector schema and migrations (001 initial, 002 Phase 2, 003 accounts/sync)
docs/             Deployment, architecture, roadmap
tests/            node --test suite: controller, providers, renderer, graph, learner model, FSRS, questions, study plan
```

## Local development

```bash
npm run local     # run the whole app from your own device, saving to an Excel file
npm install && npm test   # full suite; set TEST_DATABASE_URL to also run the account/sync tests against PostgreSQL
npx vercel dev    # serves frontend + /api locally on http://localhost:3000
```

## Safety

SmartMedicineLM is an educational tool. It can be wrong and it does not replace clinical judgement. Only upload material you own or are licensed to use.

---
© Joysilas389 · joysilas389@gmail.com
