import { runMatching } from "../agent/matching.js";
import { loadConfig } from "../config.js";
import { createServices } from "../services.js";

/**
 * Local matching run: `pnpm run:matching "Arma los partidos de esta semana"`.
 * It respects SEND_MODE, which is dry-run unless the .env says otherwise.
 */
const instruction = process.argv.slice(2).join(" ").trim();
if (!instruction) {
  console.error('Uso: pnpm run:matching "<instruccion para Cupido>"');
  process.exit(1);
}

const config = loadConfig();
const { services, anthropic } = createServices(config);
const result = await runMatching(anthropic, services, { instruction });
console.log(result.text);
const { outcome, sent, errors, toolCalls, usage } = result;
console.error(JSON.stringify({ sendMode: config.SEND_MODE, outcome, sent, errors, tools: toolCalls, usage }));
if (outcome !== "completed") {
  console.error(`La corrida quedo incompleta (${outcome}). Revisa lo enviado antes de repetirla.`);
  process.exitCode = 1;
}
