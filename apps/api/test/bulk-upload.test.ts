import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

const pdf = Buffer.from('%PDF-1.7\nCampusSign\n', 'utf8').toString('base64');
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');

describe('bulk document upload', () => {
  it('returns independent results and de-duplicates a repeated document hash', async () => {
    const { as } = await setup();
    const result = await as('u_riya').post('/api/attachments/batch', { files: [
      { name: 'one.pdf', mime: 'application/pdf', data: pdf },
      { name: 'copy.pdf', mime: 'application/pdf', data: pdf },
      { name: 'photo.png', mime: 'image/png', data: png },
      { name: 'bad.txt', mime: 'text/plain', data: Buffer.from('not allowed').toString('base64') },
    ] });
    expect(result.status).toBe(207);
    expect(result.body.filter((x: { ok: boolean }) => x.ok)).toHaveLength(3);
    expect(result.body[1]).toMatchObject({ ok: true, duplicate: true });
    expect(result.body[3]).toMatchObject({ ok: false, error: 'Only PDF, PNG or JPG files' });
  });

  it('is student-owned, bounded, and not available to approvers', async () => {
    const { as } = await setup();
    expect((await as('u_mehta').post('/api/attachments/batch', { files: [{ name: 'one.pdf', mime: 'application/pdf', data: pdf }] })).status).toBe(403);
    expect((await as('u_riya').post('/api/attachments/batch', { files: Array.from({ length: 11 }, () => ({ name: 'one.pdf', mime: 'application/pdf', data: pdf })) })).status).toBe(400);
  });
});
