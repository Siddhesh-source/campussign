import { z } from 'zod';
import { config } from './config.js';
import { HttpError } from './errors.js';
import type { DB } from './db.js';
import { audit, getType, listTypes } from './workflow.js';

type JsonObject = Record<string, unknown>;
type Feature = 'draft' | 'brief';
const draftSchema = z.object({ type: z.string().nullable(), fields: z.record(z.union([z.string(), z.number()])).default({}), confidence: z.enum(['high', 'medium', 'low']).default('low') }).strict();
const briefSchema = z.object({ summary: z.string().max(600), warnings: z.array(z.string()).max(8).default([]), changed: z.array(z.object({ field: z.string(), from: z.unknown(), to: z.unknown() })).max(20).default([]) }).strict();

export interface DraftResult { type: string | null; fields: Record<string, string | number>; missing: string[]; confidence: 'high' | 'medium' | 'low'; source: 'groq' | 'fallback'; }
export interface BriefResult { summary: string; warnings: string[]; changed: { field: string; from: unknown; to: unknown }[]; source: 'groq' | 'fallback'; }
const asJson = (v: unknown): JsonObject => v && typeof v === 'object' && !Array.isArray(v) ? v as JsonObject : {};

export function parseAssistantJson(text: string): JsonObject {
  const trimmed = text.trim();
  const candidates = [trimmed, trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')];
  for (const candidate of candidates) { try { return asJson(JSON.parse(candidate)); } catch { /* bounded fallback below */ } }
  const start = trimmed.indexOf('{'); const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) { try { return asJson(JSON.parse(trimmed.slice(start, end + 1))); } catch { /* normal fallback */ } }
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
  const parsed = draftSchema.safeParse(raw);
  const value = parsed.success ? parsed.data : { type: null, fields: {}, confidence: 'low' as const };
  const requestedType = typeof value.type === 'string' ? value.type.trim() : '';
  const type = requestedType ? (() => { try { return getType(db, requestedType); } catch { return null; } })() : null;
  const fields = normalizeFields(value.fields); const validFields: Record<string, string | number> = {}; const missing: string[] = [];
  if (type) for (const field of type.fields) {
    const candidate = fields[field.key];
    if (candidate !== undefined && !(field.type === 'number' && typeof candidate !== 'number') && !(field.type === 'date' && (typeof candidate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)))) validFields[field.key] = candidate;
    else if (field.required) missing.push(field.label);
  }
  return { type: type?.code ?? null, fields: validFields, missing, confidence: value.confidence, source };
}

export function fallbackDraft(db: DB, text: string): DraftResult {
  const lower = text.toLowerCase();
  const scored = listTypes(db).map((candidate) => ({ candidate, score: candidate.name.toLowerCase().split(/\s+/).filter((word) => word.length > 3 && lower.includes(word)).length })).sort((a, b) => b.score - a.score);
  const best = scored[0];
  return best && best.score > 0 ? validateDraft(db, { type: best.candidate.code, fields: {}, confidence: 'low' }, 'fallback') : { type: null, fields: {}, missing: [], confidence: 'low', source: 'fallback' };
}

export function buildDraftPrompt(text: string, types: ReturnType<typeof listTypes>) {
  return ['Return JSON only. Never invent values. Choose a type code or null and extract only explicit values.', 'Schema: {"type": string|null, "fields": object, "confidence": "high"|"medium"|"low"}.', `Catalogue: ${JSON.stringify(types.map((t) => ({ code: t.code, name: t.name, fields: t.fields })))}`, `User text: ${text.slice(0, config.groq.maxInputChars)}`].join('\n');
}

export function parseRetryAfter(value: string | null): number {
  if (!value) return 0; const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds * 1000, 0), 2000);
  const date = Date.parse(value); return Number.isFinite(date) ? Math.min(Math.max(date - Date.now(), 0), 2000) : 0;
}

