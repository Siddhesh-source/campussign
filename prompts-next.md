# CampusSign — Next Prompts (12–25)

The next line of work after `prompts.md` (prompts 1–11, all done). The ideas behind each prompt and why they matter are in `docs/LEVEL_UP.md`; the smart-assist design is in `docs/AI_ASSIST.md`.

Run them in order, one per session or one per turn. Each prompt is self-contained, reads `/docs` first and updates `/docs` last.

## Ground rules (apply to every prompt)

- **Everything in `prompts.md` → Ground rules still applies** (one central CTA per screen, no UI tests or browser checks, backend in bulk, `npm test` until green, never push red, docs updated every prompt, no mention of the competition or how this build is evaluated), **except its scope line:** the scope is now `docs/CONTEXT.md` plus the prompt being run.
- **Zero budget.** Only free and open-source libraries and free services. No paid APIs, no hosted language models, nothing that needs a card. AWS stays within what the current deployment already uses; anything that could cost money is optional and says so.
- **The core workflow must keep working after every prompt:** submit → route by role → sign → seal → verify, plus amend, version, revoke and the offline gate. The demo e2e test (`apps/api/test/demo.e2e.test.ts`) stays green.
- **Signatures are sacred.** No prompt changes what an existing signed payload contains, so every document signed before still verifies. New signed fields go in a new payload version (prompt 14).
- **Assist never decides.** Anything computed for the user (drafts, summaries, warnings, OCR boxes) is a suggestion; only what a person submits, types or signs is signed.
- **Read first:** `CLAUDE.md`, `docs/CONTEXT.md`, `docs/PROGRESS.md`, `docs/ARCHITECTURE.md`, `docs/LEVEL_UP.md` (the section named in the prompt).
- **Finish:** update `docs/PROGRESS.md` (add the prompt to the table), `docs/DECISIONS.md`, `docs/ARCHITECTURE.md` (tables, endpoints, files) and any topic doc touched; commit with the prompt's title; push only when `npm test` is green.

## Phases

| Phase | Prompts | Goal |
| --- | --- | --- |
| A · Trust | 12–14 | Close the gaps that make the product weaker than it claims |
| B · Smart assist (zero cost) | 15–17 | Less typing for students, less reading for approvers |
| C · Everyday workflow | 18–20 | Answer "when?", match real policy, reach people on their phones |
| D · Quality and operations | 21–22 | Safer to change, easier to run, polished |
| E · Larger upgrades | 23–25 | Stronger proof and new uses |

---

## Phase A · Trust

## Prompt 12 · Verified staff designations and revocable sessions

```
Read the files in the ground rules and docs/LEVEL_UP.md §0.1 and E11. Problem: staff choose their own designation at sign-up (apps/api/src/accounts.ts) and routing picks the most recently joined holder, so anyone can sign up as HoD and receive live requests.

1. Migration: users.designation_status 'verified' | 'pending' | 'rejected' (existing and seeded staff = verified; students = verified); users.token_version integer default 0.
2. Staff sign-up creates the account as pending. Pending staff can log in and fill their profile; their home shows one line "Your designation is waiting for the Registrar" and no inbox items.
3. Routing (resolveAssignee / resolveRole) skips holders who are not verified. If no verified holder exists, keep today's fallback behaviour for that case and audit it.
4. Admin: new "Staff to verify" list (name, email, department, designation, joined) with Verify / Reject; the department's verified HoD can also verify faculty-level designations of their department. Each decision is audited (designation_verified / designation_rejected) and emails the person through the outbox.
5. Optional STAFF_EMAIL_DOMAIN: when set, staff sign-up requires that email domain.
6. Revocable sessions: the JWT carries token_version; requireAuth compares it with the user row (one indexed lookup). Bump token_version on designation change, verify/reject, password change and an Admin "Sign out everywhere".
7. Tests: pending HoD gets no routed work; verification makes routing pick them; rejected stays out; domain rule; an old token stops working after token_version bumps; demo e2e unchanged.
8. Docs: CONTEXT.md (accounts section), ARCHITECTURE.md (columns, endpoints), DECISIONS.md, PROGRESS.md. Commit "Trust: verified staff designations and revocable sessions".
```

