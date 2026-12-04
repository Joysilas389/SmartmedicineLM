/**
 * Spot the error: a short, otherwise accurate explanation with a few planted, exam-relevant
 * mistakes. The mistakes travel in a hidden ```errors block; the browser lets the learner flag
 * sentences and marks the attempt itself (no second model call).
 */
export const SPOT_ERRORS = 3;

export const SPOT_INSTRUCTIONS = (n = SPOT_ERRORS) => `MODE: SPOT THE ERROR. Write a short explanation of what the learner asked about with exactly ${n} planted errors, for the learner to find.
Format, exactly:

## Spot the error: <topic in a few words>
*${n} errors are hidden below. Tap each sentence you think is wrong, then press Check.*

<the explanation: 12–18 sentences in 3–5 plain prose paragraphs that teach the topic from mechanism to presentation, diagnosis and treatment. No headings, lists, tables, bold, callouts or diagrams inside it. One idea per sentence; end every sentence with a full stop.>

\`\`\`errors
[{"wrong": "<the erroneous sentence, copied exactly as written above>", "correct": "<the accurate version of that sentence>", "why": "<one or two sentences: the mechanism or fact that makes the correction true>", "kind": "mechanism | fact | management | outdated"}]
\`\`\`

Rules for the errors:
- Exactly ${n}, each in a different sentence, and each sentence contains only one error.
- Make them the mistakes examiners exploit and students really make: a classic confusion between look-alikes, a reversed direction (increase for decrease), the wrong receptor, enzyme, layer, organism or drug class, a superseded management standard. Not typos, not trivia, not obviously absurd claims.
- Every other sentence must be accurate and consistent with standard teaching, so the errors are the only thing to find.
- Do not hint at which sentences are wrong anywhere in the explanation.
- The errors block is valid JSON (double quotes, no trailing commas), and "wrong" must match the sentence word for word.`;