export class GroqAssistant {
  private readonly cache = new Map<string, { at: number; value: DraftResult | BriefResult }>();
  private slot: Promise<void> = Promise.resolve();
  constructor(private readonly db: DB) {}
  private setting(key: string) { return this.db.prepare('SELECT value FROM assist_settings WHERE key = ?').pluck().get(key) as string | undefined; }
  private enabled(feature: Feature) { return config.groq.enabled && !!config.groq.apiKey && this.setting('kill_switch') !== '1' && this.setting(`feature_${feature}`) !== '0'; }
  private day() { return new Date().toISOString().slice(0, 10); }
  private log(feature: Feature, userId: string, requestId: string | null, started: number, outcome: string, failureClass: string | null) {
    this.db.prepare('INSERT INTO assist_log (feature, user_id, request_id, latency_ms, outcome, failure_class, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(feature, userId, requestId, Date.now() - started, outcome, failureClass, new Date().toISOString());
  }
  private usage(feature: Feature, inputChars: number, provider: boolean) {
    const day = this.day();
    this.db.prepare('INSERT INTO assist_usage (day, feature, requests, provider_requests, input_chars) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day, feature) DO UPDATE SET requests = requests + excluded.requests, provider_requests = provider_requests + excluded.provider_requests, input_chars = input_chars + excluded.input_chars').run(day, feature, provider ? 0 : 1, provider ? 1 : 0, inputChars);
    return (this.db.prepare('SELECT requests FROM assist_usage WHERE day = ? AND feature = ?').pluck().get(day, feature) as number) <= config.groq.dailyRequestLimit;
  }
  private async withSlot<T>(fn: () => Promise<T>): Promise<T> { const previous = this.slot; let release!: () => void; this.slot = new Promise<void>((resolve) => { release = resolve; }); await previous; try { return await fn(); } finally { release(); } }
  private async complete(feature: Feature, userId: string, requestId: string | null, prompt: string): Promise<JsonObject | null> {
    const started = Date.now();
    if (!this.enabled(feature) || prompt.length > config.groq.maxInputChars || !this.usage(feature, prompt.length, false)) { this.log(feature, userId, requestId, started, 'fallback', 'disabled_or_limited'); return null; }
    return this.withSlot(async () => {
      for (let attempt = 0; attempt <= config.groq.maxRetries; attempt++) try {
        const response = await fetch(`${config.groq.baseUrl}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.groq.apiKey}` }, body: JSON.stringify({ model: config.groq.model, messages: [{ role: 'user', content: prompt }], temperature: 0.1, max_tokens: config.groq.maxOutputTokens }), signal: AbortSignal.timeout(12_000) });
        if (response.status === 429 || response.status >= 500) { if (attempt < config.groq.maxRetries) { await new Promise((resolve) => setTimeout(resolve, Math.max(parseRetryAfter(response.headers.get('retry-after')), Math.min(250 * 2 ** attempt, 1000)))); continue; } this.log(feature, userId, requestId, started, 'fallback', `groq_${response.status}`); return null; }
        if (!response.ok) { this.log(feature, userId, requestId, started, 'fallback', `groq_${response.status}`); return null; }
        const body = await response.json() as { choices?: { message?: { content?: string } }[] }; const content = body.choices?.[0]?.message?.content;
        if (typeof content !== 'string') { this.log(feature, userId, requestId, started, 'fallback', 'malformed_response'); return null; }
        this.usage(feature, prompt.length, true); this.log(feature, userId, requestId, started, 'provider_response', null); return parseAssistantJson(content);
      } catch { if (attempt === config.groq.maxRetries) { this.log(feature, userId, requestId, started, 'fallback', 'provider_error'); return null; } }
      return null;
    });
  }
  async draft(userId: string, text: string): Promise<DraftResult> {
    const normalized = text.trim().replace(/\s+/g, ' ').slice(0, config.groq.maxInputChars); if (!normalized) throw new HttpError(400, 'Describe what you need');
    const key = `draft:${normalized.toLowerCase()}`; const cached = this.cache.get(key); if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value as DraftResult;
    const fallback = fallbackDraft(this.db, normalized); const raw = await this.complete('draft', userId, null, buildDraftPrompt(normalized, listTypes(this.db))); const result = raw ? validateDraft(this.db, raw, 'groq') : fallback;
    this.cache.set(key, { at: Date.now(), value: result }); audit(this.db, null, userId, 'assist_draft', null, { outcome: result.source, accepted: false }); return result;
  }
  async brief(userId: string, requestId: string, context: string): Promise<BriefResult> {
    const fallback: BriefResult = { summary: context.slice(0, 400), warnings: [], changed: [], source: 'fallback' }; const key = `brief:${requestId}:${context}`; const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value as BriefResult;
    const raw = await this.complete('brief', userId, requestId, ['Return JSON only: {"summary": string, "warnings": string[], "changed": [{"field": string, "from": unknown, "to": unknown}]}', 'Summarise only the supplied request context. Do not make an approval decision.', context.slice(0, config.groq.maxInputChars)].join('\n'));
    const parsed = raw ? briefSchema.safeParse(raw) : null; const result: BriefResult = parsed?.success ? { summary: parsed.data.summary, warnings: parsed.data.warnings, changed: parsed.data.changed.map((item) => ({ field: item.field, from: item.from ?? null, to: item.to ?? null })), source: 'groq' } : fallback;
    this.cache.set(key, { at: Date.now(), value: result }); audit(this.db, requestId, userId, 'assist_brief', null, { outcome: result.source }); return result;
  }
}
