import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const js = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
const css = await readFile(new URL("../public/styles.css", import.meta.url), "utf8");

test("SPA exposes all required product surfaces", () => {
  for (const view of ["dashboard", "activities", "periods", "factors", "boundary", "suppliers", "targets", "audit", "settings"]) assert.match(html, new RegExp(`data-view="${view}"`));
});

test("UI includes accessible navigation, dialogs, feedback, and table labels", () => {
  assert.match(html, /Skip to content/);
  assert.match(html, /aria-live="polite"/);
  assert.match(js, /role="dialog"/);
  assert.match(js, /aria-label=/);
  assert.match(html, /loading-state/);
  assert.match(js, /emptyState/);
});

test("visible mutation controls are backed by concrete handlers", () => {
  for (const action of ["create", "create-factor-version", "edit", "detail", "archive", "restore", "period-action", "recalculate", "publish-factor", "download", "choose-restore"]) assert.match(js, new RegExp(`name === "${action}"`));
  assert.match(js, /submitMutation/);
  assert.match(js, /\/api\/actions\/period-/);
});

test("responsive layout covers tablet and phone widths", () => {
  assert.match(css, /@media \(max-width: 800px\)/);
  assert.match(css, /@media \(max-width: 560px\)/);
  assert.match(css, /body\.nav-open/);
});

test("UI copy distinguishes computed readiness from assurance or claims", () => {
  assert.match(js, /not an ESG score/);
  assert.match(js, /not assert that a target is science-based/);
  assert.match(js, /location-based/);
});

test("dashboard surfaces every computed enterprise breakdown", () => {
  for (const key of ["entities", "sites", "suppliers", "periodTrend", "factors"]) assert.match(js, new RegExp(`a\\.${key}`));
  assert.match(js, /Reporting-period trend/);
  assert.match(js, /Factor drivers/);
});

test("activity form maintains factor date, unit, and geography compatibility", () => {
  assert.match(js, /compatibleFactorsForActivity/);
  assert.match(js, /defaultDateForPeriod/);
  assert.match(js, /changedField !== "unit"/);
  assert.match(js, /No compatible published factor/);
  assert.match(js, /factor\.validFrom/);
  assert.match(js, /factor\.geography\.toUpperCase\(\) === site\.gridRegion\.toUpperCase\(\)/);
  assert.match(js, /period\.organizationId !== entity\.organizationId/);
  assert.match(js, /occurrenceDate < period\.startDate/);
});

test("UI collection controls mirror administrator-owned hierarchy RBAC", () => {
  assert.match(js, /\["organizations", "entities", "factors", "actors"\]/);
  assert.match(js, /canWriteCollection\(key\)/);
});
