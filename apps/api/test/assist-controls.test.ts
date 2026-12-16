import { describe, expect, it } from 'vitest';
import { parseRetryAfter, validateDraft } from '../src/assist.js';
import { setup } from './helpers.js';

describe('Groq runtime controls and validation', () => {
  it('parses bounded retry-after values and rejects unsafe draft fields', async () => {
    expect(parseRetryAfter('3')).toBe(2000);
    expect(parseRetryAfter('not-a-date')).toBe(0);
    const { db } = await setup();
    expect(validateDraft(db, { type: 'event_permission', fields: { headcount: 'many', injected: 'secret' }, confidence: 'high' }, 'groq')).toMatchObject({ type: 'event_permission', fields: {}, missing: expect.arrayContaining(['Expected students']) });
  });

  it('keeps the admin kill switch separate from normal workflow', async () => {
    const { as } = await setup();
    expect((await as('u_admin').get('/api/admin/assist-controls')).body).toMatchObject({ killSwitch: false, draft: true, brief: true });
    expect((await as('u_admin').put?.('/api/admin/assist-controls', { killSwitch: true })).status).toBe(200);
  });
});
