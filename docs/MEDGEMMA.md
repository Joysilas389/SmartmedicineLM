# MedGemma: Google's medical model as SmartMedicineLM's teacher

SmartMedicineLM can send lessons, pasted USMLE vignettes and question writing to **MedGemma** through Hugging Face, with Claude (or any other configured model) kept as an automatic backup.

## Which MedGemma

| Model | MedQA (USMLE-style, 4 options)* | Images | GPU it needs |
|---|---|---|---|
| `google/medgemma-27b-text-it` (default) | 87.7% | no (images go to the backup model) | large: 1× A100 80 GB or 2× L40S/A10G-class |
| `google/medgemma-27b-it` | similar | yes | same as above |
| `google/medgemma-4b-it` | 64.4% | yes (X-ray, ECG, histology…) | small: 1× L4 / A10G 24 GB |

\* From Google's model card. For USMLE questions the 27B text model is the one to use.

## 1. Accept the licence (once)

Sign in at huggingface.co with the account your token belongs to, open the model page (e.g. huggingface.co/google/medgemma-27b-text-it) and accept the Health AI Developer Foundations terms. Without this, every request fails with a "gated" error.

## 2. Create an Inference Endpoint

MedGemma is **not** on Hugging Face's free serverless inference, so a token alone cannot run it. It runs on a dedicated endpoint, billed per hour while it is running.

1. On the model page: **Deploy → Inference Endpoints** (or ui.endpoints.huggingface.co → New).
2. Pick a GPU from the table above. Container: the default (TGI or vLLM) is fine.
3. **Advanced / container settings:**
   - Max input length: **16384** or more (the teaching prompt alone is 2–4 k tokens, plus your library passages and the chat so far).
   - Max number of tokens (input + output): **24576** or more.
4. **Automatic scale-to-zero:** turn it on (e.g. after 15 min idle) so you are not billed while you sleep. The first question after a pause wakes it up; that takes a few minutes, and meanwhile the backup model answers.
5. Security level: **Protected** (needs your token). Create it and copy the **Endpoint URL**.

## 3. Add the variables in Vercel

Vercel → project → **Settings → Environment Variables**:

| Variable | Value |
|---|---|
| `HF_TOKEN` | your `hf_…` token (fine-grained token with access to your endpoints is enough) |
| `HF_ENDPOINT_URL` | the endpoint URL from step 2 |
| `MODEL_PROVIDER` | `medgemma` |
| `HF_MODEL` | `google/medgemma-27b-text-it` (or the model you deployed) |
| `HF_VISION` | `false` for the 27B text model, `true` for 4B / 27B multimodal |
| `HF_MAX_TOKENS` | `4096`–`8192` (MedGemma writes at most 8192 per answer) |

Optional:

| Variable | Effect |
|---|---|
| `QUESTIONS_PROVIDER=anthropic` | MedGemma teaches, Claude writes the Question bank (Claude follows the strict JSON format more reliably) |
| `CHAT_PROVIDER=medgemma` | MedGemma only for lessons/vignettes, while `MODEL_PROVIDER` stays as it was |
| `MODEL_FALLBACK=none` | never fall back; show MedGemma's error instead |
| `HF_THINKING=true` | experimental: asks the 27B model to reason silently first; its hidden reasoning is stripped from the answer |

Keep `ANTHROPIC_API_KEY` set if you have it: that is the backup when the endpoint is asleep or down, and the model that reads images when MedGemma is text-only.

Then **Deployments → ⋯ → Redeploy**. Settings → AI in the app shows *MedGemma (Hugging Face)*, the model, and the backup.

**Never put the token in the code or commit `.env`.** It belongs only in Vercel's variables (and in `.env` on your own phone for local mode; `.env` is in `.gitignore`).

## 4. Local mode (Termux)

Add the same lines to `.env` in the project folder (`nano .env`), then `npm run local`.

## Troubleshooting

| Message | Fix |
|---|---|
| "MedGemma is waking up…" | The endpoint was scaled to zero. Wait 2–5 minutes and ask again (the backup answered meanwhile if one is set). |
| "…not available on Hugging Face's serverless inference" | `HF_ENDPOINT_URL` is missing. |
| "Accept the MedGemma terms…" | Step 1, with the same account as the token. |
| 401 / 403 | Token wrong, expired, or lacks access to the endpoint. |
| Answers stop with *Continue* | Raise `HF_MAX_TOKENS` (max 8192) and the endpoint's max tokens. The app already shrinks the request automatically when the endpoint's context is too small. |
