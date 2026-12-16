# Level up: improvement ideas

A ranked list of concrete next steps for CampusSign, from large to small. Each item says **what** changes, **why** it matters for students, approvers or the registrar, and **where** it lands in the code. Nothing here is built yet. Items marked **(needs go-ahead)** touch the "Out of scope for v1" list in `docs/CONTEXT.md`.

Effort: **S** about half a day · **M** 1–3 days · **L** about a week.

---

## 0. Fix first: trust gaps in what already exists

These are not new features. They close holes that make the current product weaker than it looks.

| # | Gap | Why it matters | Fix | Effort |
| --- | --- | --- | --- | --- |
| 0.1 | **Anyone can sign up as HoD or Dean SA.** The designation is self-declared (`apps/api/src/accounts.ts`, signup), and routing picks the *most recently joined* holder, so a new account takes over live requests at once. | The whole chain of trust rests on "the right person signed". Today a student could register as HoD of their own department and approve their own request. | Staff sign-ups start as `pending_verification`; they can log in but get no routed work until the Registrar (or the department's existing HoD) approves the designation from a new **Admin → Staff to verify** list. Routing skips unverified holders. Audit entry `designation_verified`. Optionally restrict staff sign-up to the college email domain (`STAFF_EMAIL_DOMAIN`). | M |
| 0.2 | **No way for a student to withdraw a request.** The state machine has no `withdrawn` state. | Plans get cancelled; today the request sits in approvers' inboxes until someone rejects it. | `POST /api/requests/:id/withdraw {reason}` from `in_review` or `returned`; open approvals become `cancelled`; approvers see "Withdrawn by student". | S |
| 0.3 | **PIN reset and password reset do not exist.** | A forgotten PIN locks an approver out of signing; the only fix is the database. | Email a one-time reset link (outbox already exists); PIN reset also re-derives nothing (wallets come from `WALLET_SEED` + user id), so it is safe. | S |
| 0.4 | **Revoke is protected only by the 4-digit PIN.** | Revocation is irreversible and public on chain. | Require password re-entry *and* PIN for revoke and reopen, or an emailed confirmation code. | S |

---

## 1. Substantial improvements

### 1.1 Smart assist, at zero cost

The helpful parts of "AI" without a paid service or a language model: plain code on our server and in the browser. **Assist suggests, a person confirms;** nothing it produces enters a signed payload or the chain unless a person accepted it. Full design: `docs/AI_ASSIST.md`; build steps: prompts 15–17 in `prompts-next.md`.

| Feature | What the user sees | How (free) | Effort |
| --- | --- | --- | --- |
| **a. Describe it, we fill the form** | One sentence (*"Robotics fest in Hall B on 5 Nov for about 120 students"*) opens the right request type with fields filled and missing ones named. | Keyword scoring per type, `chrono-node` for dates, patterns for numbers, venue list match, then `cleanForm`. | M |
| **b. Approver summary and warnings** | Top of the review card: one summary line, what changed since they approved, warnings (Sunday or holiday, too soon, over capacity, attachment mentioned but missing, thin purpose). | Templates + version diff + `rules.ts` pure functions. | M |
| **c. Return reasons** | Reason chips on the Return sheet; the student gets a "What to change" checklist linked to fields. | Fixed reason list tied to fields; stored as `reason_codes`, signature payload unchanged. | S |
| **d. Sign spots on scanned PDFs** | "Find sign spots" works on scans and photos. | `tesseract.js` OCR in the browser, self-hosted language data, fed into the existing `findSpots` matching. | M |
| **e. Search the handbook** | "Can I…?" box shows the college's own passages with page numbers and a "Start this request" button. | Text extracted per page on upload; MiniSearch in the browser. | M |
| **f. Why requests come back** | Admin → Impact: return reasons per type; top reason becomes a hint on the form. | Counts over `reason_codes`. | S |

A model-backed version can replace `Assistant.draft` / `Assistant.brief` later, behind the same interface, if there is ever budget.

### 1.2 Conditional routing rules

Today each request type has one fixed chain in `apps/api/src/catalog.ts`. Real policy is conditional: headcount over 200 adds Security and the Registrar; an off-campus event adds the Dean; an amount over ₹10,000 adds Accounts.

- Add `conditions` to route steps: `{ when: { field: "headcount", op: ">", value: 200 }, add: ["security"] }`.
- Resolved once at submit (and re-resolved on amendment, which already re-routes by changed fields).
- The New request screen shows "Goes to: …" live as the student types, so the chain is never a surprise.
- Effort: **M**. Pairs naturally with 1.3.

### 1.3 Request types managed by the Registrar (needs go-ahead: overlaps "no-code form builder")

Move the catalogue from code into the database with an Admin editor: fields (text, date, number, choice, file), the chain (drag roles into order, mark parallel steps), `affectedBy` per role, SLA hours per step, and the PDF template text. Versioned, so sealed documents keep the definition they were signed under (store the type version in `request_versions`).

Why: every new form currently needs a developer and a deploy. This is the single biggest step from "one department's demo" to "a college's system". Effort: **L**.

### 1.4 Venues and calendar awareness

Event permission asks for a venue as free text. Make venues a resource (name, capacity, owner) and check:

- clash with another approved event in the same venue and time,
- headcount above capacity,
- dates inside the exam window or a holiday (an Admin-maintained academic calendar).

Clashes show on the student's form before submit and in the reviewer brief. Sealed events block the slot. Effort: **M–L**.

### 1.5 Push notifications and one-tap review on phones

The web app is already a PWA with a service worker. Add Web Push so approvers get "Riya's event permission is waiting (due in 6 h)"; tapping opens the review card with the PIN sheet ready. Also a daily digest email instead of one email per item for approvers with many items. Effort: **M**.

### 1.6 College single sign-on

Log in with the college Google Workspace or Microsoft account (OIDC). Removes passwords to manage, proves the email belongs to the college, and makes 0.1 much easier (the directory says who is staff). Keep email + password as a fallback. Effort: **M**.

### 1.7 Group requests

A coordinator files one on-duty request for a whole class or team (pick a class from People → Classes). One approval chain, one decision, but each student gets their own sealed PDF and QR, all anchored under one Merkle root (the Merkle code in `apps/api/src/merkle.ts` already exists). Saves 30 identical requests. Effort: **M–L**.

### 1.8 Third-party verification

Employers, other colleges and embassies verify documents today one at a time on the Verify page. Add:

- a **share link** the student creates for a sealed document, with an expiry, showing the verdict and the PDF;
- a small **verification API** with keys for organisations that check many documents;
- a printable **verification receipt** (verdict, block number, time checked).

Effort: **M**.

### 1.9 Production hardening for real use

- **Postgres** (the schema is already Postgres-compatible) for concurrent use and managed backups.
- **Daily encrypted backups** of the database and PDFs with a tested restore script (`deploy/` has a backup script; add restore and a monthly restore drill).
- **Monitoring:** uptime check on `/api/health`, alert when the anchor queue or email outbox has items stuck for more than 10 minutes.
- **Polygon Amoy / mainnet mode** exercised on the live server, not just local chain, with a funded-wallet balance alert.

Effort: **M** each.

---

## 2. Medium improvements

| Idea | Why | Where | Effort |
| --- | --- | --- | --- |
| **Drafts and autosave** | Long forms lost on a refresh; there is no draft state today. | Save form to `localStorage` per type; optional server draft later. | S |
| **"Repeat last request"** | On-duty and bonafide are filed again and again with the same fields. | Prefill New request from the student's last request of that type. | S |
| **Expected time to signed** | Students' main question is "when?". | Use the per-role average wait already computed for Impact; show "Usually signed in about 2 days" on submit and a per-step ETA on the timeline. | S |
| **SLA countdown on inbox items** | Approvers cannot see what is close to its deadline. | "Due in 5 h" / "Reminder sent" chip per item; sort by deadline. | S |
| **Seen by** | "Is the HoD even looking at it?" | Record `opened_at` (column exists) when the assignee opens the review; show "Seen by Prof. Kulkarni, 10:42" on the timeline. | S |
| **Approve with a note** | Approvers often approve with a condition ("max 100 people"). | Optional comment on approve, printed on the PDF under that signer. Included in the signed payload. | S |
| **Inbox split view and shortcuts** | Approvers with 20 items click back and forth. | Desktop: list left, review right; `J`/`K` to move, `A` to approve (still asks for PIN). | M |
| **Gate: event check-in count** | Security checks passes but not numbers. | Count scans per pass at the gate; warn when entries exceed approved headcount. Works offline, syncs later. | M |
| **Revocation push to gate devices** | The offline revocation list syncs only when the guard's device is online and open. | Background sync on the gate PWA plus a visible "list is X h old" warning (freshness indicator exists; make it louder past 12 h). | S |
| **Hindi and Marathi** | Many staff and parents read these first. | i18n for UI strings; PDF stays bilingual (English + chosen language). | M |
| **Accessibility pass** | Screen-reader users and keyboard-only use. | Labels on icon buttons, live regions for status changes, contrast check in dark mode, reduced motion. | M |
| **Parent copy** | Hostel and leave requests often need parents informed. | Optional parent email on the profile; parent gets a read-only verified link when the request is signed. | S |
| **Admin bottleneck view** | Impact shows averages, not where things pile up. | Heat table: role × day of week, items waiting, overdue count; click through to the items. | M |
| **Second college onboarding** | The contract already supports one issuer list per college. | Admin screen to register a college, its departments and its issuer; verification shows "Issued by College X". | M |

---

## 3. Minor improvements (polish)

UI and workflow details that each take an hour or two.

- Remove the "← Back" link on the request page on desktop (duplicates the top bar; noted as left over in `docs/DESIGN_AUDIT.md`).
- Restyle the approver review card and the gate screen to match the audited pages (also left over in the audit).
- **Ctrl + K quick search** in the top bar: jump to a request by id (`PLC-2026-0042`), a person or a page.
- Relative times ("2 h ago") with the exact time on hover; all times labelled IST.
- **Copy** buttons next to hashes, request ids and transaction ids; "Download QR as PNG" on signed requests.
- Skeleton loaders instead of blank screens while lists load.
- Every empty state ends with the one next action ("No requests yet · New request").
- Inline previews of attachments (PDF first page, image thumbnail) instead of download-only.
- Inbox count on the browser tab title and favicon badge ("(3) CampusSign").
- Group the inbox by request type when it has more than 10 items.
- Remember the last delegate chosen and pre-select them next time.
- Form field hints from the return-reason data ("Most returns: purpose too short").
- Show password-strength and PIN-confirm on sign-up; warn when the PIN is `1234`.
- Print stylesheet for the request page (timeline + details on one A4).
- Undo toast for non-signing actions (remove a document from the library, decline a connection).
- Verify page: one plain sentence under each verdict ("This file is exactly the one the HoD and Dean signed on 2 Nov").
- Profile completeness nudge for staff (title, employee id) because they print on PDFs.
- Keyboard focus lands on the PIN field when the PIN sheet opens; Enter submits.

---

## 4. Engineering decisions

Decisions about how the system is built, each tied to something found in the code. Ranked by how much they strengthen what the product claims.

### Trust

| # | Decision | Found in the code | Change | Effort |
| --- | --- | --- | --- | --- |
| E1 | **Keys live outside the database** | The issuer key and `WALLET_SEED` fall back to the `kv` table in the same SQLite file (`apps/api/src/wallets.ts`, `keys.ts`). A copy of the database or a backup can sign as every approver. | Production loads keys only from the environment / AWS SSM Parameter Store, issuer signing optionally through AWS KMS; the server refuses to start without them. The `kv` fallback stays for development. | S |
| E2 | **Approvers sign on their own device** | Every wallet derives from one server seed, so the server can sign as anyone. | Step 1: each user's key encrypted under a key derived from their PIN (Argon2), so the server cannot sign without the PIN. Step 2: WebAuthn passkeys — the phone or laptop signs the approval payload, the server only verifies. | M / L |
| E3 | **Anchor to a public chain in production** | The live server anchors to a local Hardhat node on the same machine. | Use `CHAIN_MODE=amoy` (or a cheap public L2) through a hosted RPC provider; batch seals into one transaction every few minutes (Merkle root of document hashes, proof per document); mark `sealed` only after N confirmations. | M |

### Correctness

| # | Decision | Found in the code | Change | Effort |
| --- | --- | --- | --- | --- |
| E4 | **One explicit state machine** | Request status is set by 10 separate `UPDATE requests SET status` statements across `workflow.ts` and `seal.ts`. | A `transition(id, from[], to, event)` function over a table of allowed moves; every update is `… WHERE status IN (…)` and a zero change count returns 409 (closes double-approve races). Property tests walk the table. | M |
| E5 | **Validate at the boundary with shared schemas** | Request bodies are cast with `as`; no validation library. | zod schemas in `packages/shared`, used by the API and the web forms; types inferred from them; OpenAPI generated from them for the verification API (1.8). | M |
| E6 | **Background jobs safe on more than one server** | Anchoring, outbox and SLA run on in-process `setInterval` (`server.ts`). | Jobs claimed with a lease (`UPDATE … SET locked_at … WHERE status = 'pending'`), exponential backoff, a dead-letter state after N attempts. Or a written decision to stay single-instance. | S |
| E7 | **Versioned, standard signed payloads** | `canonicalJson` is home-grown and payloads carry no version. | RFC 8785 (JCS) canonicalisation and a `v` field in every signed payload, so formats can change without breaking old signatures. | S |
| E8 | **Signatures inside the PDF** | The PDF carries a QR and a certificate page, but no PDF signature. | Add a PAdES signature so any PDF reader shows "signed, unmodified" without visiting CampusSign. | M |

### Operations

| # | Decision | Found in the code | Change | Effort |
| --- | --- | --- | --- | --- |
| E9 | **SQLite stays, with continuous backup** | WAL mode on, nightly backup script only. | Litestream streams the database to S3 (point-in-time restore); add `busy_timeout`. Move to Postgres only when a second server is needed. | S |
| E10 | **Files in S3, named by hash** | PDFs and attachments on local disk (`STORAGE_DIR`). | S3 keys = SHA-256 (dedupe for free); Object Lock (write once) on signed PDFs, so not even an admin can overwrite one. | M |
| E11 | **Sessions that can be revoked** | 12 h JWT with no revocation; role changes wait for expiry. | `token_version` on users, checked in `requireAuth`; or short access token + refresh token in an httpOnly cookie. Needed for 0.1 (verified designations). | S |
| E12 | **Observability** | Console logs only. | Structured logs with a request id, `/metrics` (anchor queue depth, anchor delay, outbox backlog, overdue steps), error tracking, alerts when a job is stuck over 10 min. | M |

### Code quality and frontend

| # | Decision | Found in the code | Change | Effort |
| --- | --- | --- | --- | --- |
| E13 | **Lint, type-check and audit in CI** | CI runs `npm test` and `npm run build` only; no ESLint. | ESLint + Prettier, `tsc --noEmit` per workspace, `npm audit`, a coverage floor; contract invariant tests (no double seal, issuer isolation between colleges). | S |
| E14 | **A real data layer in the web app** | Pages poll with `setInterval` hooks; `Inbox.tsx` (552 lines) and `SendDocument.tsx` (514 lines) are the largest. | TanStack Query for caching and invalidation after mutations; server-sent events for the inbox instead of polling; split the large pages; lazy-load the PDF routes (pdf.js is heavy). | M |

If only five: **E1, E4, E5, E3, E9.** Four are small, and together they close the gap between what the product says and what it can prove. E2 (passkeys) is the largest and the most valuable.

---

## 5. Stack additions

Few additions are needed. The current shape — one TypeScript repo, one Node process, SQLite, one contract — is right for one college and a few thousand users. Each addition below exists to carry one decision above; nothing is added for its own sake.

### Add

| Addition | Carries | Why this and not something bigger |
| --- | --- | --- |
| **zod** | E5 | One schema gives runtime checks, TypeScript types and OpenAPI. |
| **AWS SSM Parameter Store / KMS** | E1 | Already on AWS; SSM is free for standard parameters; KMS only if the issuer key should never leave the hardware. |
| **Litestream** | E9 | Continuous SQLite backup to S3 without changing the database. |
| **Amazon S3** (with Object Lock) | E10, E9 | Durable, cheap, write-once storage for signed PDFs. |
| **Hosted RPC provider** for Polygon Amoy / an L2 | E3 | A public chain needs a reliable node; running our own is not worth it. |
| **WebAuthn library** (server + browser) | E2 | Passkeys are standard in every modern phone and laptop; no app to install. |
| **pino** + an error tracker (Sentry, or self-hosted GlitchTip) | E12 | Structured logs and stack traces with request ids. |
| **TanStack Query** | E14 | Caching, refetch and invalidation the hooks do by hand today. |
| **fast-check**, ESLint, Prettier | E4, E13 | Property tests for the state machine; consistent code. |
| **A PAdES signing library** | E8 | Standard PDF signatures; evaluate the options before choosing. |
| **OIDC client** | 1.6 SSO | College Google / Microsoft login. |
| **web-push** | 1.5 | Push notifications to the existing PWA. |
| **chrono-node** | 1.1a | Natural-language dates ("5 Nov", "next Friday") for the free form filler. |
| **tesseract.js** (self-hosted language data) | 1.1d | OCR in the browser for scanned forms; no server cost, no data leaves the device. |
| **MiniSearch** | 1.1e | Handbook search in the browser; no vector database, no model. |

### Do not add (yet)

| Not adding | Reason |
| --- | --- |
| Redis / BullMQ / Kafka | A jobs table with leases (E6) handles our volume; a second datastore is another thing to back up and secure. |
| Microservices, Kubernetes | One process is easier to reason about, test and deploy. Split the background workers into a second process of the same app first, if ever needed. |
| An ORM / GraphQL | Plain SQL and REST are working; zod gives the typing. |
| IPFS or storing documents on chain | Documents contain personal data; only hashes go on chain, by design. |
| A vector database or a hosted model | Zero budget; keyword search and rules cover the need (`docs/AI_ASSIST.md`). |
| Postgres (now) | Only when a second app server is needed. The schema is already Postgres-compatible. |

### Target shape

**Now (one college):**

```
Phone / browser (PWA, passkeys, push)
        │ HTTPS
      Caddy
        │
  Node app on EC2 ── API + background jobs (leased)
   │        │        │           │            │
 SQLite   S3 files  SSM/KMS    SES        RPC → public chain
   │      (Object    (keys)    (email)     (batched anchors)
 Litestream  Lock)
   → S3                   logs / metrics / errors → tracker + alerts
```

**Later (several colleges or high traffic):** SQLite → Postgres (RDS); two app servers behind a load balancer; background jobs in their own process using the same lease table; one contract shared by the colleges' issuers, as it already supports.

---

## 6. Suggested order

1. **Week 1 — trust:** 0.1 verified designations (with E11 revocable sessions), 0.2 withdraw, 0.3 resets, 0.4 stronger revoke, plus E1 keys out of the database, E4 state machine, E5 validation and E9 Litestream. Small, and each one answers a question a careful reviewer of the product would ask.
2. **Week 2 — the visible jump:** 1.1a describe-it intake, 1.1b approver summary and 1.1c return reasons, plus expected time to signed and SLA countdowns.
3. **Week 3 — real policy:** 1.2 conditional routing and 1.4 venue checks.
4. **Later:** E3 public-chain anchoring, E2 passkeys, 1.3 Registrar-managed types, 1.5 push, 1.6 SSO, 1.7 group requests, 1.8 third-party verification, 1.9 hardening.

If only five things get done: **verified designations, withdraw, describe-it intake, approver summary, expected time to signed.**

The phases above are written as runnable prompts in `prompts-next.md`.
