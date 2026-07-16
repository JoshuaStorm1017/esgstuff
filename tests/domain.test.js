import test from "node:test";
import assert from "node:assert/strict";
import {
  activitiesToCsv,
  archiveEntity,
  buildAnalytics,
  calculateActivity,
  compatibleFactors,
  createDefaultState,
  createEntity,
  exportReport,
  exportSnapshot,
  importSnapshot,
  publishFactor,
  recalculateActivity,
  toCsv,
  transitionPeriod,
  unitConversion,
  updateEntity,
  validateState
} from "../server/domain.js";

const admin = { id: "usr_alex", role: "admin", name: "Alex Morgan" };
const editor = { id: "usr_priya", role: "editor", name: "Priya Shah" };
const reviewer = { id: "usr_jordan", role: "reviewer", name: "Jordan Lee" };

test("seed state is referentially and mathematically valid", () => {
  const db = createDefaultState();
  const result = validateState(db);
  assert.equal(result.ok, true, result.errors.join(" "));
  assert.equal(db.activities.length, 11);
  assert.equal(db.reportSnapshots.length, 1);
});

test("canonical unit conversions are deterministic", () => {
  assert.equal(unitConversion("MWh", "kWh"), 1000);
  assert.equal(unitConversion("kg", "tonne"), 0.001);
  assert.equal(unitConversion("gal", "L"), 3.785411784);
  assert.equal(unitConversion("mile", "km"), 1.609344);
  assert.equal(unitConversion("USD", "kWh"), null);
});

test("calculation freezes conversion, factor version, ownership, and formula", () => {
  const db = createDefaultState();
  const source = db.activities.find((row) => row.id === "act_2025_power_ca");
  const result = calculateActivity(db, { ...source, quantity: 1, unit: "MWh" });
  assert.equal(result.ok, true);
  assert.equal(result.value.calculation.normalizedQuantity, 1000);
  assert.equal(result.value.calculation.factorVersion, 1);
  assert.equal(result.value.calculation.ownershipPct, 80);
  assert.equal(result.value.calculation.tonnesCo2e, 0.028);
  assert.match(result.value.calculation.formula, /80% ownership/);
});

test("activity outside its period is rejected", () => {
  const db = createDefaultState();
  const row = db.activities.find((item) => item.id === "act_2025_gas");
  const result = calculateActivity(db, { ...row, occurrenceDate: "2026-01-01" });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /inside the reporting period/);
});

test("factor scope and category mismatches are rejected", () => {
  const db = createDefaultState();
  const row = db.activities.find((item) => item.id === "act_2025_gas");
  const result = calculateActivity(db, { ...row, factorId: "fac_air_v1" });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /scope and category/);
});

test("incompatible units are rejected server-side", () => {
  const db = createDefaultState();
  const row = db.activities.find((item) => item.id === "act_2025_gas");
  const result = calculateActivity(db, { ...row, unit: "USD" });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /incompatible/);
});

test("site and entity boundary mismatch is rejected", () => {
  const db = createDefaultState();
  const row = db.activities.find((item) => item.id === "act_2025_gas");
  const result = calculateActivity(db, { ...row, entityId: "ent_ca" });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /does not belong/);
});

test("grid-specific Scope 2 factor must match the site grid region", () => {
  const db = createDefaultState();
  const row = db.activities.find((item) => item.id === "act_2025_power_us");
  const result = calculateActivity(db, { ...row, entityId: "ent_ca", siteId: "site_hamilton", factorId: "fac_grid_mi_v1" });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /grid region/);
});

test("compatible factor discovery enforces date, unit, and site geography", () => {
  const db = createDefaultState();
  const gas2025 = compatibleFactors(db, { scope: "Scope 1", category: "Stationary combustion", occurrenceDate: "2025-07-16", unit: "therm", siteId: "site_detroit" });
  assert.deepEqual(gas2025.map((row) => row.id), ["fac_gas_v2"]);
  const gas2024 = compatibleFactors(db, { scope: "Scope 1", category: "Stationary combustion", occurrenceDate: "2024-07-16", unit: "therm", siteId: "site_detroit" });
  assert.deepEqual(gas2024.map((row) => row.id), ["fac_gas_v1"]);
  assert.equal(compatibleFactors(db, { periodId: "per_2025", entityId: "ent_us", scope: "Scope 1", category: "Stationary combustion", occurrenceDate: "2024-07-16", unit: "therm", siteId: "site_detroit" }).length, 0);
  assert.equal(compatibleFactors(db, { periodId: "per_2025", entityId: "ent_ca", scope: "Scope 1", category: "Stationary combustion", occurrenceDate: "2025-07-16", unit: "therm", siteId: "site_detroit" }).length, 0);
  assert.equal(compatibleFactors(db, { scope: "Scope 1", category: "Stationary combustion", occurrenceDate: "2025-07-16", unit: "kWh", siteId: "site_detroit" }).length, 0);
  assert.deepEqual(compatibleFactors(db, { scope: "Scope 2", category: "Purchased electricity", occurrenceDate: "2025-07-16", unit: "kWh", siteId: "site_hamilton" }).map((row) => row.id), ["fac_grid_on_v1"]);
});