## Prompt 13 · Withdraw, resets and a stronger revoke

```
Read the ground-rule files and docs/LEVEL_UP.md §0.2–0.4.

1. Withdraw: POST /api/requests/:id/withdraw {reason} by the student owner from in_review or returned. Open approvals become cancelled; status withdrawn; timeline "Withdrawn by student"; approvers on the chain are emailed. Not allowed once approved, sealing or sealed (amend or ask for revocation instead).
2. Password reset: POST /api/auth/forgot {email} always answers 200; when the account exists, email a one-time link (random token, stored hashed, 30 min, single use). POST /api/auth/reset {token, password} sets the password and bumps token_version.
3. PIN reset: signed in, POST /api/me/pin {password, newPin}. Wallet keys derive from WALLET_SEED + user id, so nothing else changes; audit pin_changed.
4. Stronger revoke and reopen: require the account password as well as the PIN.
5. UI (no tests): Withdraw as a secondary action on the request page; "Forgot password?" on sign-in; "Change PIN" on the profile.
6. Tests: withdraw from in_review and returned; refused when sealed; reset token single use and expiry; reset bumps token_version; revoke refused without the password; demo e2e unchanged.
7. Docs as in the ground rules. Commit "Trust: withdraw, resets, stronger revoke".
```

## Prompt 14 · Engineering core: state machine, validation, keys, payload versions, jobs

```
Read the ground-rule files and docs/LEVEL_UP.md §4 (E1, E4, E5, E6, E7). No behaviour change for users.

1. State machine (E4): apps/api/src/states.ts with a table of allowed request transitions (from → to, event). Replace every `UPDATE requests SET status` in workflow.ts and seal.ts with transition(db, id, from[], to, event), which runs `UPDATE … WHERE id = ? AND status IN (…)` and throws 409 when no row changed. Add fast-check property tests: random event sequences never reach a state outside the table, and a double approve on the same step fails cleanly.
2. Validation (E5): zod schemas in packages/shared for every request body; a validate(schema) middleware; remove `as` casts on bodies. Error format stays {error} with 400/422.
3. Keys (E1): in NODE_ENV=production the API refuses to start unless ISSUER_PRIVATE_KEY, WALLET_SEED and JWT_SECRET come from the environment; the kv fallback remains for development only. Document loading them from AWS SSM Parameter Store (standard parameters are free) in docs/DEPLOY_AWS.md.
4. Payload versions (E7): new signatures use RFC 8785 canonical JSON with a field v: 2; verification accepts v1 (today's canonicalJson) and v2. Existing signatures must still verify; add a test with a stored v1 signature.
5. Jobs (E6): anchoring, outbox and SLA work claim rows with a lease (locked_at, locked_by; stale after 2 min), retry with backoff, and mark dead after N attempts (shown on Admin). Single instance remains the deployment; this makes two safe.
6. Tests: all existing tests green plus the new ones above. Docs: ARCHITECTURE.md (state machine section now points to states.ts), TRUST.md (payload versions), DECISIONS.md, PROGRESS.md. Commit "Engineering core: state machine, validation, keys, payload versions, leased jobs".
```

---

## Phase B · Smart assist (zero cost)

## Prompt 15 · Assist plumbing and "Describe it, we fill the form"

```
Read the ground-rule files and docs/AI_ASSIST.md (rules, architecture, §1). No paid service, no language model.

1. Plumbing: apps/api/src/assist.ts with an Assistant interface (draft, brief) and the rules-based implementation; /api/assist/* router behind ASSIST_ENABLED (default 1); migration 012_assist.sql with assist_log (feature, user_id, request_id, outcome, at) and approvals.reason_codes (JSON, used in prompt 16); zod schemas in packages/shared/src/assist.ts.
2. apps/api/src/intake.ts as specified in AI_ASSIST.md §1: keywords per type added to catalog.ts; chrono-node for dates with the IST "today" and forwardDate; patterns for headcount; venue list match; title and purpose extraction; result through cleanForm; missing = required fields still empty.
3. POST /api/assist/draft {text} (student, rate limited) → {type, form, missing} or {type: null}. Nothing is saved; POST /api/assist/outcome {feature, outcome} records kept / edited / discarded.
4. UI (no tests): on New request, a "Describe it" box above the list with "Fill the form" as a secondary button; on success open the type with fields filled and missing fields outlined; on {type: null} keep the list and say "Pick the type below".
5. Tests: a table of about 40 sentences (plain English, OD/on-duty short forms, Hinglish word order, typos in keywords, relative dates against a fixed clock) with expected type and fields; ≥ 90% right type, zero fields filled with text not in the sentence; ASSIST_ENABLED=0 → 404; the signed payload of a request submitted from a draft equals one typed by hand.
6. Docs: AI_ASSIST.md (mark §1 built), ARCHITECTURE.md, DECISIONS.md, PROGRESS.md. Commit "Assist: describe it, we fill the form".
```

