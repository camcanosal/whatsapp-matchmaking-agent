import { addDays, guatemalaDate } from "../lib/date.js";
import type { Persistence } from "./persistence.js";
import type { Match, State } from "./schema.js";
import { normalizeText } from "../lib/text.js";
import { normalizeHour, normalizeVenue, type Slot } from "./slot.js";

const HOUR_MS = 3_600_000;
export const RETENTION_DAYS = 30;

export type Proposal = Slot & { matchDate: string; categoria: string; nombre: string };

export type ProposedMatch = { match: Match; nombre: string; sentAt: number };

const matchId = (p: Proposal): string =>
  [p.matchDate, normalizeHour(p.hora), normalizeVenue(p.sede), normalizeText(p.categoria)].join("|");

/** What must survive a restart: sent messages, opt-outs and the proposed matches. Opt-outs are never pruned. */
export class StateStore {
  constructor(
    private readonly persistence: Persistence,
    private readonly now: () => number = Date.now,
  ) {}

  /** Throws when the stored state cannot be read. */
  verify(): void {
    this.persistence.load();
  }

  /** True when the key was recorded less than `hours` hours ago. */
  sentWithin(key: string, hours: number): boolean {
    const at = this.persistence.load().sends[key];
    return at !== undefined && this.now() - at < hours * HOUR_MS;
  }

  recordSend(key: string): void {
    this.update((state) => {
      state.sends[key] = this.now();
    });
  }

  forgetSend(key: string): void {
    this.update((state) => {
      delete state.sends[key];
    });
  }

  isOptedOut(keys: Iterable<string>): boolean {
    const { optOuts } = this.persistence.load();
    return [...keys].some((key) => key in optOuts);
  }

  /** Records every key. Returns true when none of them had opted out before. */
  optOut(keys: string[]): boolean {
    return this.update((state) => {
      const isNew = !keys.some((key) => key in state.optOuts);
      for (const key of keys) state.optOuts[key] ??= this.now();
      return isNew;
    });
  }

  /** Remembers that a player was invited to a match. Returns how to undo it. */
  addProposal(recipient: string, proposal: Proposal): () => void {
    const id = matchId(proposal);
    const { nombre, ...details } = proposal;
    const previous = this.update((state) => {
      let match = state.matches.find((m) => m.id === id);
      if (!match) {
        match = { id, ...details, players: {} };
        state.matches.push(match);
      }
      const before = match.players[recipient];
      match.players[recipient] = { nombre, sentAt: this.now() };
      return before;
    });
    return () => {
      this.update((state) => {
        const match = state.matches.find((m) => m.id === id);
        if (!match) return;
        if (previous) match.players[recipient] = previous;
        else delete match.players[recipient];
        if (!Object.keys(match.players).length) state.matches = state.matches.filter((m) => m !== match);
      });
    };
  }

  /** Matches from today on that were proposed to any of these keys, latest proposal first. */
  upcomingMatches(keys: Iterable<string>): ProposedMatch[] {
    const wanted = [...keys];
    const today = guatemalaDate(this.now());
    return this.persistence
      .load()
      .matches.filter((match) => match.matchDate >= today)
      .flatMap((match) => {
        const player = wanted.map((key) => match.players[key]).find((p) => p !== undefined);
        return player ? [{ match, ...player }] : [];
      })
      .sort((a, b) => b.sentAt - a.sentAt);
  }

  private update<T>(change: (state: State) => T): T {
    const state = this.persistence.load();
    this.prune(state);
    const result = change(state);
    this.persistence.save(state);
    return result;
  }

  private prune(state: State): void {
    const oldestSend = this.now() - RETENTION_DAYS * 24 * HOUR_MS;
    for (const [key, at] of Object.entries(state.sends)) if (at < oldestSend) delete state.sends[key];
    const oldestDay = addDays(guatemalaDate(this.now()), -RETENTION_DAYS);
    state.matches = state.matches.filter((match) => match.matchDate >= oldestDay);
  }
}
