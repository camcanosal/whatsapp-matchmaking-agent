# WhatsApp matchmaking agent

A production service that lets a padel club run a **WhatsApp assistant** ("Cupido") on top of the Anthropic API. Players write to one WhatsApp number; the agent answers, builds four-player matches from a signup sheet, and tells the club team when a person has to act.

It replaced a no-code agent platform with a small service the client owns: its own Anthropic account and key, its own cost limits, and every send rule enforced in code instead of in a prompt.

**Stack:** Node 22 · TypeScript · Fastify 5 · Anthropic SDK (Claude Haiku and Sonnet) · Zod · Vitest · Railway.

## How it works

```
WhatsApp ─► Kapso ─webhook─► POST /webhooks/kapso ─► Claude (tool use loop) ─► tools ─► Kapso ─► WhatsApp
                                                          │
                                                          ├─ Google Sheet (service account) : signups
                                                          ├─ Play by Point (read-only)      : court bookings
                                                          ├─ conversation history           : Kapso API
                                                          └─ JSON state file                : sends, opt-outs, proposed matches
```

- **Two modes by sender.** A player gets a small, safe toolset (reply, check one slot, register themselves). A team administrator, recognized by phone number, can ask the agent to build matches, review them, and only then send the invitations.
- **Model routing.** The cheaper model answers players; the stronger one builds matches. Prompts are kept under the size where the cheap model gets more expensive.
- **Prompts are versioned files** (`prompts/`), not strings buried in code.

## Design decisions worth reading

**The model proposes, the code decides.** Every message goes through one function (`src/agent/sender.ts`) that enforces the rules, whatever the model says:
- send modes: `dry-run`, `allowlist`, `live`;
- the recipient must be the sender, a sheet player or a number the team gave;
- opt-out (STOP) is honored for good, with at most one goodbye;
- caps per run, no duplicate invitation within 48 hours, templates only when approved;
- a send whose result is unknown is never retried.

**WhatsApp's 24-hour window is enforced, not hoped for.** Free text is only allowed to someone who wrote in the last 24 hours. The tool refuses it otherwise and tells the model to use an approved template. Team alerts check the window first, after a bug where WhatsApp accepted the text and rejected it later, so the alert was lost while the log said "delivered".

**Protecting business data from probing.** The agent answers "is there a court at this hour?" with a single yes or no. It never reveals counts, other hours or occupancy, and it limits checks per conversation, so a competitor cannot rebuild the club's occupancy by asking repeatedly.

**Fixes found in real use**, each with a test: touching schedule shifts merged before checking opening hours; half-hour slots; a new player is saved to the sheet only when they give all the requested data.

**Observability without personal data.** Logs record events, models, token usage and the Anthropic organization and request ids, never the player's identity or message text.

## Project layout

| Path | What it holds |
|---|---|
| `src/agent/` | The tool-use loop, send guardrails, tools, run context |
| `src/kapso/`, `src/sheets/`, `src/pbp/` | Clients for WhatsApp, Google Sheets and Play by Point |
| `src/state/` | Persistent state (sends, opt-outs, proposed matches) |
| `src/notify/` | Alerts to the team (WhatsApp with template fallback, webhook) |
| `prompts/` | System prompt and per-trigger instructions |
| `test/` | 155 tests, including the guardrails |

## Run it

```bash
pnpm install
cp .env.example .env     # fill in your own keys; never commit .env
pnpm test
pnpm typecheck
pnpm dev
```

`SEND_MODE` defaults to `dry-run`, so nothing is sent until you opt in. All keys, phone numbers and sheet ids come from environment variables; this repository contains none.

## Note

Built for a real client and published with their permission. Names of people, phone numbers, ids and keys have been removed. Some log messages and prompts are in Spanish because the users are.
