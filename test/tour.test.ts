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
test("the desktop app never opens the guide", () => {
  assert.equal(entry("", false, true), "projects");
  assert.equal(entry("#join=abc", false, true), "join");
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

import { runInNewContext } from "node:vm";
import { appMode, currentSection, destinations } from "../web/lib/navigation.ts";
test("navigation targets select the correct section from any page", () => {
  for (const [label, href] of destinations) {
    const url = new URL(href, "https://example.test/r/ABC234/join");
    assert.equal(currentSection(url.pathname, url.hash), label);
  }
  for (const hash of ["#create", "#join=code", "#room=123", "#settings-invalid"])
    assert.equal(currentSection("/", hash), "Projects");
  assert.equal(currentSection("/r/ABC234/join", "#settings"), "Projects");
  assert.equal(currentSection("/about", "#how"), "Guide");
  assert.equal(currentSection("/mac", ""), "Guide");
});

test("website pages lead back into the app, and nothing changes in a browser", () => {
  const visit = (pathname: string, app: boolean) => {
    const dataset: Record<string, string> = {};
    let target: string | undefined;
    runInNewContext(appMode, {
      window: app ? { warroomDesktop: {} } : {},
      document: { documentElement: { dataset } },
      location: { pathname, replace: (to: string) => (target = to) },
    });
    return [target, "app" in dataset];
  };
  assert.deepEqual(visit("/about", true), ["/", true]);
  assert.deepEqual(visit("/demo", true), ["/", true]);
  assert.deepEqual(visit("/", true), [undefined, true]);
  assert.deepEqual(visit("/privacy", true), [undefined, true]);
  assert.deepEqual(visit("/r/ABC234/join", true), ["/#join=ABC234", true]);
  assert.deepEqual(visit("/about", false), [undefined, false]);
});
