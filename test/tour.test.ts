import test from "node:test";
import assert from "node:assert/strict";
import { camera } from "../web/lib/table.ts";
import { entry, tourProgress, chapters } from "../web/lib/tour.ts";

test("only new visitors without a destination start on the install guide", () => {
  assert.equal(entry("", false), "guide");
  assert.equal(entry("", true), "projects");
  for (const hash of ["#projects", "#settings", "#room=abc", "#open", "#join="])
    assert.equal(entry(hash, false), "projects");
  assert.equal(entry("#join=abc", false), "join");
  assert.equal(entry("#invite=abc", true), "join");
  assert.equal(entry("#create", false), "create");
});
test("camera progress follows uneven section spacing and clamps outside the tour", () => {
  const stops = [0, 80, 200, 300, 400, 500];
  assert.equal(tourProgress([], 1), 0);
  assert.equal(tourProgress(stops, -40), 0);
  assert.equal(tourProgress(stops, 140), 1.5);
  assert.equal(tourProgress(stops, 600), chapters.length);
});
test("camera projection preserves center and magnifies the nearer station", () => {
  const view = camera(0, 0.5, 1);
  assert.deepEqual(view([0, 0, 0]), [0, 0, 1]);
  assert.ok(view([0, 0, 200])[2] > view([0, 0, -200])[2]);
});
