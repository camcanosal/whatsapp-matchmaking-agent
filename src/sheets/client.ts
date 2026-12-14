import { JWT } from "google-auth-library";
import { z } from "zod";
import { timeoutSignal } from "../lib/http.js";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

const valuesSchema = z.object({ values: z.array(z.array(z.string())).optional() });

export type SheetsConfig = {
  clientEmail: string;
  privateKey: string;
  fetchFn?: typeof fetch;
};

/** Client for the Google Sheets API, authenticated with a service account: reads the sheet and appends rows. */
export class SheetsClient {
  private readonly auth: JWT;
  private readonly fetchFn: typeof fetch;

  constructor(cfg: SheetsConfig) {
    this.auth = new JWT({
      email: cfg.clientEmail,
      key: cfg.privateKey,
      scopes: [SCOPE],
      transporterOptions: { timeout: 15_000 },
    });
    this.fetchFn = cfg.fetchFn ?? fetch;
  }

  /** Reads the whole tab, every time. The sheet changes constantly, so nothing is cached. */
  async readTab(spreadsheetId: string, tab: string): Promise<string[][]> {
    const { token } = await this.auth.getAccessToken();
    if (!token) throw new Error("No se pudo obtener el token de Google");
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(tab)}`;
    const res = await this.fetchFn(url, { headers: { Authorization: `Bearer ${token}` }, signal: timeoutSignal() });
    if (!res.ok) throw new Error(`Google Sheets respondio ${res.status}`);
    return valuesSchema.parse(await res.json()).values ?? [];
  }

  /** Appends one row after the last one. Text is stored as typed, never evaluated as a formula. */
  async appendRow(spreadsheetId: string, tab: string, values: string[]): Promise<void> {
    const { token } = await this.auth.getAccessToken();
    if (!token) throw new Error("No se pudo obtener el token de Google");
    const range = encodeURIComponent(tab);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    const res = await this.fetchFn(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ values: [values] }),
      signal: timeoutSignal(),
    });
    if (!res.ok) throw new Error(`Google Sheets no dejo agregar la fila (${res.status})`);
  }
}
