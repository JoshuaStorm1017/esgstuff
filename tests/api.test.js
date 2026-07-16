import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { server } from "../server/index.js";
import { isTrustedPeer } from "../server/routes.js";

let directory;
let base;

test.before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "esgstuff-api-"));
  process.env.ESGSTUFF_DATA_FILE = path.join(directory, "api.json");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server.close();
  await once(server, "close");
  delete process.env.ESGSTUFF_DATA_FILE;
  delete process.env.ESGSTUFF_TRUST_PROXY_AUTH;
  await rm(directory, { recursive: true, force: true });
});

test("health endpoint is available without mutating state", async () => {
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, product: "esgstuff", schemaVersion: 1 });
});

test("SPA shell is served with a restrictive executable-content policy", async () => {
  const response = await fetch(`${base}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(response.headers.get("permissions-policy"), /camera=\(\)/);
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.match(await response.text(), /data-view="activities"/);
});

test("state resolves an explicit active local actor", async () => {
  const response = await fetch(`${base}/api/state`, { headers: { "x-esgstuff-actor-id": "usr_sam" } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.session.role, "viewer");
  assert.equal(data.analytics.currentPeriodId, "per_2025");
});

test("unknown actors are rejected", async () => {
  const response = await fetch(`${base}/api/state`, { headers: { "x-esgstuff-actor-id": "usr_unknown" } });
  assert.equal(response.status, 403);
});

test("viewer cannot mutate the activity ledger", async () => {
  const response = await jsonRequest("/api/activities", "POST", { description: "Unauthorized" }, "usr_sam");
  assert.equal(response.status, 403);
  assert.match((await response.json()).errors[0], /requires an editor/);
});

test("editors cannot mutate administrator-owned organization hierarchy", async () => {
  const response = await jsonRequest("/api/organizations", "POST", { name: "Unauthorized org", industry: "Test", baseCountry: "US", description: "Must remain administrator controlled." }, "usr_priya");
  assert.equal(response.status, 403);
  assert.match((await response.json()).errors.join(" "), /requires an administrator/);
});

test("state-changing requests require JSON content type", async () => {
  const response = await fetch(`${base}/api/activities`, { method: "POST", headers: { "x-esgstuff-actor-id": "usr_priya", origin: base }, body: "x" });
  assert.equal(response.status, 415);
});

test("cross-origin state-changing requests are rejected", async () => {
  const response = await fetch(`${base}/api/activities`, { method: "POST", headers: { "content-type": "application/json", "x-esgstuff-actor-id": "usr_priya", origin: "https://attacker.example" }, body: "{}" });
  assert.equal(response.status, 403);
});

test("cross-site fetch metadata is rejected even when Origin is absent", async () => {
  const response = await fetch(`${base}/api/activities`, { method: "POST", headers: { "content-type": "application/json", "x-esgstuff-actor-id": "usr_priya", "sec-fetch-site": "cross-site" }, body: "{}" });
  assert.equal(response.status, 403);
});

test("trusted peer matching normalizes IPv4-mapped loopback and rejects arbitrary peers", () => {
  assert.equal(isTrustedPeer("::ffff:127.0.0.1", []), true);
  assert.equal(isTrustedPeer("::ffff:10.20.30.40", ["10.20.30.40"]), true);
  assert.equal(isTrustedPeer("10.20.30.41", ["10.20.30.40"]), false);
});

test("server rejects an activity with factor-unit mismatch", async () => {
  const response = await jsonRequest("/api/activities", "POST", {
    periodId: "per_2025", entityId: "ent_us", siteId: "site_detroit", supplierId: "sup_energy", scope: "Scope 1", category: "Stationary combustion", description: "Invalid currency activity", quantity: 20, unit: "USD", occurrenceDate: "2025-06-01", factorId: "fac_gas_v2", evidenceRef: "INV-1", evidenceNote: "Adversarial API test", dataSource: "Invoice", quality: "High", estimated: false
  }, "usr_priya");
  assert.equal(response.status, 400);
  assert.match((await response.json()).errors.join(" "), /incompatible/);
});

test("editor can create the coherent activity combination offered by the UI", async () => {
  const response = await jsonRequest("/api/activities", "POST", {
    periodId: "per_2025", entityId: "ent_us", siteId: "site_detroit", supplierId: "sup_energy", scope: "Scope 1", category: "Stationary combustion", description: "Midyear gas meter reading", quantity: 250, unit: "therm", occurrenceDate: "2025-07-16", factorId: "fac_gas_v2", evidenceRef: "METER-MIDYEAR-2025", evidenceNote: "Regression coverage for compatible defaults.", dataSource: "Meter", quality: "High", estimated: false
  }, "usr_priya");
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.mutation.factorId, "fac_gas_v2");
  assert.equal(data.mutation.calculation.normalizedUnit, "therm");
});

test("viewer can use the read-only ledger export shown in the UI", async () => {
  const response = await fetch(`${base}/api/export/activities.csv`, { headers: { "x-esgstuff-actor-id": "usr_sam" } });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /factorVersion/);
});

test("editor can submit and reviewer can approve a frozen report", async () => {
  const submitted = await jsonRequest("/api/actions/period-submit", "POST", { id: "per_2025", note: "Complete ledger ready for review." }, "usr_priya");
  assert.equal(submitted.status, 200);
  const approved = await jsonRequest("/api/actions/period-approve", "POST", { id: "per_2025", note: "Approved with limitations disclosed." }, "usr_jordan");
  assert.equal(approved.status, 200);
  const data = await approved.json();
  assert.equal(data.periods.find((row) => row.id === "per_2025").status, "Approved");
  assert.equal(data.reportSnapshots.length, 2);
});

test("editor cannot perform reviewer workflow transitions", async () => {
  const response = await jsonRequest("/api/actions/period-reopen", "POST", { id: "per_2025", reason: "Unauthorized workflow transition attempt." }, "usr_priya");
  assert.equal(response.status, 403);
  assert.match((await response.json()).errors.join(" "), /require a reviewer/);
});

test("approved report rejects later activity mutation", async () => {
  const response = await jsonRequest("/api/activities/act_2025_gas", "PATCH", { quantity: 1 }, "usr_priya");
  assert.equal(response.status, 409);
  assert.match((await response.json()).errors.join(" "), /frozen/);
});

test("CSV export has download and browser security headers", async () => {
  const response = await fetch(`${base}/api/export/activities.csv`, { headers: { "x-esgstuff-actor-id": "usr_jordan" } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-disposition"), /attachment/);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.match(await response.text(), /tonnesCo2e/);
});

test("complete backup is restricted to administrators", async () => {
  const denied = await fetch(`${base}/api/export/backup.json`, { headers: { "x-esgstuff-actor-id": "usr_sam" } });
  assert.equal(denied.status, 403);
  const allowed = await fetch(`${base}/api/export/backup.json`, { headers: { "x-esgstuff-actor-id": "usr_alex" } });
  assert.equal(allowed.status, 200);
  const data = await allowed.json();
  assert.equal(data.product, "esgstuff");
  assert.ok(data.state.audit.length >= 5);
});

test("restore requires the exact destructive confirmation phrase", async () => {
  const backup = await (await fetch(`${base}/api/export/backup.json`, { headers: { "x-esgstuff-actor-id": "usr_alex" } })).json();
  const response = await jsonRequest("/api/import/restore", "POST", { confirmation: "RESTORE", snapshot: backup }, "usr_alex");
  assert.equal(response.status, 400);
});

test("trusted-proxy mode requires actor identity even from loopback", async () => {
  process.env.ESGSTUFF_TRUST_PROXY_AUTH = "true";
  const denied = await fetch(`${base}/api/state`);
  assert.equal(denied.status, 401);
  const allowed = await fetch(`${base}/api/state`, { headers: { "x-esgstuff-actor-id": "usr_jordan" } });
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json()).session.authMode, "trusted-proxy");
  delete process.env.ESGSTUFF_TRUST_PROXY_AUTH;
});

async function jsonRequest(pathname, method, body, actor) {
  return fetch(`${base}${pathname}`, { method, headers: { "content-type": "application/json", "x-esgstuff-actor-id": actor, origin: base, "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) });
}
