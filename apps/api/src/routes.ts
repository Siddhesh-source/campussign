import { ledgerStatus } from './ledger.js';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { APPROVER_ROLES } from '@plc/shared';
import { ALLOWED, attachmentFor, saveBatchUploads, saveUpload } from './attachments.js';
import { TEMPLATES, generateTemplate, type Person } from './templates.js';
import { auditLog, batchApprove, colleagues, createDelegation, endDelegation, myDelegations, outbox, runSla, staffDashboard, stats } from './ops.js';
import type { DB } from './db.js';
import { requireAuth, requireRole } from './auth.js';
import { HttpError } from './errors.js';
import { addComment, amendRequest, canView, decide, getDetail, inbox, listAll, listComments, listMine, listTypes, reopenRequest, resubmitRequest, submitRequest, withdrawRequest } from './workflow.js';
import { resetDemo } from './demo.js';
import { issuerKey } from './keys.js';
import { rateLimit } from './ratelimit.js';
import { chainInfo, history, pdfPath, revocationInfo, revocationList, revokeRequest, sealInfo, sealRequest, verifyHash, verifyRef, type Services } from './seal.js';
import { GroqAssistant } from './assist.js';
import { auditPacket, auditTrail } from './audit-trail.js';
import { cleanForm, getType } from './workflow.js';
import { routePreview } from './policy.js';

type Handler = (req: Request, res: Response) => unknown;
const wrap = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    await fn(req, res);
  } catch (e) {
    next(e);
  }
};

