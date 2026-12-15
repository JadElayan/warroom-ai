import assert from "node:assert/strict";
import { test } from "node:test";
import { startFakeSupabase } from "./fake-supabase.ts";
import { createRoom, joinRoom, pushEvents, pullEvents, getRoom } from "../src/supabase.ts";
test("six-character clients exchange member-stamped events and report outages", async (t) => {
  const db = await startFakeSupabase();
  t.after(() => db.close());
  const a = await createRoom(db, "Demo", "Ana");
  const b = await joinRoom(db, a.code, "Ben");
  assert.equal((await getRoom(db, a.code)).members.length, 2);
  await pushEvents(db, a.code, b.token, [
    { id: "g-12345678", type: "goal", author: "spoof", text: "demo", ts: new Date(0).toISOString() },
  ]);
  assert.equal((await pullEvents(db, a.code, 0))[0]?.event.author, "Ben");
  db.down = true;
  await assert.rejects(getRoom(db, a.code), /unavailable/);
});
