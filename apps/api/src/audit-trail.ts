import { ROLE_LABEL, type Role } from '@plc/shared';
import { canonicalJson, sha256Hex } from '@plc/shared';
import type { DB } from './db.js';
import { HttpError } from './errors.js';
import { history, type Services } from './seal.js';
import { ledgerStatus } from './ledger.js';

const POLICY_VERSION = process.env.POLICY_VERSION || 'campussign-policy-v1';
const AUTHORITY_ROLES: Role[] = ['hod', 'dean_sa', 'admin'];

type AuditRow = {
  id: number;
  at: string;
  request_id: string;
  actor_id: string | null;
  actor: string | null;
  action: string;
  version: number | null;
  details_json: string;
  prev_hash: string | null;
  hash: string | null;
};

function requestRow(db: DB, requestId: string) {
  const row = db
    .prepare(
      `SELECT r.id, r.student_id, r.department_id, r.type, r.status, r.current_version, r.round,
              r.created_at, r.updated_at, u.name AS student_name, d.name AS department_name, t.name AS type_name
         FROM requests r
         JOIN users u ON u.id = r.student_id
         JOIN departments d ON d.id = r.department_id
         JOIN request_types t ON t.code = r.type
        WHERE r.id = ?`,
    )
    .get(requestId) as {
    id: string; student_id: string; department_id: string; type: string; status: string; current_version: number; round: number;
    created_at: string; updated_at: string; student_name: string; department_name: string; type_name: string;
  } | undefined;
  if (!row) throw new HttpError(404, 'Request not found');
  return row;
}

function canAccess(db: DB, userId: string, roles: Role[], requestId: string) {
  const row = requestRow(db, requestId);
  if (roles.includes('student')) return false;
  if (roles.includes('admin')) return true;
  if (roles.some((role) => AUTHORITY_ROLES.includes(role))) {
    return !!db.prepare('SELECT 1 FROM users WHERE id = ? AND department_id = ?').get(userId, row.department_id);
  }
  return !!db
    .prepare('SELECT 1 FROM approvals WHERE request_id = ? AND (assignee_id = ? OR on_behalf_of = ?) LIMIT 1')
    .get(requestId, userId, userId);
}

function sourceEvents(db: DB, requestId: string) {
  const rows = db
    .prepare(
      `SELECT l.id, l.at, l.request_id, l.actor_id, u.name AS actor, l.action, l.version,
              l.details_json, l.prev_hash, l.hash
         FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id
        WHERE l.request_id = ? ORDER BY l.id`,
    )
    .all(requestId) as AuditRow[];
  return rows.map((row) => ({
    id: row.id,
    sourceId: `audit:${row.id}`,
    at: row.at,
    actorId: row.actor_id,
    actor: row.actor,
    action: row.action,
    version: row.version,
    details: JSON.parse(row.details_json) as Record<string, unknown>,
    prevHash: row.prev_hash,
    hash: row.hash,
  }));
}

function approvals(db: DB, requestId: string) {
  return db
    .prepare(
      `SELECT a.id, a.step_no, a.role, a.assignee_id, assignee.name AS assignee_name,
              a.on_behalf_of, behalf.name AS behalf_name, a.decision, a.comment,
              a.version, a.round, a.opened_at, a.signed_at, a.carried_from
         FROM approvals a
         JOIN users assignee ON assignee.id = a.assignee_id
         LEFT JOIN users behalf ON behalf.id = a.on_behalf_of
        WHERE a.request_id = ? ORDER BY a.version, a.round, a.step_no, a.id`,
    )
    .all(requestId) as {
    id: number; step_no: number; role: Role; assignee_id: string; assignee_name: string; on_behalf_of: string | null;
    behalf_name: string | null; decision: string; comment: string | null; version: number; round: number;
    opened_at: string | null; signed_at: string | null; carried_from: number | null;
  }[];
}

function versions(db: DB, requestId: string) {
  return db
    .prepare(
      `SELECT v.version, v.reason, v.created_at, v.form_hash,
              s.doc_hash, s.anchor_status, s.chain_status, s.tx_hash, s.anchored_at
         FROM request_versions v LEFT JOIN seals s ON s.request_id = v.request_id AND s.version = v.version
        WHERE v.request_id = ? ORDER BY v.version`,
    )
    .all(requestId) as {
    version: number; reason: string | null; created_at: string; form_hash: string; doc_hash: string | null;
    anchor_status: string | null; chain_status: string | null; tx_hash: string | null; anchored_at: string | null;
  }[];
}