## Prompt 16 · Approver summary, warnings and return reasons

```
Read the ground-rule files and docs/AI_ASSIST.md §2, §3, §6.

1. apps/api/src/rules.ts: pure functions for each warning in AI_ASSIST.md §2 (Sunday/holiday, past or under 48 h, over venue capacity when known, attachment mentioned but missing, purpose under 15 words, duplicate open request same type and date). Admin-editable holidays list (empty by default).
2. apps/api/src/brief.ts: summary line from a per-type template, "changed since you approved" from request_versions for approvers who signed an earlier version or round, and the warnings. GET /api/assist/brief/:id for anyone who can view the request.
3. Return reasons: packages/shared/src/returnReasons.ts (code, label, field, sentence). The Return sheet shows chips that fill the comment; approvals.reason_codes stores the codes. The signed payload is unchanged (comment text only).
4. Student side: a returned request shows "What to change" as a checklist linked to fields, ticked when the field changes.
5. Admin → Impact: return reasons per type for the last 30 and 90 days; the top reason per type shows as a hint under its field on New request.
6. UI (no tests): ReviewBrief at the top of the review card, labelled "Summary"; warnings in warn colour; nothing shown when there is nothing to say.
7. Tests: every warning rule; brief for each request type; changes only for earlier signers; reason codes stored; signature payload byte-identical with and without reasons; impact counts.
8. Docs as in the ground rules. Commit "Assist: approver summary, warnings, return reasons".
```

## Prompt 17 · Scanned forms and handbook search

```
Read the ground-rule files and docs/AI_ASSIST.md §4, §5. Both run in the browser; the user tests them.

1. apps/web/src/lib/ocr.ts: when findSpots finds no spots, render pages with pdf.js, OCR with tesseract.js (createWorker('eng'); recognize(canvas, {}, { blocks: true })), and pass words with positions into the same label matching findSpots uses. Lazy-load; serve worker, core and English language data from /ocr/ (copied into apps/web/public at build time), never from a CDN. Show progress per page; "Place boxes yourself" always available.
2. Handbook: Admin → Handbook uploads PDFs (admin only, size limit); the API extracts text per page and writes an index (doc, page, text) served at GET /api/handbook/index.json to signed-in users. apps/web/src/lib/handbook.ts searches it with MiniSearch (fuzzy, prefix). Student home gets a "Can I…?" box showing the top three passages with document and page, and "Start this request" when a passage matches a request type's keywords.
3. Tests (API only): handbook upload admin-only, index built per page, size limit, non-admin refused.
4. Docs: AI_ASSIST.md, SIGN_IN_PLACE.md (scanned forms), ARCHITECTURE.md, DECISIONS.md, PROGRESS.md. Commit "Assist: scanned forms and handbook search".
```

---

## Phase C · Everyday workflow

## Prompt 18 · "When?" and the small things approvers and students ask for

