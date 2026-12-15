// Explicit development/test fixture. Never selected by a production deployment.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { hash, requireValue } from "./model.ts";
import type { Store, Room } from "./types.ts";
export function store(dir: string): Store {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  function path(id: string) {
    requireValue(/^[a-f0-9]{16}$/.test(id), "Unknown room.", 404);
    return join(dir, id + ".json");
  }
  return {
    findRecovery(digest) {
      return readdirSync(dir)
        .filter((f) => /^[a-f0-9]{16}\.json$/.test(f))
        .map((f) => f.slice(0, -5))
        .filter(
          (id) =>
            hash("invite:" + this.read(id).invite) === digest ||
            this.read(id).members.some((m) => m.recovery === digest),
        );
    },
    read(id) {
      const file = path(id);
      requireValue(existsSync(file), "Unknown room.", 404);
      return JSON.parse(readFileSync(file, "utf8")) as Room;
    },
    remove(id) {
      const file = path(id);
      rmSync(file);
    },
    save(room) {
      const file = path(room.id);
      writeFileSync(file + ".tmp", JSON.stringify(room), { mode: 0o600 });
      renameSync(file + ".tmp", file);
    },
  };
}
