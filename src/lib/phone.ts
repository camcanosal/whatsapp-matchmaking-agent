export type PhoneResult =
  | { ok: true; digits: string }
  | { ok: false; reason: "ambiguous" | "invalid" };

const GT_COUNTRY_CODE = "502";
const GT_LOCAL_LENGTH = 8;
const INTL_MIN = 11;
const INTL_MAX = 15;

/**
 * Normalizes a phone number to digits only, without plus sign.
 * Rules (same as the Hyperagent agent): strip spaces, dashes, dots, parentheses,
 * a leading plus and a leading 00. A number with a plus or an 11 to 15 digit
 * number keeps its country code; exactly 8 digits is Guatemalan and gets 502;
 * any other length is ambiguous and must never be guessed.
 */
export function normalizePhone(raw: string): PhoneResult {
  let value = raw.replace(/[\s\-.()]/g, "");
  let explicitIntl = false;
  if (value.startsWith("+")) {
    explicitIntl = true;
    value = value.slice(1);
  } else if (value.startsWith("00")) {
    explicitIntl = true;
    value = value.slice(2);
  }
  if (!/^\d+$/.test(value)) return { ok: false, reason: "invalid" };

  if (explicitIntl) {
    return value.length >= INTL_MIN && value.length <= INTL_MAX
      ? { ok: true, digits: value }
      : { ok: false, reason: "invalid" };
  }
  if (value.length === GT_LOCAL_LENGTH) return { ok: true, digits: GT_COUNTRY_CODE + value };
  if (value.length >= INTL_MIN && value.length <= INTL_MAX) return { ok: true, digits: value };
  if (value.length < GT_LOCAL_LENGTH || value.length > INTL_MAX) return { ok: false, reason: "invalid" };
  return { ok: false, reason: "ambiguous" };
}

const BSUID_PATTERN = /^[A-Z]{2}\.[A-Za-z0-9]+$/;

/** A business-scoped user id such as CO.1234567890123456. Must be used whole. */
export function isBsuid(value: string): boolean {
  return BSUID_PATTERN.test(value);
}

export type Recipient = { kind: "phone"; digits: string } | { kind: "bsuid"; id: string };

export type RecipientResult =
  | { ok: true; recipient: Recipient }
  | { ok: false; reason: "ambiguous" | "invalid" | "missing" };

/** Picks the recipient: the complete user id when there is one, otherwise the phone. */
export function resolveRecipient(input: { phone?: string | undefined; user_id?: string | undefined }): RecipientResult {
  if (input.user_id) {
    return isBsuid(input.user_id)
      ? { ok: true, recipient: { kind: "bsuid", id: input.user_id } }
      : { ok: false, reason: "invalid" };
  }
  if (!input.phone) return { ok: false, reason: "missing" };
  const phone = normalizePhone(input.phone);
  return phone.ok ? { ok: true, recipient: { kind: "phone", digits: phone.digits } } : phone;
}

/** Stable key of a recipient, for the stored state and the allowlist. */
export function recipientKey(recipient: Recipient): string {
  return recipient.kind === "phone" ? recipient.digits : recipient.id;
}
