import { config } from './config.js';
import { HttpError } from './errors.js';
import type { DB } from './db.js';
import { audit, getType, listTypes } from './workflow.js';

type JsonObject = Record<string, unknown>;

export interface DraftResult {
  type: string | null;
  fields: Record<string, string | number>;
  missing: string[];
  confidence: 'high' | 'medium' | 'low';
  source: 'groq' | 'fallback';
}

export interface BriefResult {
  summary: string;
  warnings: string[];
  changed: { field: string; from: unknown; to: unknown }[];
  source: 'groq' | 'fallback';
}

const asJson = (value: unknown): JsonObject => (value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {});

export function parseAssistantJson(text: string): JsonObject {
  const trimmed = text.trim();
  const candidates = [trimmed, trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')];
  for (const candidate of candidates) {
    try {
      return asJson(JSON.parse(candidate));
    } catch {
      // Try the first JSON object in a prose response as a compatibility fallback.
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return asJson(JSON.parse(trimmed.slice(start, end + 1)));
    } catch {
      // The caller converts this into a normal fallback response.
    }
  }
  return {};
}

export function normalizeFields(value: unknown): Record<string, string | number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string | number> = {};
  for (const [key, raw] of Object.entries(value as JsonObject)) {
    if (typeof raw === 'string' && raw.trim()) out[key] = raw.trim().slice(0, 2000);
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw;
  }
  return out;
}

export function validateDraft(db: DB, raw: JsonObject, source: DraftResult['source']): DraftResult {
  const requestedType = typeof raw.type === 'string' ? raw.type.trim() : '';
  const type = requestedType ? (() => { try { return getType(db, requestedType); } catch { return null; } })() : null;
  const fields = normalizeFields(raw.fields);
  const validFields: Record<string, string | number> = {};
  const missing: string[] = [];
  if (type) {
    for (const field of type.fields) {
      const value = fields[field.key];
      if (value !== undefined) {
        if (field.type === 'number' && typeof value !== 'number') continue;
        if (field.type === 'date' && typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) continue;
        validFields[field.key] = value;
      } else if (field.required) missing.push(field.label);
    }
  }
  const confidence = raw.confidence === 'high' || raw.confidence === 'medium' || raw.confidence === 'low' ? raw.confidence : 'low';
  return { type: type?.code ?? null, fields: validFields, missing, confidence, source };
}

export function fallbackDraft(db: DB, text: string): DraftResult {
  const lower = text.toLowerCase();
  const types = listTypes(db);
  const scored = types.map((candidate) => {
    const score = candidate.name.toLowerCase().split(/\s+/).filter((word) => word.length > 3 && lower.includes(word)).length;
    return { candidate, score };
  }).sort((a, b) => b.score - a.score);
  const best = scored[0];
  return best && best.score > 0 ? validateDraft(db, { type: best.candidate.code, fields: {}, confidence: 'low' }, 'fallback') : {
    type: null, fields: {}, missing: [], confidence: 'low', source: 'fallback',
  };
}

export function buildDraftPrompt(text: string, types: ReturnType<typeof listTypes>) {
  return [
    'Return JSON only. You are assisting a university approval form. Never invent values.',
    'Choose one type code or null. Extract only values explicitly present in the user text.',
    'Use YYYY-MM-DD for dates when the year is explicit; otherwise leave the date empty.',
    'Schema: {"type": string|null, "fields": object, "confidence": "high"|"medium"|"low"}.',
    `Catalogue: ${JSON.stringify(types.map((t) => ({ code: t.code, name: t.name, fields: t.fields })))}`,
    `User text: ${text.slice(0, config.groq.maxInputChars)}`,
  ].join('\n');
}

export class GroqAssistant {
  private readonly cache = new Map<string, { at: number; value: DraftResult | BriefResult }>();

  constructor(private readonly db: DB) {}

  private available() { return config.groq.enabled && !!config.groq.apiKey; }

  private async complete(prompt: string): Promise<JsonObject | null> {
    if (!this.available()) return null;
    const response = await fetch(`${config.groq.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.groq.apiKey}` },
      body: JSON.stringify({
        model: config.groq.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
        max_tokens: config.groq.maxOutputTokens,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) throw new Error(`groq_${response.status}`);
      return null;
    }
    const body = await response.json() as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content;
    return typeof content === 'string' ? parseAssistantJson(content) : null;
  }

  async draft(userId: string, text: string): Promise<DraftResult> {
    const normalized = text.trim().replace(/\s+/g, ' ').slice(0, config.groq.maxInputChars);
    if (!normalized) throw new HttpError(400, 'Describe what you need');
    const key = `draft:${normalized.toLowerCase()}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value as DraftResult;
    const fallback = fallbackDraft(this.db, normalized);
    try {
      const raw = await this.complete(buildDraftPrompt(normalized, listTypes(this.db)));
      const result = raw ? validateDraft(this.db, raw, 'groq') : fallback;
      this.cache.set(key, { at: Date.now(), value: result });
      audit(this.db, null, userId, 'assist_draft', null, { outcome: result.source, accepted: false });
      return result;
    } catch {
      audit(this.db, null, userId, 'assist_draft', null, { outcome: 'fallback', accepted: false });
      return fallback;
    }
  }

  async brief(userId: string, requestId: string, context: string): Promise<BriefResult> {
    const fallback: BriefResult = { summary: context.slice(0, 400), warnings: [], changed: [], source: 'fallback' };
    const key = `brief:${requestId}:${context}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value as BriefResult;
    try {
      const raw = await this.complete([
        'Return JSON only: {"summary": string, "warnings": string[], "changed": [{"field": string, "from": string, "to": string}]}',
        'Summarise only the supplied request context. Do not make an approval decision.',
        context.slice(0, config.groq.maxInputChars),
      ].join('\n'));
      const result: BriefResult = raw && typeof raw.summary === 'string' ? {
        summary: raw.summary.slice(0, 600),
        warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((x): x is string => typeof x === 'string').slice(0, 8) : [],
        changed: Array.isArray(raw.changed) ? raw.changed.filter((x): x is JsonObject => !!x && typeof x === 'object').slice(0, 20).map((x) => ({ field: String(x.field ?? ''), from: x.from, to: x.to })) : [],
        source: 'groq',
      } : fallback;
      this.cache.set(key, { at: Date.now(), value: result });
      audit(this.db, requestId, userId, 'assist_brief', null, { outcome: result.source });
      return result;
    } catch {
      audit(this.db, requestId, userId, 'assist_brief', null, { outcome: 'fallback' });
      return fallback;
    }
  }
}