test("published factor versions cannot be edited", () => {
  const db = createDefaultState();
  const result = updateEntity(db, "factors", "fac_gas_v2", { kgCo2ePerUnit: 999 }, admin);
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.equal(db.factors.find((row) => row.id === "fac_gas_v2").kgCo2ePerUnit, 5.318);
});

test("draft factor can be created then becomes immutable on publish", () => {
  const db = createDefaultState();
  const created = createEntity(db, "factors", {
    familyId: "ef_test", version: 1, name: "Test combustion factor", scope: "Scope 1", category: "Stationary combustion", geography: "Global", activityUnit: "kWh", kgCo2ePerUnit: 0.2, factorUnit: "kg CO2e/kWh", validFrom: "2025-01-01", validTo: "2025-12-31", source: "Fictional test source", methodology: "Used only in automated integrity tests.", uncertaintyPct: 10
  }, admin);
  assert.equal(created.ok, true);
  assert.equal(created.value.status, "Draft");
  assert.equal(publishFactor(db, { id: created.value.id }, admin).ok, true);
  assert.equal(updateEntity(db, "factors", created.value.id, { source: "Changed" }, admin).status, 409);
});

test("overlapping reporting periods are rejected", () => {
  const db = createDefaultState();
  const result = createEntity(db, "periods", { organizationId: "org_northwind", label: "Overlapping", startDate: "2025-06-01", endDate: "2026-05-31", methodology: "A conflicting test reporting boundary." }, editor);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /overlaps FY 2025/);
});