```
Read the ground-rule files and docs/LEVEL_UP.md §2 (first six rows).

1. Expected time: from the per-role average wait already computed for Impact, return an estimate per open step and for the whole request; show "Usually signed in about N days" after submit and per step on the timeline (only when there are at least 5 past samples).
2. Inbox deadline chip per item ("Due in 5 h", "Reminder sent"); inbox sorted by deadline.
3. Seen by: set approvals.opened_at when the assignee first opens the review; timeline shows "Seen by …, time".
4. Approve with a note: optional comment on approve, printed on the PDF under that signer. It is part of the signed payload, so it uses payload v2 (prompt 14).
5. Drafts: the New request form autosaves to localStorage per type; "Repeat last request" prefills from the student's last request of that type.
6. Tests: estimates (enough / too few samples), opened_at set once and only by the assignee, approve-with-note signed and on the PDF, v1 signatures still verify.
7. Docs as in the ground rules. Commit "Workflow: expected time, deadlines, seen by, notes, drafts".
```

## Prompt 19 · Conditional routing and venues

```
Read the ground-rule files and docs/LEVEL_UP.md §1.2 and §1.4.

1. Route-step conditions in catalog.ts: { when: { field, op: '>'|'>='|'<'|'='|'in', value }, add | skip }. Resolved at submit, and again on amendment (which already re-routes by changed fields). Example rules: headcount > 200 adds Security and Registrar; off_campus = yes adds Dean SA.
2. New request shows "Goes to: …" live as the student types.
3. Venues table (name, capacity, department, active) with Admin editing; the event venue field becomes a pick-list with "Other". Clash check: another approved or sealed event in the same venue on the same date → warning before submit and in the approver summary (rules.ts). Capacity feeds the headcount warning.
4. Tests: each condition operator; chain changes on amendment; clash and capacity warnings; existing chains unchanged when no condition matches.
5. Docs: CONTEXT.md (request types), ARCHITECTURE.md, DECISIONS.md, PROGRESS.md. Commit "Workflow: conditional routing and venues".
```

## Prompt 20 · Phone notifications, digests and the gate

```
Read the ground-rule files and docs/LEVEL_UP.md §1.5 and §2 (gate rows). Free only: Web Push with VAPID keys (no paid push service).

1. Web Push: the PWA asks approvers once (from the profile, never on first load); subscriptions stored per user; the outbox also sends a push for "waiting for you" and "returned to you". The notification opens the review card.
2. Daily digest: approvers with more than 3 waiting items get one morning email instead of one per item (setting on the profile).
3. Gate: count scans per pass on the device; warn when entries exceed the approved headcount; sync counts when online. Revocation list older than 12 h shows a strong warning.
4. Tests (API): subscription save/delete, push queued with the outbox, digest grouping, scan count sync endpoint.
5. Docs: OFFLINE_GATE.md, EMAIL_SES.md, ARCHITECTURE.md, DECISIONS.md, PROGRESS.md. Commit "Reach: push, digests, gate counts".
```

---

## Phase D · Quality and operations

## Prompt 21 · CI, logs, backups and the web data layer

```
Read the ground-rule files and docs/LEVEL_UP.md §4 (E9, E12, E13, E14).

1. CI: ESLint + Prettier, tsc --noEmit per workspace, npm audit (high and above fails), coverage report with a floor at today's level. Fix what they find without changing behaviour.
2. Logs and metrics: pino with a request id on every line; GET /api/admin/metrics (anchor queue depth and oldest age, outbox backlog, dead jobs, overdue steps); Admin overview shows a warning when anything is stuck over 10 minutes.
3. Backups: SQLite busy_timeout; a restore script next to the existing backup script in deploy/, and a documented monthly restore drill. Litestream to S3 is optional and only if it stays within the free tier.
4. Web data layer: TanStack Query for fetching, caching and invalidation; replace setInterval polling in lib/hooks.ts; split Inbox.tsx and SendDocument.tsx into smaller components; lazy-load the PDF routes.
5. Tests: npm test green; metrics endpoint admin-only.
6. Docs: ARCHITECTURE.md, DEPLOY_AWS.md, DECISIONS.md, PROGRESS.md. Commit "Quality: CI, logs, backups, data layer".
```

## Prompt 22 · Polish pass

