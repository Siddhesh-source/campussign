# Smart assist (zero cost)

How to give CampusSign the helpful parts of "AI" — fill the form from one sentence, summarise a request for the approver, read scanned forms, answer policy questions — **with no paid service and no language model**. Everything runs in plain code on our server or in the user's browser. **Not built yet**; the build steps are prompts 15–17 in `prompts-next.md`.

Because nothing here calls a language model, it does not fall under "AI/LLM features" in the out-of-scope list (`docs/CONTEXT.md`).

## Rules

1. **Assist suggests, a person confirms.** Nothing is submitted, approved, returned or sent by assist. The signature covers only what the person submitted or typed.
2. **Nothing assist produces goes into a signed payload or on chain** unless a person accepted it (by submitting the form or sending the comment).
3. **Deterministic and testable.** The same input always gives the same output, so every behaviour is covered by `npm test`.
4. **Falls back silently.** If assist finds nothing, the screen is exactly today's screen.
5. **No data leaves CampusSign.** No third-party API; OCR language data and search run from our own server or the browser.
6. **One interface, swappable later.** All of it sits behind an `Assistant` interface, so a model-backed version can replace one function later if there is ever budget, without touching screens or tests.

## Architecture

```
web (React)                                   api (Express)
───────────                                   ─────────────
New request: "Describe it" box  ──────────►  POST /api/assist/draft      ─┐
Review card: summary + warnings ──────────►  GET  /api/assist/brief/:id   ├─► assist.ts ─► intake.ts  (type, fields)
Return sheet: reason chips      ──(catalogue of reasons, static)          │              rules.ts   (warnings)
Send page: scanned PDF          ─► tesseract.js in the browser ─► findSpots (existing)   brief.ts   (summary sentence)
"Can I…?" box                   ─► MiniSearch in the browser over /api/handbook/index.json
Admin → Impact                  ──────────►  GET  /api/admin/return-reasons (counts)
```

| File | Role |
| --- | --- |
| `apps/api/src/assist.ts` | The `Assistant` interface and its rules-based implementation; `/api/assist/*` routes behind `ASSIST_ENABLED` (default on). |
| `apps/api/src/intake.ts` | Sentence → `{ type, form, missing[] }`. |
| `apps/api/src/rules.ts` | Warnings for a request version (dates, numbers, missing attachment, thin purpose). |
| `apps/api/src/brief.ts` | Summary sentence + "changed since you approved" + warnings for the review card. |
| `packages/shared/src/assist.ts` | zod schemas for draft, brief, return reasons; shared by API and web. |
| `packages/shared/src/returnReasons.ts` | The fixed list of return reasons, each tied to a field. |
| `apps/api/db/012_assist.sql` | `approvals.reason_codes` (JSON array) and `assist_log` (feature, user, request, outcome: accepted / edited / discarded / none). |
| `apps/web/src/lib/ocr.ts` | Lazy-loaded OCR for scanned PDFs (`tesseract.js`, language data served from `/ocr/`). |
| `apps/web/src/lib/handbook.ts` | Lazy-loaded MiniSearch over the handbook index. |
| `apps/web/src/components/AssistDraft.tsx`, `ReviewBrief.tsx`, `ReturnReasons.tsx`, `HandbookAsk.tsx` | UI pieces; render nothing when assist is off or has nothing to say. |

New dependencies: `zod`, `chrono-node` (API), `tesseract.js`, `minisearch` (web). All free and open source; no keys, no accounts.

## 1. Describe it, we fill the form

**User:** on New request, a box above the list: *"Robotics fest in Hall B on 5 Nov for about 120 students"* → **Fill the form**. The matching request type opens with fields filled; fields it could not find are outlined and named ("Add the purpose"). The student checks and submits as today.

**How (`intake.ts`):**

1. **Type** by keyword score against each catalogue type. Keywords live next to each type in `catalog.ts` (`keywords: ['fest', 'event', 'competition', 'workshop', 'seminar', …]`; on-duty: `'od', 'on duty', 'on-duty', 'hackathon', 'conference', 'industrial visit'`; bonafide: `'bonafide', 'certificate', 'scholarship', 'passport', 'bank'`; no-dues: `'no dues', 'clearance', 'leaving'`). Highest score wins; a tie or zero score returns no type and the UI shows the normal list.
2. **Date** with `chrono-node`: `chrono.parseDate(text, todayIST, { forwardDate: true })`, so "next Friday" and "5 Nov" resolve to the coming date; day-month order as used in India.
3. **Numbers** by pattern: `(\d+)\s*(students|people|participants|members|attendees)`, "about/around/approx N".
4. **Venue** by matching a venue list (`venues` table or a constant list until venues exist): case-insensitive, also "hall b" / "Hall-B".
5. **Title**: the text before the first "on/in/at/for" with the date/venue/number removed, trimmed to 80 characters; otherwise left for the student.
6. **Purpose**: any text after "for/to/because" that was not used above.
7. Run the result through the existing `cleanForm(fields, form)`, then list required fields still empty as `missing`.