test("submitted inventory freezes direct activity edits", () => {
  const db = createDefaultState();
  const submitted = transitionPeriod(db, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  assert.equal(submitted.ok, true);
  const result = updateEntity(db, "activities", "act_2025_gas", { quantity: 100 }, editor);
  assert.equal(result.status, 409);
  assert.match(result.errors.join(" "), /frozen/);
});

test("approval creates a frozen deep report snapshot", () => {
  const db = createDefaultState();
  transitionPeriod(db, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  const approved = transitionPeriod(db, "approve", { id: "per_2025", note: "Approved with visible source limitations." }, reviewer);
  assert.equal(approved.ok, true);
  assert.equal(approved.value.period.status, "Approved");
  assert.equal(approved.value.snapshot.inventory.length, 7);
  const frozen = approved.value.snapshot.inventory.find((row) => row.id === "act_2025_gas").calculation.tonnesCo2e;
  db.activities.find((row) => row.id === "act_2025_gas").calculation.tonnesCo2e = 9999;
  assert.equal(approved.value.snapshot.inventory.find((row) => row.id === "act_2025_gas").calculation.tonnesCo2e, frozen);
});

test("attestation references an approved snapshot and is append-only history", () => {
  const db = createDefaultState();
  transitionPeriod(db, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  const approved = transitionPeriod(db, "approve", { id: "per_2025", note: "Approved with visible source limitations." }, reviewer);
  const impersonation = transitionPeriod(db, "attest", { id: "per_2025", signerName: "Alex Morgan", statement: "I claim to be a different signer for this immutable report snapshot." }, reviewer);
  assert.equal(impersonation.ok, false);
  assert.match(impersonation.errors.join(" "), /authenticated actor name/);
  const result = transitionPeriod(db, "attest", { id: "per_2025", signerName: "Jordan Lee", statement: "I attest that this report matches the approved inventory snapshot and disclosed limitations." }, reviewer);
  assert.equal(result.ok, true);
  assert.equal(result.value.period.status, "Attested");
  assert.equal(result.value.attestation.snapshotId, approved.value.snapshot.id);
  assert.equal(result.value.attestation.actorName, "Jordan Lee");
  assert.equal(db.attestations.length, 1);
});

test("reasoned reopen preserves terminal history and creates a new revision", () => {
  const db = createDefaultState();
  transitionPeriod(db, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  transitionPeriod(db, "approve", { id: "per_2025", note: "Approved with visible source limitations." }, reviewer);
  transitionPeriod(db, "attest", { id: "per_2025", signerName: "Jordan Lee", statement: "I attest that this report matches the approved inventory snapshot and disclosed limitations." }, reviewer);
  const result = transitionPeriod(db, "reopen", { id: "per_2025", reason: "Carrier supplied corrected shipment weights." }, reviewer);
  assert.equal(result.ok, true);
  assert.equal(result.value.status, "Correction");
  assert.equal(result.value.revision, 2);
  assert.equal(result.value.submittedAt, null);
  assert.equal(result.value.approvedAt, null);
  assert.equal(result.value.attestedAt, null);
  assert.equal(db.reportSnapshots.length, 2);
  assert.equal(db.attestations.length, 1);
  const reopenReview = db.reviews.at(-1);
  assert.equal(reopenReview.revision, 1);
  assert.equal(reopenReview.nextRevision, 2);
  assert.equal(updateEntity(db, "activities", "act_2025_freight", { quantity: 2200000, changeReason: "Corrected carrier shipment weights." }, editor).ok, true);
});

test("requested corrections record the reviewed revision and open the next one", () => {
  const db = createDefaultState();
  transitionPeriod(db, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  const result = transitionPeriod(db, "request-changes", { id: "per_2025", note: "Correct the carrier evidence package." }, reviewer);
  assert.equal(result.ok, true);
  assert.equal(result.value.revision, 2);
  assert.equal(result.value.submittedAt, null);
  assert.equal(db.reviews.at(-1).revision, 1);
  assert.equal(db.reviews.at(-1).nextRevision, 2);
  assert.equal(validateState(db).ok, true);
});

test("recalculation requires a reason and records old/new provenance", () => {
  const db = createDefaultState();
  const missing = recalculateActivity(db, { id: "act_2025_gas", factorId: "fac_gas_v2", reason: "short" }, editor);
  assert.equal(missing.ok, false);
  const result = recalculateActivity(db, { id: "act_2025_gas", factorId: "fac_gas_v2", reason: "Annual controlled recalculation." }, editor);
  assert.equal(result.ok, true);
  assert.equal(db.recalculations.length, 1);
  assert.equal(result.value.recalculation.oldCalculation.factorId, "fac_gas_v2");
  assert.equal(result.value.recalculation.newCalculation.factorId, "fac_gas_v2");
});

test("editing a calculation input requires and retains a change reason", () => {
  const db = createDefaultState();
  const denied = updateEntity(db, "activities", "act_2025_gas", { quantity: 100000 }, editor);
  assert.equal(denied.ok, false);
  assert.match(denied.errors.join(" "), /require a reason/);
  const result = updateEntity(db, "activities", "act_2025_gas", { quantity: 100000, changeReason: "Corrected annual utility reconciliation." }, editor);
  assert.equal(result.ok, true);
  assert.equal(db.recalculations.length, 1);
  assert.equal(db.recalculations[0].reason, "Corrected annual utility reconciliation.");
  assert.notEqual(db.recalculations[0].oldCalculation.tonnesCo2e, db.recalculations[0].newCalculation.tonnesCo2e);
});

test("moving activity between editable periods preserves both period provenance links", () => {
  const db = createDefaultState();
  const period = createEntity(db, "periods", { organizationId: "org_northwind", label: "FY 2026", startDate: "2026-01-01", endDate: "2026-12-31", methodology: "Operational-control continuation period." }, editor);
  assert.equal(period.ok, true);
  const moved = updateEntity(db, "activities", "act_2025_gas", { periodId: period.value.id, occurrenceDate: "2026-12-15", changeReason: "Move reconciled reading into its corrected reporting period." }, editor);
  assert.equal(moved.ok, true);
  const record = db.recalculations.at(-1);
  assert.equal(record.oldPeriodId, "per_2025");
  assert.equal(record.newPeriodId, period.value.id);
  assert.equal(record.oldCalculation.periodId, "per_2025");
  assert.equal(record.newCalculation.periodId, period.value.id);
  assert.equal(exportReport(db, "per_2025").recalculations.at(-1).id, record.id);
  assert.equal(exportReport(db, period.value.id).recalculations.at(-1).id, record.id);
  assert.equal(validateState(db).ok, true);
});

test("boundary archives are blocked while active child records exist", () => {
  const db = createDefaultState();
  const result = archiveEntity(db, "entities", "ent_us", admin);
  assert.equal(result.status, 409);
  assert.match(result.errors.join(" "), /active sites/);
});

test("calculation-sensitive boundary fields become versioned after use", () => {
  const db = createDefaultState();
  const ownership = updateEntity(db, "entities", "ent_us", { ownershipPct: 75 }, admin);
  assert.equal(ownership.status, 409);
  assert.match(ownership.errors.join(" "), /versioned once an entity is used/);
  const grid = updateEntity(db, "sites", "site_detroit", { gridRegion: "US-OH" }, admin);
  assert.equal(grid.status, 409);
});

test("analytics are computed from activity rather than fixed presentation values", () => {
  const db = createDefaultState();
  const before = buildAnalytics(db).current.totalTonnesCo2e;
  const row = db.activities.find((item) => item.id === "act_2025_gas");
  const updated = updateEntity(db, "activities", row.id, { quantity: row.quantity * 2, changeReason: "Controlled analytics computation test." }, editor);
  assert.equal(updated.ok, true);
  const after = buildAnalytics(db).current.totalTonnesCo2e;
  assert.ok(after > before);
  const analytics = buildAnalytics(db);
  assert.equal(analytics.targets.length, 2);
  assert.ok(analytics.entities.length >= 2);
  assert.ok(analytics.sites.length >= 3);
  assert.ok(analytics.factors.some((row) => /Natural gas combustion v2/.test(row.label)));
  assert.deepEqual(analytics.periodTrend.map((row) => row.label), ["FY 2024", "FY 2025"]);
});

test("target analytics choose the current period from the target organization", () => {
  const db = createDefaultState();
  const before = buildAnalytics(db).targets.find((row) => row.id === "tgt_ops_2030").currentValue;
  const organization = createEntity(db, "organizations", { name: "Separate Holdings", industry: "Services", baseCountry: "United States", description: "Separate reporting organization for target isolation tests." }, admin);
  assert.equal(organization.ok, true);
  const period = createEntity(db, "periods", { organizationId: organization.value.id, label: "FY 2026", startDate: "2026-01-01", endDate: "2026-12-31", methodology: "Separate operational-control boundary." }, editor);
  assert.equal(period.ok, true);
  const analytics = buildAnalytics(db);
  assert.equal(analytics.currentPeriodId, period.value.id);
  assert.equal(analytics.targets.find((row) => row.id === "tgt_ops_2030").currentValue, before);
});

test("CSV export preserves provenance and neutralizes formula injection", () => {
  const db = createDefaultState();
  const csv = activitiesToCsv(db, "per_2025");
  assert.match(csv, /factorVersion/);
  assert.match(csv, /factorFamilyId/);
  assert.match(csv, /conversionMultiplier/);
  assert.match(csv, /allocatedKgCo2e/);
  assert.match(csv, /calculatedAt/);
  assert.match(csv, /formula/);
  assert.match(csv, /tonnesCo2e/);
  assert.match(toCsv([{ name: "=HYPERLINK(1)", amount: 2 }]), /"'=HYPERLINK\(1\)"/);
  assert.match(toCsv([{ name: "\t=HYPERLINK(1)" }]), /"'\t=HYPERLINK\(1\)"/);
  assert.match(toCsv([{ name: "\uFEFF@SUM(1,2)" }]), /"'\uFEFF@SUM\(1,2\)"/);
});

test("complete backup restores every collection after validation", () => {
  const source = createDefaultState();
  const envelope = exportSnapshot(source);
  const destination = createDefaultState();
  destination.suppliers.length = 0;
  const result = importSnapshot(destination, { confirmation: "RESTORE ESGSTUFF", snapshot: envelope }, admin);
  assert.equal(result.ok, true);
  assert.equal(destination.suppliers.length, source.suppliers.length);
  assert.equal(validateState(destination).ok, true);
  assert.match(destination.audit.at(-1).action, /restored/);
});

test("restore rejects wrong confirmation and tampered calculations", () => {
  const source = createDefaultState();
  const envelope = exportSnapshot(source);
  assert.equal(importSnapshot(createDefaultState(), { confirmation: "RESTORE", snapshot: envelope }, admin).ok, false);
  envelope.state.activities[0].calculation.tonnesCo2e += 1;
  const result = importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: envelope }, admin);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /does not match/);
});

test("restore rejects hidden quality flags and tampered report totals", () => {
  const qualityState = createDefaultState();
  qualityState.activities.find((row) => row.id === "act_2025_travel").qualityFlags = [];
  const qualityEnvelope = exportSnapshot(qualityState);
  const qualityResult = importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: qualityEnvelope }, admin);
  assert.equal(qualityResult.ok, false);
  assert.match(qualityResult.errors.join(" "), /quality flags/);

  const reportState = createDefaultState();
  reportState.reportSnapshots[0].totals.totalTonnesCo2e += 50;
  const reportEnvelope = exportSnapshot(reportState);
  const reportResult = importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: reportEnvelope }, admin);
  assert.equal(reportResult.ok, false);
  assert.match(reportResult.errors.join(" "), /totals do not match/);
});