```
Read the ground-rule files, docs/LEVEL_UP.md §3 and docs/DESIGN_AUDIT.md ("Left for later"). UI only; the user tests it.

Do every item in LEVEL_UP.md §3: remove the duplicate "← Back" on desktop; restyle the approver review card and the gate screen to the audited style; Ctrl+K quick search (request id, person, page); relative times with exact IST time on hover; copy buttons for hashes, ids and tx ids; download QR as PNG; skeleton loaders; empty states that end with the next action; attachment previews; inbox count in the tab title; group the inbox by type past 10 items; remember the last delegate; password strength and PIN confirm on sign-up (warn on 1234); print stylesheet for the request page; undo toast for non-signing removals; one plain sentence under each Verify verdict; profile completeness nudge for staff; focus the PIN field when the sheet opens, Enter submits.

Keep one filled CTA per screen. npm test stays green. Update DESIGN.md, DESIGN_AUDIT.md (close "Left for later"), DECISIONS.md, PROGRESS.md. Commit "Polish pass".
```

---

## Phase E · Larger upgrades

## Prompt 23 · Anchor on a public test network

```
Read the ground-rule files, docs/BLOCKCHAIN.md and docs/LEVEL_UP.md E3. Free: Polygon Amoy testnet with faucet funds and a free RPC tier.

1. Batch anchoring: collect seals and revocations for up to N minutes, anchor one Merkle root of their document hashes per transaction, store each document's proof; verification checks the proof against the anchored root. Single-document anchoring stays supported for existing records.
2. Confirmations: a seal counts as on chain after K blocks; the UI shows "Anchoring…" until then.
3. CHAIN_MODE=amoy exercised end to end; a low-balance warning on Admin; local mode stays the default for development and tests.
4. Tests (local chain): batch of several seals, proof verifies, tampered proof fails, revocation in a batch, confirmations gate the status, old single anchors still verify.
5. Docs: BLOCKCHAIN.md, BLOCKCHAIN_EXPLAINED.md, TRUST.md, DEPLOY_AWS.md, DECISIONS.md, PROGRESS.md. Commit "Chain: batched anchoring on a public test network".
```

## Prompt 24 · Passkeys: approvers sign on their own device

```
Read the ground-rule files, docs/BLOCKCHAIN.md (approver wallets) and docs/LEVEL_UP.md E2. Free: WebAuthn, built into browsers and phones.

1. Approvers can add a passkey from the profile. When they have one, Approve / Return / Reject asks for the passkey instead of the PIN; the device signs a WebAuthn assertion whose challenge is the hash of the payload-v2 approval. The server verifies and stores the assertion with the approval.
2. Verify shows "Signed on the approver's own device" for passkey approvals. PIN signing remains for approvers without a passkey.
3. Interim hardening for PIN users: encrypt each derived wallet key under a key derived from the PIN (Argon2), so the server cannot sign for them without the PIN.
4. Tests: assertion verified against the stored public key; wrong challenge refused; PIN path unchanged; old approvals still verify.
5. Docs: TRUST.md, BLOCKCHAIN.md, CONTEXT.md, DECISIONS.md, PROGRESS.md. Commit "Trust: passkey signing".
```

## Prompt 25 · Group requests and sharing verified documents

```
Read the ground-rule files and docs/LEVEL_UP.md §1.7 and §1.8.

1. Group on-duty: a faculty coordinator files one request for a class (People → Classes) or a picked list of students; one approval chain; on sealing, each student gets their own PDF and QR, all anchored under one root (merkle.ts). Each student sees it in My requests.
2. Share links: a student creates an expiring link for a sealed document; the link shows the verdict and the PDF and can be revoked by the student.
3. Verification receipt: Verify can download a one-page receipt (verdict, hash, block, time checked).
4. Tests: group sealing produces one PDF per student with valid proofs; share link expiry and revocation; receipt contents.
5. Docs: CONTEXT.md, TRUST.md, ARCHITECTURE.md, DECISIONS.md, PROGRESS.md. Commit "Group requests and verified sharing".
```

---

## Not in these prompts (needs the user's go-ahead)

- **Registrar-managed request types** (`LEVEL_UP.md` §1.3): overlaps "no-code form builder" in the out-of-scope list.
- **College single sign-on** (§1.6): free, but needs the college's Google Workspace or Microsoft tenant.
- **A model-backed assist** (`AI_ASSIST.md`, "Later, if there is budget"): needs a paid API.
- DigiLocker, Aadhaar eSign, OTP/SMS, WhatsApp: still out of scope.
