# CampusSign: updated enhancement prompt

Read `AGENTS.md`, `docs/CONTEXT.md`, `docs/PROGRESS.md`, `docs/DESIGN.md`, `docs/AI_ASSIST.md`, `docs/LEVEL_UP.md`, `docs/DECISIONS.md`, and `prompts.md` before starting.

Keep the existing CampusSign workflow working end to end:

`submit → route by role → sign → seal → verify`

Do not change the blockchain privacy model, signature verification, amendment/version rules, offline gate behavior, or the one-central-CTA UI rule. Do not add UI tests or browser checks. Build backend work in bulk, run `npm test` until green, update the relevant docs, commit, and push only after tests pass.

Never place an API key in source, documentation, test fixtures, chat output, or committed `.env` files. Use environment variables and provide `.env.example` names only.

## Phase 1: Groq assist first, then trust and security

Groq is a high-value product capability and is implemented in the first phase. Deterministic validation and human confirmation remain mandatory safety controls.

### Groq priority

- Use `https://api.groq.com/openai/v1` with `GROQ_API_KEY` and `GROQ_MODEL=openai/gpt-oss-120b` from runtime secrets only.
- Add the `Assistant` integration for form drafting, approver briefs, and editable return comments.
- Validate every response with Zod and `cleanForm`; Groq must never submit, approve, return, reject, send, sign, or anchor anything.
- Use one server-side concurrency slot, bounded prompt/output sizes, normalized-result caching, daily usage counters, and an Admin kill switch.
- Read Groq rate-limit headers, honor `retry-after` on 429, use bounded backoff, and fall back to deterministic assist/current UI on any provider failure.
- Never send PINs, secrets, raw attachments, private comments, or unnecessary personal data. Do not log prompt or form text.

### Groq acceptance

- Assist output enters a signed hash only after a person accepts or edits it.
- Rate limits, malformed output, timeouts, and provider failures never block normal submission or review.
- Tests cover schema validation, 429 handling, fallback, prompt-size limits, and byte-identical signatures when assist is unused.

Close the gaps that affect whether an approval can be trusted in production.

### Identity and workflow

- Staff sign-ups for HoD, Dean, Registrar/Admin, Security, and other staff roles start as `pending_verification`.
- Add an Admin “Staff to verify” queue with approve/decline, audit event `designation_verified`, and routing that skips unverified holders.
- Add optional `STAFF_EMAIL_DOMAIN` enforcement.
- Add student request withdrawal for `in_review` and `returned` requests. Cancel open approvals and record the reason.
- Add password reset and signing-PIN reset through one-time email links using the existing outbox.
- Protect revoke and reopen with password re-entry plus PIN, or an emailed confirmation step.
- Add revocable sessions using `token_version` or short-lived access plus refresh tokens so role changes take effect immediately.

### Engineering safeguards

- Move issuer keys and wallet seeds out of SQLite for production. Use environment variables first, then AWS SSM/KMS where configured. Refuse production startup when required secrets are absent.
- Introduce one explicit request transition function. Reject invalid transitions and double approvals with `409`.
- Add shared Zod schemas at API boundaries and use the inferred types in the web app.
- Add leased background jobs with retry, exponential backoff, and dead-letter state for anchoring, email, and SLA checks.
- Add Litestream or an equivalent continuous SQLite backup to S3, plus a tested restore command.
- Add structured logs, request IDs, health/metrics for anchor queue and email backlog, and alerts for jobs stuck over ten minutes.
- Add versioned canonical signed payloads while keeping all old signatures verifiable.

### Acceptance

- An unverified staff account receives no routed approvals.
- Withdrawn requests cannot be approved, signed, or sealed.
- Revoke/reopen cannot be completed with only a leaked PIN.
- A duplicated or stale approval request cannot move the state machine twice.
- A backup can be restored into a clean instance and verification still works.
- `npm test`, workspace type-check, and production build pass.

## Phase 2: Policy-aware workflow, Audit Trail Assist, and everyday usability

Keep the existing human-confirmation design and build policy-aware workflow improvements around the Groq assist layer.

### Document-level Audit Trail Assist

Build this as a faculty/staff-side feature attached to each document or request. It is not a student-facing compliance dashboard.

- Faculty approvers see the history relevant to their approval step.
- HoD and Dean see the full approval, return, amendment, and revocation history for their authority scope.
- Registrar, IQAC, and Admin see the complete document audit trail and evidence status.
- Students continue to see only their normal request history, comments, versions, signatures, and verification result.
- Summarise who submitted, reviewed, returned, approved, amended, reopened, or revoked the document.
- Explain why a document was returned or reopened.
- Show which version each person approved and which approvals were carried forward.
- Compare document versions and confirm that the PDF hash, approval history, and blockchain record agree.
- Detect missing approval steps, missing return reasons, incomplete evidence, and inconsistent metadata.
- Map verified records to relevant ISO, NAAC, and university-control categories without claiming legal compliance or certification.
- Generate an evidence summary using only CampusSign records, signed events, PDF hashes, and blockchain proofs.
- Export a tamper-evident audit packet containing the timeline, document versions, approval signatures, hashes, transaction proofs, policy version, and generation timestamp.