test("backup digest and frozen provenance reject coherent envelope tampering", () => {
  const digestEnvelope = exportSnapshot(createDefaultState());
  digestEnvelope.state.workspace.name = "Tampered workspace";
  assert.match(importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: digestEnvelope }, admin).errors.join(" "), /integrity digest does not match/);

  const frozenState = createDefaultState();
  frozenState.reportSnapshots[0].inventory[0].calculation.factorSource = "Rewritten source";
  const frozenEnvelope = exportSnapshot(frozenState);
  assert.match(importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: frozenEnvelope }, admin).errors.join(" "), /factor provenance|immutable factor/);
});

test("restore rejects a correction revision whose review transition was removed", () => {
  const state = createDefaultState();
  transitionPeriod(state, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  transitionPeriod(state, "request-changes", { id: "per_2025", note: "Correct the carrier evidence package." }, reviewer);
  state.reviews = state.reviews.filter((row) => row.decision !== "Changes requested");
  const result = importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: exportSnapshot(state) }, admin);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /missing the transition into revision 2/);
});

test("report export distinguishes an open correction from prior frozen history", () => {
  const db = createDefaultState();
  transitionPeriod(db, "submit", { id: "per_2025", note: "Ready for reviewer checks." }, editor);
  transitionPeriod(db, "approve", { id: "per_2025", note: "Approved with limitations disclosed." }, reviewer);
  transitionPeriod(db, "reopen", { id: "per_2025", reason: "Carrier supplied corrected shipment weights." }, reviewer);
  updateEntity(db, "activities", "act_2025_freight", { quantity: 2200000, changeReason: "Corrected carrier shipment weights." }, editor);
  const report = exportReport(db, "per_2025");
  assert.equal(report.inventory.status, "live-unapproved");
  assert.equal(report.inventory.inventory.find((row) => row.id === "act_2025_freight").quantity, 2200000);
  assert.equal(report.frozenSnapshots.length, 1);
  assert.equal(report.inventory.boundary.organization.id, "org_northwind");
  assert.ok(report.inventory.factorVersions.length >= 1);
  assert.ok(report.audit.some((row) => row.action === "period.reopened"));
  assert.match(report.warning, /open correction/);
});

