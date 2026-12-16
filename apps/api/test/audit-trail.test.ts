import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '@plc/shared';
import { RIYA_EVENT, setup } from './helpers.js';

describe('staff audit trail assist', () => {
  it('keeps audit evidence staff-only and scopes faculty to their approval', async () => {
    const { as } = await setup();
    const id = (await as('u_riya').post('/api/requests', { type: 'event_permission', form: RIYA_EVENT })).body.id as string;

    const student = await as('u_riya').get(`/api/requests/${id}/audit-trail`);
    expect(student.status).toBe(403);

    const faculty = await as('u_mehta').get(`/api/requests/${id}/audit-trail`);
    expect(faculty.status).toBe(200);
    expect(faculty.body.subject).toMatchObject({ requestId: id, type: 'event_permission', currentVersion: 1 });
    expect(faculty.body.events[0]).toMatchObject({ sourceId: expect.stringMatching(/^audit:/), action: 'submitted' });
    expect(faculty.body.approvals.some((a: { role: string }) => a.role === 'faculty_coordinator')).toBe(true);
  });

  it('gives authority roles their department evidence and a tamper-evident packet', async () => {
    const { as, approvedEvent } = await setup();
    const id = await approvedEvent();

    const dean = await as('u_rao').get(`/api/requests/${id}/audit-trail`);
    expect(dean.status).toBe(200);
    expect(dean.body.blockchain.proofs[0]).toMatchObject({ version: 1, documentHash: expect.any(String), transactionHash: expect.any(String) });
    expect(dean.body.findings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'evidence_complete' })]));

    const packetResponse = await as('u_admin').get(`/api/requests/${id}/audit-packet`);
    expect(packetResponse.status).toBe(200);
    expect(packetResponse.headers['content-disposition']).toContain(`${id}-audit-packet.json`);
    const { packetHash, ...unsigned } = packetResponse.body;
    expect(packetHash).toBe(sha256Hex(canonicalJson(unsigned)));
    expect(packetResponse.body.policyVersion).toBe('campussign-policy-v1');
    expect(packetResponse.body.versions[0].formHash).toEqual(expect.any(String));
  });
});