function findings(row: ReturnType<typeof requestRow>, approvalsRows: ReturnType<typeof approvals>, events: ReturnType<typeof sourceEvents>, versionsRows: ReturnType<typeof versions>, ledgerOk: boolean) {
  const findings: { code: string; severity: 'info' | 'warning'; message: string; sourceIds: string[] }[] = [];
  const current = approvalsRows.filter((a) => a.version === row.current_version && a.round === row.round);
  const open = current.filter((a) => a.decision === 'pending' || a.decision === 'waiting');
  if (open.length) {
    findings.push({
      code: 'approval_incomplete',
      severity: 'warning',
      message: `${open.length} approval step${open.length === 1 ? '' : 's'} still open.`,
      sourceIds: open.map((a) => `approval:${a.id}`),
    });
  }
  const returned = events.filter((e) => e.action === 'returned');
  for (const event of returned) {
    const comment = typeof event.details.comment === 'string' ? event.details.comment.trim() : '';
    if (!comment) findings.push({ code: 'return_reason_missing', severity: 'warning', message: 'A return event has no recorded reason.', sourceIds: [event.sourceId] });
  }
  const unsealed = versionsRows.filter((v) => row.status === 'sealed' || row.status === 'revoked' ? !v.doc_hash || !v.tx_hash : false);
  if (unsealed.length) findings.push({ code: 'seal_evidence_incomplete', severity: 'warning', message: 'A sealed version is missing document or transaction evidence.', sourceIds: unsealed.map((v) => `version:${row.id}:v${v.version}`) });
  if (!ledgerOk) findings.push({ code: 'ledger_integrity_failed', severity: 'warning', message: 'The hash-chained audit ledger is not intact.', sourceIds: events.map((e) => e.sourceId) });
  if (!findings.length) findings.push({ code: 'evidence_complete', severity: 'info', message: 'The available CampusSign evidence is internally complete for this request.', sourceIds: events.map((e) => e.sourceId) });
  return findings;
}

export async function auditTrail(db: DB, svc: Services, userId: string, roles: Role[], requestId: string) {
  if (!canAccess(db, userId, roles, requestId)) throw new HttpError(403, 'Staff audit evidence is not available for this request');
  const row = requestRow(db, requestId);
  const eventRows = sourceEvents(db, requestId);
  const approvalRows = approvals(db, requestId);
  const versionRows = versions(db, requestId);
  const ledger = await ledgerStatus(db, svc.chain);
  const result = {
    policyVersion: POLICY_VERSION,
    subject: {
      requestId: row.id,
      type: row.type,
      typeName: row.type_name,
      status: row.status,
      currentVersion: row.current_version,
      student: { id: row.student_id, name: row.student_name },
      department: { id: row.department_id, name: row.department_name },
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    events: eventRows,
    approvals: approvalRows.map((a) => ({
      sourceId: `approval:${a.id}`,
      id: a.id,
      step: a.step_no,
      role: a.role,
      roleLabel: ROLE_LABEL[a.role],
      assignee: { id: a.assignee_id, name: a.assignee_name },
      onBehalfOf: a.on_behalf_of ? { id: a.on_behalf_of, name: a.behalf_name } : null,
      decision: a.decision,
      comment: a.comment,
      version: a.version,
      round: a.round,
      openedAt: a.opened_at,
      signedAt: a.signed_at,
      carriedFrom: a.carried_from,
    })),
    versions: versionRows.map((v) => ({
      sourceId: `version:${row.id}:v${v.version}`,
      version: v.version,
      reason: v.reason,
      createdAt: v.created_at,
      formHash: v.form_hash,
      seal: v.doc_hash ? { documentHash: v.doc_hash, anchorStatus: v.anchor_status, chainStatus: v.chain_status, transactionHash: v.tx_hash, anchoredAt: v.anchored_at } : null,
    })),
    blockchain: { ledger, proofs: versionRows.filter((v) => v.tx_hash).map((v) => ({ sourceId: `version:${row.id}:v${v.version}`, version: v.version, documentHash: v.doc_hash, transactionHash: v.tx_hash, chainStatus: v.chain_status })) },
    findings: findings(row, approvalRows, eventRows, versionRows, ledger.ok),
  };
  return result;
}

export async function auditPacket(db: DB, svc: Services, userId: string, roles: Role[], requestId: string) {
  const trail = await auditTrail(db, svc, userId, roles, requestId);
  const packet = { packetVersion: 1, generatedAt: new Date().toISOString(), ...trail };
  const packetHash = sha256Hex(canonicalJson(packet));
  return { ...packet, packetHash };
}
