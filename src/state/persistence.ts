import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { emptyState, stateSchema, type State } from "./schema.js";

/** Synchronous on purpose: a check and the write that follows it cannot be interleaved by another request. */
export type Persistence = {
  load: () => State;
  save: (state: State) => void;
};

export function memoryPersistence(): Persistence {
  let saved = emptyState();
  return {
    load: () => structuredClone(saved),
    save: (state) => {
      saved = structuredClone(state);
    },
  };
}

const isMissingFile = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

/**
 * One JSON file, read on every operation and replaced atomically.
 * A file that cannot be read or parsed throws: starting over would forget who opted out.
 */
export function filePersistence(path: string): Persistence {
  return {
    load: () => {
      let raw: string;
      try {
        raw = readFileSync(path, "utf8");
      } catch (error) {
        if (isMissingFile(error)) return emptyState();
        throw error;
      }
      return stateSchema.parse(JSON.parse(raw));
    },
    save: (state) => {
      mkdirSync(dirname(path), { recursive: true });
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, path);
    },
  };
}
