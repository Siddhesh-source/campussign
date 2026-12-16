import { describe, expect, it } from 'vitest';
import { RIYA_EVENT, setup } from './helpers.js';

describe('policy-aware route preview', () => {
  it('returns deterministic warnings and the same route that submission stores', async () => {
    const { as, db } = await setup();
    const form = { ...RIYA_EVENT, venue: 'Off-campus partner site', headcount: 300 };
    const preview = await as('u_riya').post('/api/route-preview', { type: 'event_permission', form });
    expect(preview.status).toBe(200);
    expect(preview.body.warnings.map((warning: { code: string }) => warning.code)).toContain('high_headcount_registrar');
    expect(preview.body.warnings.map((warning: { code: string }) => warning.code)).toContain('off_campus_dean');
    expect(preview.body.route.map((step: { role: string }) => step.role)).toContain('admin');
    const id = (await as('u_riya').post('/api/requests', { type: 'event_permission', form })).body.id as string;
    const stored = db.prepare('SELECT step_no AS step, role FROM approvals WHERE request_id = ? ORDER BY step_no, id').all(id) as { step: number; role: string }[];
    expect(stored.map((step) => step.role)).toEqual(preview.body.route.map((step: { role: string }) => step.role));
  });

  it('keeps route preview student-only and rejects selected-signer routes', async () => {
    const { as } = await setup();
    expect((await as('u_mehta').post('/api/route-preview', { type: 'event_permission', form: RIYA_EVENT })).status).toBe(403);
    expect((await as('u_riya').post('/api/route-preview', { type: 'custom', form: { title: 'x', purpose: 'y' } })).status).toBe(400);
  });
});