**Tests:** a table of about 40 sentences (plain English, short forms like "OD", Hinglish word order, typos in keywords, relative dates against a fixed clock) with the expected type and fields. Target: right type on 90%+, no field filled with something that is not in the sentence.

## 2. Approver summary and warnings

**User:** at the top of the review card:

> **Event permission** · Robotics fest · Hall B · 7 Nov (Sun) · 120 students
> **Changed since you approved v1:** date 5 Nov → 7 Nov · venue Hall B → Auditorium
> ⚠ 7 Nov is a Sunday · ⚠ Purpose is one line · ⚠ "poster attached" but nothing attached

**How:**

- **Summary line** (`brief.ts`): a template per request type from the catalogue's own field labels; no prose generation.
- **Changes**: from `request_versions` (the amendment flow already computes changed fields); shown only for approvers who signed an earlier version or round.
- **Warnings** (`rules.ts`), each a pure function with tests:
  - date is a Sunday or a holiday (a `holidays` list the Admin can edit; empty by default),
  - date in the past, or less than 48 h away (tight for the chain),
  - headcount above the venue's capacity (once venues have capacity),
  - text mentions "attached / attachment / poster / letter" but no attachment,
  - purpose under 15 words,
  - the same student has another open request of the same type on the same date.

Computed on request; cheap enough not to cache. Shown only to people on the chain and the admin; never in a signature, the PDF or the chain.

## 3. Return reasons instead of free text

**Approver:** the Return sheet shows reason chips first, each tied to a field: *Change the date · Change the venue · Lower the headcount · Add detail to the purpose · Attach a supporting letter · Wrong request type · Other*. Picking chips fills the comment box with clear sentences ("Please change the date."), which the approver can edit. PIN and signing work as today; the signed comment is whatever is in the box.

**Student:** a returned request shows **What to change** as a checklist; each item jumps to its field and ticks off when the field changes.

**Stored:** `approvals.reason_codes` (JSON). The signature payload stays exactly as today (comment text only), so old signatures still verify.

## 4. Signature spots on scanned PDFs

`findSpots` (`apps/web/src/lib/pdf.ts`) reads the PDF's text layer, which a scan or photo does not have. When it finds nothing:

1. Render each page to a canvas (pdf.js already does this for the preview).
2. OCR it in the browser with `tesseract.js` (`createWorker('eng')`, `recognize(canvas, {}, { blocks: true })` for word positions). Worker, core and language files are served from our own `/ocr/` path, not a CDN, and only downloaded when a scan is opened.
3. Feed the recognised words with their positions into the existing label matching that `findSpots` uses, then show the boxes as draggable suggestions.

The PDF itself is not changed; its hash is computed as today. Slow phones show progress per page and a "Place boxes yourself" button at all times.

## 5. "Can I…?" — search the handbook

1. Admin uploads the college handbook PDFs (Admin → Handbook).
2. The server extracts text per page (pdf.js / pdf-lib text extraction already in the stack) and writes `handbook/index.json`: `{ doc, page, text }` per page or paragraph.
3. The browser loads the index on first use and searches it with MiniSearch (fuzzy, prefix, boosted headings).
4. Results show the best three passages with document name and page, plus **Start this request** when a passage mentions a request type's keywords.

No answer is "written" — the student reads the college's own words, with the page to cite.

## 6. Why requests come back (Registrar)

Admin → Impact gets a table from `reason_codes`: per request type, how often each reason was used in the last 30 / 90 days. The top reason per type becomes a hint under the matching field on the New request form ("Most returns: purpose too short").

## Logging and privacy

- `assist_log` records which feature ran and whether the student kept, edited or discarded the result — no form text.
- Nothing leaves our server or the user's device; no third-party calls; OCR language data is self-hosted.

## Testing

- `npm test` covers `intake.ts` (sentence table), `rules.ts` (each warning), `brief.ts` (template per type), return reasons stored and signature payload unchanged, `ASSIST_ENABLED=0` → 404, and "with and without assist, the signed payload is byte-identical".
- OCR and handbook search run in the browser and are tested by the user (project rule: no UI tests).

## Later, if there is budget

Swap the implementation behind `Assistant.draft` and `Assistant.brief` for a model-backed one (structured output validated by the same zod schema and `cleanForm`). Screens, tests and rules stay the same; the rules-based version stays as the fallback when the model is down.