test("target categories must belong to selected target scopes", () => {
  const db = createDefaultState();
  db.targets[0].categories = ["Business travel"];
  const result = validateState(db);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /outside its selected scopes/);
  db.targets[0].categories = [];
  db.targets[0].targetYear = 2024;
  const yearResult = validateState(db);
  assert.equal(yearResult.ok, false);
  assert.match(yearResult.errors.join(" "), /year must follow its baseline/);
});

test("restore validation rejects active children under archived parents", () => {
  const state = createDefaultState();
  state.organizations[0].archivedAt = "2026-07-16T15:00:00.000Z";
  state.organizations[0].updatedAt = state.organizations[0].archivedAt;
  const envelope = exportSnapshot(state);
  const result = importSnapshot(createDefaultState(), { confirmation: "RESTORE ESGSTUFF", snapshot: envelope }, admin);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /requires an active organization|archived boundary/);
});

test("approved report snapshots retain the full boundary and report export provenance", () => {
  const db = createDefaultState();
  const snapshot = db.reportSnapshots[0];
  assert.equal(snapshot.boundary.organization.id, "org_northwind");
  assert.ok(snapshot.boundary.entities.length >= 1);
  assert.ok(snapshot.boundary.sites.length >= 1);
  assert.equal(snapshot.periodStartDate, "2024-01-01");
  assert.equal(snapshot.periodEndDate, "2024-12-31");
  recalculateActivity(db, { id: "act_2025_gas", factorId: "fac_gas_v2", reason: "Report export provenance test." }, editor);
  const report = exportReport(db, "per_2025");
  assert.equal(report.recalculations.length, 1);
});
