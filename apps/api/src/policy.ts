import type { Role } from '@plc/shared';
import type { DB } from './db.js';

export type PolicyStep = { stepNo: number; role: Role; affectedBy: string[]; assignee?: string | null; label?: string | null };
export type PolicyWarning = { code: string; message: string; field: string; threshold: string | number };

const allFields = (form: Record<string, string | number>) => [...Object.keys(form), 'attachments'];

function addRole(steps: PolicyStep[], role: Role, affectedBy: string[], stepNo: number) {
  if (steps.some((step) => step.role === role)) return false;
  steps.push({ stepNo, role, affectedBy });
  return true;
}

/** Apply inspectable, deterministic policy additions to a catalogue route. */
export function evaluatePolicy(baseSteps: PolicyStep[], form: Record<string, string | number>) {
  const steps = baseSteps.map((step) => ({ ...step, affectedBy: [...step.affectedBy] }));
  const warnings: PolicyWarning[] = [];
  const affectedBy = allFields(form);
  const headcount = typeof form.headcount === 'number' ? form.headcount : Number(form.headcount);
  if (Number.isFinite(headcount) && headcount >= 100) {
    addRole(steps, 'security', affectedBy, Math.min(...steps.map((step) => step.stepNo).filter((n) => n >= 2), 2));
    warnings.push({ code: 'high_headcount_security', field: 'headcount', threshold: 100, message: 'Headcount of 100 or more requires Security review.' });
  }
  if (Number.isFinite(headcount) && headcount >= 250) {
    addRole(steps, 'admin', affectedBy, Math.max(...steps.map((step) => step.stepNo), 0) + 1);
    warnings.push({ code: 'high_headcount_registrar', field: 'headcount', threshold: 250, message: 'Headcount of 250 or more requires Registrar / Admin review.' });
  }
  const venue = String(form.venue ?? '').toLowerCase();
  if (venue && /off[- ]campus|outside campus|external venue/.test(venue)) {
    addRole(steps, 'dean_sa', affectedBy, Math.max(...steps.map((step) => step.stepNo), 0) + 1);
    warnings.push({ code: 'off_campus_dean', field: 'venue', threshold: 'off-campus', message: 'An off-campus venue requires Dean Student Affairs review.' });
  }
  const amount = ['budget', 'amount', 'value'].map((key) => ({ key, value: form[key] })).find((x) => x.value !== undefined);
  const numericAmount = amount ? Number(amount.value) : NaN;
  if (amount && Number.isFinite(numericAmount) && numericAmount >= 100000) {
    addRole(steps, 'accounts', affectedBy, Math.max(...steps.map((step) => step.stepNo), 0) + 1);
    warnings.push({ code: 'high_value_accounts', field: amount.key, threshold: 100000, message: 'A value of 100,000 or more requires Accounts review.' });
  }
  steps.sort((a, b) => a.stepNo - b.stepNo || Number(a.role === 'admin') - Number(b.role === 'admin') || a.role.localeCompare(b.role));
  return { steps, warnings };
}

export function routePreview(db: DB, typeCode: string, form: Record<string, string | number>) {
  const rows = db.prepare('SELECT step_no, role, affected_by_json FROM route_steps WHERE request_type = ? ORDER BY step_no, rowid').all(typeCode) as {
    step_no: number; role: Role; affected_by_json: string;
  }[];
  const base = rows.map((row) => ({ stepNo: row.step_no, role: row.role, affectedBy: JSON.parse(row.affected_by_json) as string[] }));
  return evaluatePolicy(base, form);
}
