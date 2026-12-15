import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { connected, change } from "../src/connection.ts";
import { ingest } from "../rooms/updates.ts";
import { create } from "../rooms/model.ts";
import type { WarEvent } from "../src/log.ts";
// Deliberately manual. Never publish a checkout's history merely because someone joined.
const [checkout, file, flag] = process.argv.slice(2);
if (!checkout || !file) throw Error("Usage: node scripts/import.ts CHECKOUT REVIEWED_FILE [--publish]");
const session = connected(resolve(checkout));
if (session.paired) throw Error("Import from the room creator's checkout.");
const rows: WarEvent[] = readFileSync(file, "utf8")
  .split(/\r?\n/)
  .filter((s) => s.trim())
  .map((s) => JSON.parse(s) as WarEvent);
const { room } = create({ name: "Dry run", goal: "Validate", person: "Importer" });
const owner = room.members[0];
if (!owner) throw Error("Missing owner");
for (const event of rows) {
  if (Buffer.byteLength(JSON.stringify(event)) > 31000) throw Error("Event too large: " + event.id);
  ingest(room, owner, { events: [event], importHistory: true });
}
console.log(String(rows.length) + " reviewed records for " + session.origin + " room " + session.room);
if (flag === "--publish") {
  for (const event of rows) await change(session, "sync", { events: [event], importHistory: true });
  console.log("Imported. Read the brief to refresh the local cache.");
} else console.log("Dry run only. Re-run with --publish after checking the destination and data.");
