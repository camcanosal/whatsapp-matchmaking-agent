import { z } from "zod";
import { timeoutSignal } from "../lib/http.js";

const BASE = "https://api.playbypoint.com/v1";
// Cloudflare fronts the API and returns 403 to unrecognised clients.
const USER_AGENT = "curl/8.4.0";
// 20,000 rows per request window; more than that means the cursor is not advancing.
const MAX_PAGES = 200;

const pageSchema = z.object({ next_cursor: z.string().nullish() }).passthrough();

export type PbpConfig = { apiKey: string; fetchFn?: typeof fetch };

/** Read-only client over the Play by Point v1 API. */
export class PbpClient {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly cfg: PbpConfig) {
    this.fetchFn = cfg.fetchFn ?? fetch;
  }

  /** One GET. The facility travels in the X-PBP-Facility-Id header, not as a query parameter. */
  async get(path: string, params: Record<string, string | undefined> = {}, facilityId?: string): Promise<unknown> {
    const query = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined));
    const url = `${BASE}${path}${query.size ? `?${query}` : ""}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.cfg.apiKey}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (facilityId) headers["X-PBP-Facility-Id"] = facilityId;
    const res = await this.fetchFn(url, { headers, signal: timeoutSignal() });
    if (!res.ok) throw new Error(`Play by Point respondio ${res.status} en ${path}`);
    return res.json();
  }

  /** Follows next_cursor until the list is exhausted. */
  async getAll(path: string, key: string, params: Record<string, string | undefined>, facilityId?: string): Promise<unknown[]> {
    const out: unknown[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      if ((pages += 1) > MAX_PAGES) throw new Error(`Play by Point no termina de paginar ${path}`);
      const page = await this.get(path, { ...params, limit: "100", cursor }, facilityId);
      const items = (page as Record<string, unknown>)[key];
      if (Array.isArray(items)) out.push(...items);
      cursor = pageSchema.parse(page).next_cursor ?? undefined;
    } while (cursor);
    return out;
  }
}
