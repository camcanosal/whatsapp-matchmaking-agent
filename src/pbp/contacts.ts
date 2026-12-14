import { z } from "zod";
import { log } from "../lib/logger.js";
import { normalizePhone } from "../lib/phone.js";
import { normalizeText } from "../lib/text.js";
import type { Contact, Signup } from "../sheets/signups.js";
import type { PbpClient } from "./client.js";

const MAX_CANDIDATES = 20;
const PARALLEL_LOOKUPS = 4;

const facilitySchema = z.object({ id: z.string() }).passthrough();
const customerSchema = z
  .object({ id: z.string(), name: z.string().nullish(), email: z.string().nullish(), phone: z.string().nullish() })
  .passthrough();

type Customer = z.infer<typeof customerSchema>;

type Lookup =
  | { status: "found"; customer: Customer }
  | { status: "not_found" | "ambiguous" | "unavailable" };

/** The first facility that answers: the customers of Play by Point are the same for the whole club. */
async function searchCustomers(pbp: PbpClient, facilityIds: string[], name: string): Promise<Customer[] | undefined> {
  for (const facilityId of facilityIds) {
    try {
      const page = (await pbp.get("/customers", { q: name, limit: String(MAX_CANDIDATES) }, facilityId)) as { customers?: unknown };
      return z.array(customerSchema).parse(page.customers ?? []);
    } catch {
      // Some facilities reject /customers; the next one may answer.
    }
  }
  return undefined;
}

/** Finds the one customer whose name is exactly the one in the signup. Two different people never resolve to one. */
async function lookupByName(pbp: PbpClient, facilityIds: string[], name: string): Promise<Lookup> {
  const candidates = await searchCustomers(pbp, facilityIds, name);
  if (!candidates) return { status: "unavailable" };
  const wanted = normalizeText(name);
  const exact = candidates.filter((c) => normalizeText(c.name ?? "") === wanted);
  const first = exact[0];
  if (!first) return { status: "not_found" };
  const phones = new Set(exact.map((c) => normalizePhone(c.phone ?? "")).map((p) => (p.ok ? p.digits : "")));
  return exact.length === 1 || phones.size === 1 ? { status: "found", customer: first } : { status: "ambiguous" };
}

function contactFrom(current: Contact, lookup: Lookup): Contact {
  if (lookup.status !== "found") return { ...current, pbpLookup: lookup.status };
  const phone = lookup.customer.phone ? normalizePhone(lookup.customer.phone) : undefined;
  return {
    phone: phone?.ok ? phone.digits : undefined,
    phoneIssue: phone && !phone.ok ? phone.reason : undefined,
    email: current.email ?? (lookup.customer.email || undefined),
    source: "play-by-point",
    pbpLookup: "found",
  };
}

/**
 * The sheet does not carry every phone: the players without a usable one are looked up by name in
 * Play by Point (read-only). A name that matches nobody or several people leaves the contact empty.
 */
export async function withPbpContacts(pbp: PbpClient, signups: Signup[]): Promise<Signup[]> {
  const missing = signups.filter((s) => !s.contact.phone);
  if (missing.length === 0) return signups;

  const facilityIds = await Promise.resolve()
    .then(() => pbp.get("/facilities"))
    .then((body) => z.array(facilitySchema).parse((body as { facilities?: unknown }).facilities ?? []).map((f) => f.id))
    .catch(() => [] as string[]);

  const found = new Map<number, Contact>();
  for (let i = 0; i < missing.length; i += PARALLEL_LOOKUPS) {
    const batch = missing.slice(i, i + PARALLEL_LOOKUPS);
    const lookups = await Promise.all(batch.map((s) => lookupByName(pbp, facilityIds, s.name)));
    batch.forEach((signup, index) => found.set(signup.id, contactFrom(signup.contact, lookups[index]!)));
  }
  log.info("pbp_contacts", {
    looked_up: missing.length,
    found: [...found.values()].filter((c) => c.pbpLookup === "found" && c.phone).length,
  });
  return signups.map((s) => (found.has(s.id) ? { ...s, contact: found.get(s.id)! } : s));
}
