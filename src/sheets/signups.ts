import { normalizePhone } from "../lib/phone.js";
import { normalizeText } from "../lib/text.js";

export type Contact = {
  phone: string | undefined;
  phoneIssue: "ambiguous" | "invalid" | undefined;
  email: string | undefined;
  source: "form" | "play-by-point" | "none";
  /** Outcome of looking the player up by name in Play by Point; only set when the sheet had no usable phone. */
  pbpLookup?: "found" | "not_found" | "ambiguous" | "unavailable";
};

export type Signup = {
  id: number;
  name: string;
  days: string[];
  blocks: string[];
  venues: string[];
  category: string;
  contact: Contact;
  needsContactVerification: boolean;
  missing: string[];
};

// Column positions of the form in "Form Responses 1" (A to H). Whatever the team adds after them is found by title.
const COL = { time: 0, name: 1, days: 2, blocks: 3, venues: 4, category: 5, phoneForm: 6, emailForm: 7 } as const;
const FIRST_TEAM_COLUMN = 8;

/** Where the columns the team adds by hand sit, when they exist. */
type TeamColumns = { phonePbp?: number; emailPbp?: number; notePbp?: number };

const cell = (row: string[], index: number): string => (row[index] ?? "").trim();

type ColumnRule = { column: keyof typeof COL; title: RegExp; expected: string };

// The titles of the form are fixed; the Play by Point columns are added by hand and found by title.
const COLUMN_RULES: ColumnRule[] = [
  { column: "name", title: /nombre|name/, expected: "Nombre" },
  { column: "days", title: /\bdias?\b|days?/, expected: "Días" },
  { column: "blocks", title: /horario|hora|time/, expected: "Horario" },
  { column: "venues", title: /sede|venue/, expected: "Sedes" },
  { column: "category", title: /categor/, expected: "Categoría" },
  { column: "phoneForm", title: /telefono|whatsapp|phone|\btel\b/, expected: "Teléfono" },
  { column: "emailForm", title: /correo|e-?mail/, expected: "Correo" },
];

const TEAM_COLUMN_TITLES: [keyof TeamColumns, RegExp][] = [
  ["notePbp", /nota|note/],
  ["emailPbp", /correo|e-?mail/],
  ["phonePbp", /telefono|whatsapp|phone|celular|numero|\btel\b/],
];

/** Finds the optional Play by Point columns by their title, whatever order the team left them in. */
function findTeamColumns(header: string[]): TeamColumns {
  const found: TeamColumns = {};
  header.slice(FIRST_TEAM_COLUMN).forEach((title, offset) => {
    const normalized = normalizeText(title);
    const match = TEAM_COLUMN_TITLES.find(([key, pattern]) => found[key] === undefined && pattern.test(normalized));
    if (match) found[match[0]] = FIRST_TEAM_COLUMN + offset;
  });
  return found;
}

/** Columns are read by position, so a moved or inserted one must stop the run instead of mixing up data. */
function assertColumns(header: string[]): void {
  for (const rule of COLUMN_RULES) {
    const index = COL[rule.column];
    const title = cell(header, index);
    if (!rule.title.test(normalizeText(title))) {
      const letter = String.fromCharCode("A".charCodeAt(0) + index);
      throw new Error(`La hoja cambio: la columna ${letter} deberia ser "${rule.expected}" y dice "${title}"`);
    }
  }
}
const toList = (value: string): string[] => value.split(",").map((item) => item.trim()).filter(Boolean);

const teamCell = (row: string[], index: number | undefined): string => (index === undefined ? "" : cell(row, index));

function buildContact(row: string[], team: TeamColumns): Contact {
  const formPhone = cell(row, COL.phoneForm);
  const pbpPhone = teamCell(row, team.phonePbp);
  const rawPhone = formPhone || pbpPhone;
  const email = cell(row, COL.emailForm) || teamCell(row, team.emailPbp) || undefined;
  if (!rawPhone) return { phone: undefined, phoneIssue: undefined, email, source: "none" };
  const source = formPhone ? "form" : "play-by-point";
  const normalized = normalizePhone(rawPhone);
  return normalized.ok
    ? { phone: normalized.digits, phoneIssue: undefined, email, source }
    : { phone: undefined, phoneIssue: normalized.reason, email, source };
}

/**
 * Turns the raw rows of the signup sheet into signups.
 * The header row is skipped; when a name appears more than once only the most recent row is kept.
 */
export function parseSignups(rows: string[][]): Signup[] {
  const [header] = rows;
  if (!header) return [];
  assertColumns(header);
  const team = findTeamColumns(header);
  const latest = new Map<string, Signup>();
  rows.slice(1).forEach((row, index) => {
    const name = cell(row, COL.name);
    if (!name) return;
    const days = toList(cell(row, COL.days));
    const blocks = toList(cell(row, COL.blocks));
    const venues = toList(cell(row, COL.venues));
    const category = cell(row, COL.category);
    const missing = [
      ...(category ? [] : ["categoria"]),
      ...(days.length ? [] : ["dias"]),
      ...(blocks.length ? [] : ["horario"]),
      ...(venues.length ? [] : ["sedes"]),
    ];
    latest.set(name.toLowerCase(), {
      id: index + 2, // sheet row number
      name,
      days,
      blocks,
      venues,
      category,
      contact: buildContact(row, team),
      needsContactVerification: /POR CONFIRMAR/i.test(teamCell(row, team.notePbp)),
      missing,
    });
  });
  return [...latest.values()];
}