Suggested request-page layout:

```text
Request
├── Approval timeline
├── Document versions
├── Discussion
└── Audit Trail Assist
```

Audit Trail Assist may use Groq to summarise or explain verified evidence, but Groq must never create, edit, delete, or mark audit evidence as compliant. Every generated statement must show its source record IDs and timestamp.

### Groq integration

- Use the OpenAI-compatible endpoint `https://api.groq.com/openai/v1`.
- Use `GROQ_API_KEY` and `GROQ_MODEL=openai/gpt-oss-120b` from the runtime environment only.
- Add per-feature controls so individual assist features can be paused without changing the normal screens.
- Treat Groq output as a suggestion only. It must never submit, approve, return, reject, send, sign, or anchor anything.
- Validate model output with Zod, then run it through `cleanForm` and existing deterministic rules.
- On invalid output, timeout, 429, quota exhaustion, or provider failure, fall back silently to the current UI.
- Never send PINs, secrets, raw attachments, private comments, or unnecessary personal data to Groq.
- Log only feature, user, request ID, latency, outcome, and failure class in `assist_log`; never log prompt text or form text.

### Rate-limit design

- Use one server-side concurrency slot for Groq requests.
- Cap prompts and outputs, targeting about 500–800 input tokens and 200–300 output tokens per request.
- Read Groq rate-limit headers and honor `retry-after` on `429`.
- Use bounded exponential backoff for 429 and transient 5xx responses.
- Cache identical normalized assist requests by feature and input hash.
- Add daily usage counters and an Admin kill switch.

### User features

- “Describe it, we fill the form”: infer request type and fields from one sentence, highlight missing fields, and require student confirmation.
- Approver brief: produce a concise template-based summary, changed fields, and deterministic warnings. Groq may improve wording but cannot determine eligibility.
- Return assistance: reason chips remain authoritative; Groq may draft an editable comment from selected reasons.
- Keep OCR for scanned PDFs, handbook search, dates, routing, warnings, and return-reason analytics deterministic and local.
- Add conditional routing and live route preview:
  - high headcount can add Security and Registrar;
  - off-campus events can add Dean approval;
  - high-value requests can add Accounts.
- Add venue capacity, venue clash, exam-window, and holiday checks.

### Acceptance

- The deterministic fallback produces the current behavior exactly when a feature is paused or unavailable.
- Assist output cannot enter a signed hash until a person accepts or edits it.
- A malformed, unsafe, or rate-limited Groq response never blocks normal submission or review.
- Tests cover fallback, 429 handling, prompt-size limits, schema validation, and byte-identical signatures when assist is unused.
- The existing workflow and all existing API/contract tests remain green.
- Students cannot access staff-only audit evidence or compliance controls.
- Audit summaries are reproducible from source records and never alter the underlying audit trail.
- Exported evidence packets verify against the document hash and blockchain proof.

## Phase 3: Vendor readiness, scale, and user experience

Add integrations only behind configuration switches and only after Phases 1–2 are stable.

### Vendor-backed capabilities

- College SSO through Google Workspace or Microsoft OIDC, with email/password fallback.
- AWS SES production setup and verified-domain handling.
- Hosted Polygon Amoy/public-L2 RPC with balance alerts and confirmation policy.
- S3 Object Lock for sealed PDFs and attachments.
- Web Push notifications and one-tap mobile review.
- Passkeys/WebAuthn for device-bound approval signatures.

### Product improvements

- Drafts and autosave.
- Repeat-last-request templates.
- Expected signing time, per-step ETA, SLA countdown, and “Seen by” indicators.
- Louder offline gate freshness warnings and background revocation-list sync.
- Hindi and Marathi UI support, accessibility pass, keyboard navigation, reduced motion, and screen-reader status announcements.
- Admin bottleneck heatmap and second-college onboarding.
- Group requests, shareable verification links, verification API keys, and printable verification receipts.

### Deliberately defer

- No-code form builder, DigiLocker, Aadhaar eSign, OTP/SMS, WhatsApp, vector database, Redis/Kafka, microservices, Kubernetes, and Postgres until scale or an approved vendor requirement justifies them.

### Final acceptance

- All existing core, amendment, revocation, offline gate, operations, sign-in-place, and blockchain-v2 tests remain green.
- Production secrets are externalized and rotatable.
- Vendor integrations can be disabled without breaking the core workflow.
- Product copy describes CampusSign only and never references competition or evaluation.
