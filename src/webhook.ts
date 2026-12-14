import { createHmac, timingSafeEqual } from "node:crypto";
import { inboundEventSchema, type InboundEvent } from "./kapso/schemas.js";

const SIGNATURE_HEADER = "x-webhook-signature";
const SECRET_HEADER = "x-webhook-secret";
const SEEN_LIMIT = 5000;

/** Compares secrets in constant time. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const headerValue = (headers: Record<string, string | string[] | undefined>, name: string): string | undefined => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Accepts a request signed by Kapso (HMAC-SHA256 hex of the raw body in X-Webhook-Signature)
 * or carrying the shared secret in a custom X-Webhook-Secret header.
 */
export function isAuthentic(rawBody: string, headers: Record<string, string | string[] | undefined>, secret: string): boolean {
  const signature = headerValue(headers, SIGNATURE_HEADER);
  if (signature) {
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    return safeEqual(signature.replace(/^sha256=/, ""), expected);
  }
  const shared = headerValue(headers, SECRET_HEADER);
  return shared !== undefined && safeEqual(shared, secret);
}

/** Every object of the delivery that looks like an event (it has a `message`), however it is wrapped. */
function findCandidates(body: unknown): unknown[] {
  const candidates: unknown[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if ("message" in record) candidates.push(record);
      else if ("data" in record) visit(record.data);
    }
  };
  visit(body);
  return candidates;
}

/** A delivery can carry one event or a batch; this returns every valid inbound event in it. */
export function extractEvents(body: unknown): InboundEvent[] {
  return findCandidates(body).flatMap((c) => {
    const parsed = inboundEventSchema.safeParse(c);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Why a delivery produced no event, without any of its content: the top-level field names and
 * the path and code of each schema problem. Safe to log.
 */
export function explainRejected(body: unknown): { keys: string[]; candidates: number; issues: string[] } {
  const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
  const candidates = findCandidates(body);
  const issues = candidates.flatMap((c) => {
    const parsed = inboundEventSchema.safeParse(c);
    return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join(".")}:${i.code}`);
  });
  return { keys, candidates: candidates.length, issues };
}

/** Remembers the latest message ids so a retried delivery is not answered twice. */
export class SeenMessages {
  private readonly ids = new Set<string>();

  /** Returns true the first time an id is seen. */
  firstTime(id: string | undefined): boolean {
    if (!id) return true;
    if (this.ids.has(id)) return false;
    this.ids.add(id);
    if (this.ids.size > SEEN_LIMIT) this.ids.delete(this.ids.values().next().value as string);
    return true;
  }
}