export function workflowRoutes(db: DB, svc: Services) {
  const r = Router();
  const assistant = new GroqAssistant(db);
  const verifyLimit = rateLimit({ max: svc.verifyRateLimit ?? 60, windowMs: 60_000 });
  const detail = (id: string) => ({ ...getDetail(db, id), seal: sealInfo(db, svc, id), revocation: revocationInfo(db, id) });

  r.get('/request-types', (_req, res) => res.json(listTypes(db)));
  r.get('/issuer-public-key', wrap(async (_req, res) => res.json({ publicKey: (await issuerKey(db)).publicKey })));

  r.post('/assist/draft', requireAuth, requireRole('student'), wrap(async (req, res) => {
    res.json(await assistant.draft(req.user!.sub, typeof req.body?.text === 'string' ? req.body.text : ''));
  }));

  r.post('/assist/brief/:id', requireAuth, requireRole(...APPROVER_ROLES, 'admin'), wrap(async (req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    const request = getDetail(db, req.params.id);
    const context = JSON.stringify({
      type: request.typeName,
      form: request.form,
      status: request.status,
      version: request.version,
      lastComment: request.lastComment,
      amendment: request.amendment,
      timeline: request.timeline.map((s) => ({ role: s.roleLabel, decision: s.decision, comment: s.comment, version: s.version })),
    });
    res.json(await assistant.brief(req.user!.sub, req.params.id, context));
  }));

  r.post('/route-preview', requireAuth, requireRole('student'), wrap((req, res) => {
    const type = getType(db, typeof req.body?.type === 'string' ? req.body.type : '');
    if (type.code === 'custom' || type.code === 'sign_document') throw new HttpError(400, 'This request uses a selected signer route');
    const form = cleanForm(type.fields, req.body?.form);
    const preview = routePreview(db, type.code, form);
    res.json({ type: type.code, warnings: preview.warnings, route: preview.steps.map((step) => ({ step: step.stepNo, role: step.role, label: step.label ?? null })) });
  }));

  r.post('/requests', requireAuth, requireRole('student'), wrap((req, res) => {
    const id = submitRequest(db, req.user!.sub, req.body?.type, req.body?.form, req.body?.attachments, req.body?.recipientId, req.body?.chain, {
      signers: req.body?.signers,
      fields: req.body?.fields,
    });
    res.status(201).json(detail(id));
  }));

  r.get('/requests/mine', requireAuth, requireRole('student'), (req, res) => res.json(listMine(db, req.user!.sub)));

  r.get('/requests/:id', requireAuth, wrap((req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    res.json(detail(req.params.id));
  }));

  r.get('/requests/:id/pdf', requireAuth, wrap((req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    const file = pdfPath(db, req.params.id, req.query.v ? Number(req.query.v) : undefined);
    if (!file) throw new HttpError(404, 'No signed PDF yet');
    res.download(file.pdf_path, `${req.params.id}-v${file.version}.pdf`);
  }));

  r.get('/verify/hash/:hash', verifyLimit, wrap(async (req, res) => res.json(await verifyHash(db, svc, req.params.hash))));
  r.get('/verify/ref/:rid/:v', verifyLimit, wrap(async (req, res) => res.json(await verifyRef(db, svc, req.params.rid, Number(req.params.v)))));

  r.post('/requests/:id/resubmit', requireAuth, requireRole('student'), wrap((req, res) => {
    resubmitRequest(db, req.user!.sub, req.params.id, req.body?.form, req.body?.attachments);
    res.json(detail(req.params.id));
  }));

  r.post('/requests/:id/withdraw', requireAuth, requireRole('student'), wrap((req, res) => {
    withdrawRequest(db, req.user!.sub, req.params.id, req.body?.reason);
    res.json(detail(req.params.id));
  }));

  r.get('/requests/:id/history', requireAuth, wrap((req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    res.json(history(db, svc, req.params.id));
  }));

  r.get('/requests/:id/audit-trail', requireAuth, requireRole(...APPROVER_ROLES, 'admin'), wrap(async (req, res) => {
    res.json(await auditTrail(db, svc, req.user!.sub, req.user!.roles, req.params.id));
  }));

  r.get('/requests/:id/audit-packet', requireAuth, requireRole(...APPROVER_ROLES, 'admin'), wrap(async (req, res) => {
    const packet = await auditPacket(db, svc, req.user!.sub, req.user!.roles, req.params.id);
    res.type('application/json').setHeader('Content-Disposition', `attachment; filename="${req.params.id}-audit-packet.json"`).json(packet);
  }));

  r.post('/requests/:id/revoke', requireAuth, requireRole('hod', 'dean_sa'), wrap(async (req, res) => {
    await revokeRequest(db, svc, req.user!.sub, req.params.id, req.body?.reason, req.body?.pin);
    res.json(detail(req.params.id));
  }));

  // Public facts about the chain (network, block height, contract, issuer, gas, audit checkpoint).
  r.get('/chain', verifyLimit, wrap(async (_req, res) => res.json(await chainInfo(db, svc))));
  r.get('/revocations', verifyLimit, wrap(async (_req, res) => res.json(await revocationList(db))));

  r.post('/requests/:id/reopen', requireAuth, requireRole(...APPROVER_ROLES), wrap((req, res) => {
    reopenRequest(db, req.user!.sub, req.params.id, req.body?.reason, req.body?.pin);
    res.json(detail(req.params.id));
  }));
  r.get('/requests/:id/comments', requireAuth, wrap((req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    res.json(listComments(db, req.params.id));
  }));
  r.post('/requests/:id/comments', requireAuth, wrap((req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    addComment(db, req.user!.sub, req.params.id, req.body?.body);
    res.status(201).json(listComments(db, req.params.id));
  }));

  r.post('/requests/:id/amend', requireAuth, requireRole('student'), wrap((req, res) => {
    amendRequest(db, req.user!.sub, req.params.id, req.body?.changes, req.body?.reason, req.body?.attachments);
    res.json(detail(req.params.id));
  }));

  // Attachments: raw upload (Content-Type = file type, X-Filename = name), then pass the id with the request.
  r.post(
    '/attachments',
    requireAuth,
    requireRole('student'),
    express.raw({ type: Object.keys(ALLOWED), limit: `${svc.maxUploadMb ?? 5}mb` }),
    wrap((req, res) => res.status(201).json(saveUpload(db, svc.storageDir, req.user!.sub, req.headers['content-type'] ?? '', String(req.headers['x-filename'] ?? ''), req.body as Buffer))),
  );
  r.post('/attachments/batch', requireAuth, requireRole('student'), express.json({ limit: '32mb' }), wrap((req, res) => {
    res.status(207).json(saveBatchUploads(db, svc.storageDir, req.user!.sub, req.body?.files));
  }));
  r.get('/attachments/:id', requireAuth, wrap((req, res) => {
    const a = attachmentFor(db, req.user!.sub, req.user!.roles, req.params.id);
    res.type(a.mime).download(a.path, a.name);
  }));

  // Approver tools: batch approve, delegation
  r.post('/approvals/batch', requireAuth, wrap(async (req, res) => {
    const results = await batchApprove(db, req.user!.sub, req.body?.ids, req.body?.pin);
    for (const done of results.filter((x) => x.completed)) await sealRequest(db, svc, done.completed!);
    res.json(results);
  }));
  r.get('/delegations', requireAuth, requireRole(...APPROVER_ROLES), (req, res) => res.json({ mine: myDelegations(db, req.user!.sub), colleagues: colleagues(db, req.user!.sub) }));
  r.post('/delegations', requireAuth, requireRole(...APPROVER_ROLES), wrap((req, res) => res.status(201).json(createDelegation(db, req.user!.sub, req.body?.delegateId, req.body?.startsOn, req.body?.endsOn))));
  r.delete('/delegations/:id', requireAuth, requireRole(...APPROVER_ROLES), wrap((req, res) => (endDelegation(db, req.user!.sub, Number(req.params.id)), res.json({ ok: true }))));

  // Staff home: workload, my decision history, current delegation
  r.get('/dashboard', requireAuth, requireRole(...APPROVER_ROLES, 'admin'), (req, res) =>
    res.json(staffDashboard(db, req.user!.sub, Math.min(Number(req.query.limit) || 100, 500))),
  );

  // Admin: overview, impact, audit, emails, deadline check
  r.get('/admin/stats', requireAuth, requireRole('admin'), (_req, res) => res.json(stats(db)));
  r.get('/admin/ledger', requireAuth, requireRole('admin'), wrap(async (_req, res) => res.json(await ledgerStatus(db, svc.chain))));
  r.get('/admin/assist-controls', requireAuth, requireRole('admin'), (_req, res) => {
    const setting = (key: string, fallback = '0') => (db.prepare('SELECT value FROM assist_settings WHERE key = ?').pluck().get(key) as string | undefined) ?? fallback;
    res.json({ killSwitch: setting('kill_switch') === '1', draft: setting('feature_draft', '1') !== '0', brief: setting('feature_brief', '1') !== '0' });
  });
  r.put('/admin/assist-controls', requireAuth, requireRole('admin'), (req, res) => {
    const value = (key: string, fallback: boolean) => typeof req.body?.[key] === 'boolean' ? (req.body[key] ? '1' : '0') : fallback ? '1' : '0';
    const write = db.prepare('INSERT INTO assist_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    write.run('kill_switch', value('killSwitch', false)); write.run('feature_draft', value('draft', true)); write.run('feature_brief', value('brief', true));
    res.json({ ok: true });
  });
  r.get('/admin/audit', requireAuth, requireRole('admin'), (req, res) => res.json(auditLog(db, Math.min(Number(req.query.limit) || 200, 1000), req.query.request ? String(req.query.request) : undefined)));
  r.get('/admin/emails', requireAuth, requireRole('admin'), (_req, res) => res.json(outbox(db)));
  r.post('/admin/run-sla', requireAuth, requireRole('admin'), (_req, res) => res.json(runSla(db, Date.now(), svc.slaMinutes ?? null)));
  r.get('/admin/requests', requireAuth, requireRole('admin'), (_req, res) => res.json(listAll(db)));
  r.post('/admin/reset-demo', requireAuth, requireRole('admin'), wrap(async (_req, res) => res.json({ id: await resetDemo(db, svc) })));

  // VIT form templates: generate the PDF into my documents, with its sign spots already placed.
  r.get('/templates', requireAuth, (_req, res) => res.json(TEMPLATES));
  r.post('/templates/:code', requireAuth, requireRole('student'), wrap(async (req, res) => {
    const me = db
      .prepare('SELECT u.name, u.email, u.phone, u.roll_no AS rollNo, u.year, d.name AS department FROM users u JOIN departments d ON d.id = u.department_id WHERE u.id = ?')
      .get(req.user!.sub) as Person;
    const { pdf, spots, template } = await generateTemplate(req.params.code, req.body?.values, me);
    const document = saveUpload(db, svc.storageDir, req.user!.sub, 'application/pdf', `${template.format} ${template.name}.pdf`, pdf);
    res.status(201).json({ document, spots, signers: template.signers });
  }));

  // My signature (sign in place): a transparent PNG, at most 300 KB.
  r.get('/me/signature', requireAuth, (req, res) => {
    const row = db.prepare('SELECT png, kind, updated_at FROM user_signatures WHERE user_id = ?').get(req.user!.sub) as { png: Buffer; kind: string; updated_at: string } | undefined;
    res.json(row ? { dataUrl: `data:image/png;base64,${row.png.toString('base64')}`, kind: row.kind, updatedAt: row.updated_at } : { dataUrl: null });
  });
  r.put('/me/signature', requireAuth, express.json({ limit: '600kb' }), wrap((req, res) => {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.dataUrl ?? ''));
    const png = m ? Buffer.from(m[1], 'base64') : null;
    if (!png || png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) throw new HttpError(400, 'Send the signature as a PNG');
    if (png.length > 300 * 1024) throw new HttpError(413, 'Signature image too large (max 300 KB)');
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    if (!w || !h || w > 2400 || h > 1200) throw new HttpError(400, 'Signature image size looks wrong');
    const kind = ['drawn', 'typed', 'uploaded'].includes(req.body?.kind) ? req.body.kind : 'drawn';
    const t = new Date().toISOString();
    db.prepare('INSERT INTO user_signatures (user_id, png, kind, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET png = excluded.png, kind = excluded.kind, updated_at = excluded.updated_at').run(req.user!.sub, png, kind, t);
    res.json({ dataUrl: `data:image/png;base64,${png.toString('base64')}`, kind, updatedAt: t });
  }));
  r.delete('/me/signature', requireAuth, (req, res) => {
    db.prepare('DELETE FROM user_signatures WHERE user_id = ?').run(req.user!.sub);
    res.json({ dataUrl: null });
  });

  // The signature captured with an approval (shown in its boxes on the request page).
  r.get('/requests/:id/signatures/:approvalId', requireAuth, wrap((req, res) => {
    if (!canView(db, req.user!.sub, req.user!.roles, req.params.id)) throw new HttpError(403, 'Not your request');
    const png = db
      .prepare(
        `SELECT s.png FROM approvals a JOIN approval_signatures s ON s.approval_id = COALESCE(a.carried_from, a.id)
          WHERE a.request_id = ? AND a.id = ? AND a.decision IN ('approved', 'carried')`,
      )
      .pluck()
      .get(req.params.id, Number(req.params.approvalId)) as Buffer | undefined;
    if (!png) throw new HttpError(404, 'Not signed yet');
    res.type('png').setHeader('Cache-Control', 'private, max-age=3600').send(png);
  }));

  // Anyone can hold an approval (a student can be sent a document to sign), so the inbox is open to every user.
  r.get('/inbox', requireAuth, (req, res) => res.json(inbox(db, req.user!.sub)));

  // Document library: everything the student uploaded (not the per-request copies).
  r.get('/documents', requireAuth, (req, res) =>
    res.json(
      db
        .prepare(
          `SELECT a.id, a.name, a.mime, a.size, a.sha256, a.created_at AS createdAt,
                  (SELECT COUNT(DISTINCT c.request_id) FROM attachments c WHERE c.owner_id = a.owner_id AND c.sha256 = a.sha256 AND c.request_id IS NOT NULL) AS usedIn
             FROM attachments a WHERE a.owner_id = ? AND a.request_id IS NULL ORDER BY a.created_at DESC`,
        )
        .all(req.user!.sub),
    ),
  );
  r.delete('/documents/:id', requireAuth, wrap((req, res) => {
    const n = db.prepare('DELETE FROM attachments WHERE id = ? AND owner_id = ? AND request_id IS NULL').run(req.params.id, req.user!.sub).changes;
    if (!n) throw new HttpError(404, 'Not found');
    res.json({ ok: true }); // the stored file stays: requests that used it still reference it
  }));

  r.post('/approvals/:id/decide', requireAuth, wrap(async (req, res) => {
    const done = await decide(db, req.user!.sub, Number(req.params.id), req.body?.decision, req.body?.comment, req.body?.pin, req.body?.place);
    if (done) {
      const requestId = db.prepare('SELECT request_id FROM approvals WHERE id = ?').pluck().get(Number(req.params.id)) as string;
      await sealRequest(db, svc, requestId);
    }
    res.json({ ok: true });
  }));

  return r;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
}
