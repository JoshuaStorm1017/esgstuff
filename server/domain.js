import { createHash, randomUUID } from "node:crypto";
import { APP_CONFIG, SCOPE_CATEGORIES } from "./config.js";

const collectionNames = Object.keys(APP_CONFIG.collections);
const supportingNames = ["recalculations", "reviews", "reportSnapshots", "attestations", "audit"];
const allUnits = new Set(["kWh", "MWh", "GJ", "therm", "L", "gal", "kg", "tonne", "lb", "km", "mile", "passenger-km", "tonne-km", "USD"]);
const editableStatuses = new Set(APP_CONFIG.editablePeriodStatuses);
const immutablePeriodStatuses = new Set(["Submitted", "Approved", "Attested"]);
const unitGroups = {
  energy: { kWh: 1, MWh: 1000, GJ: 277.7777777778 },
  volume: { L: 1, gal: 3.785411784 },
  mass: { kg: 1, tonne: 1000, lb: 0.45359237 },
  distance: { km: 1, mile: 1.609344 },
  therm: { therm: 1 },
  passengerDistance: { "passenger-km": 1 },
  freightDistance: { "tonne-km": 1 },
  currency: { USD: 1 }
};

export function clone(value) {
  return structuredClone(value);
}

export function isSafeId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,79}$/.test(value);
}

export function collectionKeys() {
  return [...collectionNames];
}

export function getCollectionConfig(key) {
  return APP_CONFIG.collections[key] || null;
}

export function createDefaultState() {
  const state = {
    schemaVersion: APP_CONFIG.schemaVersion,
    workspace: clone(APP_CONFIG.seeds.workspace),
    ...Object.fromEntries(collectionNames.map((key) => [key, clone(APP_CONFIG.seeds[key] || [])])),
    recalculations: [],
    reviews: [],
    reportSnapshots: [],
    attestations: [],
    audit: []
  };

  for (const activity of state.activities) {
    const result = calculateActivity(state, activity, { calculatedAt: activity.updatedAt });
    if (!result.ok) throw new Error(`Seed activity ${activity.id} is invalid: ${result.errors.join(" ")}`);
    Object.assign(activity, result.value);
  }

  const approved = state.periods.find((period) => period.id === "per_2024");
  const snapshot = makeReportSnapshot(state, approved, "2025-02-12T17:00:00.000Z");
  state.reportSnapshots.push(snapshot);
  state.reviews.push({ id: "rev_2024_submit", periodId: approved.id, revision: 1, decision: "Submitted", notes: "Inventory package submitted with the carrier estimate disclosed.", actorId: "usr_priya", createdAt: "2025-02-04T15:00:00.000Z" });
  state.reviews.push({ id: "rev_2024_approve", periodId: approved.id, revision: 1, decision: "Approved", notes: "Approved as a location-based inventory; freight evidence limitation remains visible.", actorId: "usr_jordan", snapshotId: snapshot.id, createdAt: "2025-02-12T17:00:00.000Z" });
  state.audit.push(
    auditRecord("aud_seed_1", "usr_priya", "editor", "period.submitted", "period", approved.id, "Submitted FY 2024 revision 1 for review.", "2025-02-04T15:00:00.000Z"),
    auditRecord("aud_seed_2", "usr_jordan", "reviewer", "period.approved", "period", approved.id, `Approved frozen snapshot ${snapshot.id}.`, "2025-02-12T17:00:00.000Z"),
    auditRecord("aud_seed_3", "usr_alex", "admin", "workspace.seeded", "workspace", state.workspace.id, "Created the fictional Northwind carbon ledger.", "2026-07-16T12:00:00.000Z")
  );
  return state;
}

export function normalizeState(input) {
  const state = clone(input || {});
  state.schemaVersion = Number(state.schemaVersion || APP_CONFIG.schemaVersion);
  state.workspace = state.workspace && typeof state.workspace === "object" ? state.workspace : clone(APP_CONFIG.seeds.workspace);
  for (const key of [...collectionNames, ...supportingNames]) state[key] = Array.isArray(state[key]) ? state[key] : [];
  for (const attestation of state.attestations) {
    const actor = state.actors.find((row) => row.id === attestation.actorId);
    if (!("actorName" in attestation) && actor?.name === attestation.signerName) attestation.actorName = attestation.signerName;
  }
  delete state.__actor;
  return state;
}

export function validateState(input, { verifyCalculations = true } = {}) {
  const state = normalizeState(input);
  const errors = [];
  if (state.schemaVersion !== APP_CONFIG.schemaVersion) errors.push(`Schema version must be ${APP_CONFIG.schemaVersion}.`);
  if (!state.workspace?.id || !state.workspace?.name) errors.push("Workspace identity is required.");
  if (!validTimestamp(state.workspace?.createdAt) || !validTimestamp(state.workspace?.updatedAt) || !Number.isInteger(Number(state.workspace?.revision)) || Number(state.workspace?.revision) < 1) errors.push("Workspace revision timestamps are invalid.");

  const globalIds = new Set();
  for (const key of [...collectionNames, ...supportingNames]) {
    for (const row of state[key]) {
      if (!isSafeId(row.id)) errors.push(`${key} contains an invalid ID.`);
      if (globalIds.has(row.id)) errors.push(`Duplicate ID ${row.id} is not allowed.`);
      if (collectionNames.includes(key) ? (!validTimestamp(row.createdAt) || !validTimestamp(row.updatedAt) || (row.archivedAt !== null && !validTimestamp(row.archivedAt))) : !validTimestamp(row.createdAt)) errors.push(`${key} ${row.id || "(unknown)"} has invalid lifecycle timestamps.`);
      globalIds.add(row.id);
    }
  }
  if (!state.actors.some((actor) => actor.role === "admin" && actor.active && !actor.archivedAt)) errors.push("At least one active administrator is required.");

  for (const [key, fields] of [["organizations", ["name"]], ["actors", ["email"]], ["entities", ["organizationId", "identifier"]], ["sites", ["entityId", "name"]], ["suppliers", ["organizationId", "externalId"]], ["periods", ["organizationId", "label"]], ["targets", ["organizationId", "name"]]]) {
    const seen = new Set();
    for (const row of state[key]) {
      const composite = fields.map((field) => String(row[field] || "").trim().toLowerCase()).join("::");
      if (seen.has(composite)) errors.push(`${key} contains a duplicate ${fields.join("/")} value.`);
      seen.add(composite);
    }
  }

  for (const key of collectionNames) {
    const config = getCollectionConfig(key);
    for (const row of state[key]) errors.push(...validateFields(config, row).map((message) => `${key} ${row.id || "(unknown)"}: ${message}`));
  }

  for (const actor of state.actors) {
    if (!APP_CONFIG.roles.includes(actor.role)) errors.push(`Actor ${actor.id} has an invalid role.`);
    if (typeof actor.active !== "boolean") errors.push(`Actor ${actor.id} must have a boolean active status.`);
  }

  for (const entity of state.entities) {
    if (!find(state.organizations, entity.organizationId)) errors.push(`Entity ${entity.id} references a missing organization.`);
    if (!entity.archivedAt && !findActive(state.organizations, entity.organizationId)) errors.push(`Active entity ${entity.id} requires an active organization.`);
  }
  for (const site of state.sites) {
    if (!find(state.entities, site.entityId)) errors.push(`Site ${site.id} references a missing entity.`);
    if (!site.archivedAt && !findActive(state.entities, site.entityId)) errors.push(`Active site ${site.id} requires an active entity.`);
  }
  for (const supplier of state.suppliers) {
    if (!find(state.organizations, supplier.organizationId)) errors.push(`Supplier ${supplier.id} references a missing organization.`);
    if (!supplier.archivedAt && !findActive(state.organizations, supplier.organizationId)) errors.push(`Active supplier ${supplier.id} requires an active organization.`);
  }
  for (const period of state.periods) {
    if (!find(state.organizations, period.organizationId)) errors.push(`Period ${period.id} references a missing organization.`);
    if (!period.archivedAt && !findActive(state.organizations, period.organizationId)) errors.push(`Active period ${period.id} requires an active organization.`);
    if (!validDate(period.startDate) || !validDate(period.endDate) || period.startDate > period.endDate) errors.push(`Period ${period.id} has an invalid date range.`);
    if (!["Draft", "Correction", "Submitted", "Approved", "Attested"].includes(period.status) || !Number.isInteger(Number(period.revision)) || Number(period.revision) < 1) errors.push(`Period ${period.id} has an invalid workflow state or revision.`);
    const timestampStateValid = ["Draft", "Correction"].includes(period.status)
      ? period.submittedAt === null && period.approvedAt === null && period.attestedAt === null
      : period.status === "Submitted"
        ? validTimestamp(period.submittedAt) && period.approvedAt === null && period.attestedAt === null
        : period.status === "Approved"
          ? validTimestamp(period.submittedAt) && validTimestamp(period.approvedAt) && period.attestedAt === null
          : validTimestamp(period.submittedAt) && validTimestamp(period.approvedAt) && validTimestamp(period.attestedAt);
    if (!timestampStateValid) errors.push(`Period ${period.id} timestamps do not match its workflow state.`);
  }
  for (let index = 0; index < state.periods.length; index += 1) {
    const left = state.periods[index];
    if (left.archivedAt) continue;
    for (const right of state.periods.slice(index + 1)) {
      if (!right.archivedAt && left.organizationId === right.organizationId && left.startDate <= right.endDate && left.endDate >= right.startDate) errors.push(`Periods ${left.id} and ${right.id} overlap.`);
    }
  }
  const factorVersions = new Set();
  for (const factor of state.factors) {
    const versionKey = `${factor.familyId}:${factor.version}`;
    if (factorVersions.has(versionKey)) errors.push(`Factor family version ${versionKey} is duplicated.`);
    factorVersions.add(versionKey);
    if (!isSafeId(factor.familyId)) errors.push(`Factor ${factor.id} has an invalid family ID.`);
    if (!Number.isInteger(Number(factor.version)) || Number(factor.version) < 1) errors.push(`Factor ${factor.id} has an invalid version number.`);
    if (!SCOPE_CATEGORIES[factor.scope]?.includes(factor.category)) errors.push(`Factor ${factor.id} has an invalid scope/category pairing.`);
    if (!allUnits.has(factor.activityUnit)) errors.push(`Factor ${factor.id} has an unsupported activity unit.`);
    if (!validDate(factor.validFrom) || !validDate(factor.validTo) || factor.validFrom > factor.validTo) errors.push(`Factor ${factor.id} has an invalid validity window.`);
    if (!["Draft", "Published"].includes(factor.status)) errors.push(`Factor ${factor.id} has an invalid lifecycle status.`);
    if (factor.status === "Published" && !validTimestamp(factor.publishedAt)) errors.push(`Published factor ${factor.id} is missing its publication timestamp.`);
    if (factor.status === "Draft" && factor.publishedAt !== null) errors.push(`Draft factor ${factor.id} cannot have a publication timestamp.`);
  }
  for (const target of state.targets) {
    if (!find(state.organizations, target.organizationId)) errors.push(`Target ${target.id} references a missing organization.`);
    if (!find(state.periods, target.baselinePeriodId)) errors.push(`Target ${target.id} references a missing baseline period.`);
    if (find(state.periods, target.baselinePeriodId)?.organizationId !== target.organizationId) errors.push(`Target ${target.id} baseline is outside its organization.`);
    if (find(state.periods, target.baselinePeriodId) && Number(target.targetYear) <= Number(find(state.periods, target.baselinePeriodId).endDate.slice(0, 4))) errors.push(`Target ${target.id} year must follow its baseline period.`);
    if (!target.archivedAt && (!findActive(state.organizations, target.organizationId) || !findActive(state.periods, target.baselinePeriodId))) errors.push(`Active target ${target.id} requires an active organization and baseline period.`);
    if (!Array.isArray(target.scopes) || !target.scopes.length || target.scopes.some((scope) => !SCOPE_CATEGORIES[scope])) errors.push(`Target ${target.id} has invalid scope coverage.`);
    if (!Array.isArray(target.categories) || target.categories.some((category) => !Object.values(SCOPE_CATEGORIES).flat().includes(category))) errors.push(`Target ${target.id} has invalid category coverage.`);
    if (Array.isArray(target.scopes) && Array.isArray(target.categories) && target.categories.some((category) => !target.scopes.some((scope) => SCOPE_CATEGORIES[scope]?.includes(category)))) errors.push(`Target ${target.id} includes a category outside its selected scopes.`);
    if (target.type === "Intensity" && (!(Number(target.baselineDenominator) > 0) || !(Number(target.currentDenominator) > 0) || !String(target.denominatorLabel || "").trim())) errors.push(`Intensity target ${target.id} requires valid denominators.`);
  }
  for (const activity of state.activities) {
    if (!activity.archivedAt && (!findActive(state.periods, activity.periodId) || !findActive(state.entities, activity.entityId) || !findActive(state.sites, activity.siteId) || !findActive(state.factors, activity.factorId) || (activity.supplierId && !findActive(state.suppliers, activity.supplierId)))) errors.push(`Active activity ${activity.id} references an archived boundary, supplier, period, or factor.`);
    const result = calculateActivity(state, activity, { calculatedAt: activity.calculation?.calculatedAt || activity.updatedAt, allowArchivedReferences: true });
    if (!result.ok) errors.push(`Activity ${activity.id}: ${result.errors.join(" ")}`);
    if (verifyCalculations && result.ok && !activity.calculation) errors.push(`Activity ${activity.id} is missing its calculation snapshot.`);
    if (verifyCalculations && result.ok && activity.calculation) {
      const expected = result.value.calculation;
      if (!calculationMatches(activity.calculation, expected)) {
        errors.push(`Activity ${activity.id} has a calculation that does not match its frozen inputs.`);
      }
      if (JSON.stringify(activity.qualityFlags || []) !== JSON.stringify(result.value.qualityFlags)) errors.push(`Activity ${activity.id} has quality flags that do not match its disclosed inputs.`);
    }
  }
  const snapshotRevisions = new Set();
  for (const snapshot of state.reportSnapshots) {
    const period = find(state.periods, snapshot.periodId);
    const revisionKey = `${snapshot.periodId}:${snapshot.revision}`;
    if (!period) errors.push(`Report snapshot ${snapshot.id} references a missing period.`);
    if (snapshotRevisions.has(revisionKey)) errors.push(`Report snapshot revision ${revisionKey} is duplicated.`);
    snapshotRevisions.add(revisionKey);
    if (!Number.isInteger(Number(snapshot.revision)) || Number(snapshot.revision) < 1 || snapshot.status !== "Approved" || !validTimestamp(snapshot.createdAt)) errors.push(`Report snapshot ${snapshot.id} has invalid workflow metadata.`);
    if (!Array.isArray(snapshot.inventory) || !snapshot.totals || !snapshot.quality || !Array.isArray(snapshot.factorVersions)) errors.push(`Report snapshot ${snapshot.id} is incomplete.`);
    else {
      const boundary = snapshot.boundary;
      if (!boundary?.organization || !Array.isArray(boundary.entities) || !Array.isArray(boundary.sites) || !Array.isArray(boundary.suppliers)) {
        errors.push(`Report snapshot ${snapshot.id} is missing its frozen reporting boundary.`);
        continue;
      }
      if (boundary.organization.id !== snapshot.organizationId) errors.push(`Report snapshot ${snapshot.id} has an inconsistent frozen organization.`);
      if (!validDate(snapshot.periodStartDate) || !validDate(snapshot.periodEndDate) || snapshot.periodStartDate > snapshot.periodEndDate) errors.push(`Report snapshot ${snapshot.id} is missing its frozen period dates.`);
      const inventoryIds = new Set();
      const usedFactorIds = new Set();
      const usedEntityIds = new Set();
      const usedSiteIds = new Set();
      const usedSupplierIds = new Set();
      for (const row of snapshot.inventory) {
        const calc = row.calculation;
        if (!isSafeId(row.id) || inventoryIds.has(row.id)) errors.push(`Report snapshot ${snapshot.id} contains an invalid or duplicate activity ID.`);
        inventoryIds.add(row.id);
        for (const message of calculationIntegrityErrors(calc)) errors.push(`Report snapshot ${snapshot.id} activity ${row.id}: ${message}`);
        if (!calc) continue;
        usedFactorIds.add(calc.factorId);
        usedEntityIds.add(row.entityId);
        usedSiteIds.add(row.siteId);
        if (row.supplierId) usedSupplierIds.add(row.supplierId);
        if (row.periodId !== snapshot.periodId || calc.periodId !== snapshot.periodId || row.entityId !== calc.entityId || row.siteId !== calc.siteId || row.scope !== calc.scope || row.category !== calc.category || row.occurrenceDate !== calc.occurrenceDate || !near(row.quantity, calc.enteredQuantity) || row.unit !== calc.enteredUnit) errors.push(`Report snapshot ${snapshot.id} has activity inputs that disagree with frozen calculation ${row.id}.`);
        if (validDate(row.occurrenceDate) && (row.occurrenceDate < snapshot.periodStartDate || row.occurrenceDate > snapshot.periodEndDate)) errors.push(`Report snapshot ${snapshot.id} has out-of-period activity ${row.id}.`);
        const entity = find(boundary.entities, row.entityId);
        const site = find(boundary.sites, row.siteId);
        const supplier = row.supplierId ? find(boundary.suppliers, row.supplierId) : null;
        if (!entity || entity.organizationId !== snapshot.organizationId || !site || site.entityId !== row.entityId || (row.supplierId && (!supplier || supplier.organizationId !== snapshot.organizationId))) errors.push(`Report snapshot ${snapshot.id} has inconsistent frozen boundary provenance for ${row.id}.`);
        if (entity && !near(entity.ownershipPct, calc.ownershipPct)) errors.push(`Report snapshot ${snapshot.id} has inconsistent ownership provenance for ${row.id}.`);
        if (site && (site.gridRegion !== calc.siteGridRegion || (row.scope === "Scope 2" && isGridRegion(calc.factorGeography) && calc.factorGeography.toUpperCase() !== site.gridRegion.toUpperCase()))) errors.push(`Report snapshot ${snapshot.id} has inconsistent geography provenance for ${row.id}.`);
        const frozenFactor = snapshot.factorVersions.find((factor) => factor.id === calc.factorId);
        if (!factorSnapshotMatchesCalculation(frozenFactor, calc)) errors.push(`Report snapshot ${snapshot.id} is missing factor provenance for ${row.id}.`);
        const factor = find(state.factors, calc.factorId);
        if (!factor || !factorSnapshotMatchesCalculation(factor, calc)) errors.push(`Report snapshot ${snapshot.id} disagrees with immutable factor ${calc.factorId}.`);
        const qualityFactor = frozenFactor && "uncertaintyPct" in frozenFactor ? frozenFactor : factor;
        if (!qualityFactor || JSON.stringify(row.qualityFlags || []) !== JSON.stringify(computeQualityFlags(row, qualityFactor, supplier))) errors.push(`Report snapshot ${snapshot.id} has inconsistent quality disclosure for ${row.id}.`);
      }
      if (!exactIdInventory(boundary.entities, usedEntityIds) || !exactIdInventory(boundary.sites, usedSiteIds) || !exactIdInventory(boundary.suppliers, usedSupplierIds)) errors.push(`Report snapshot ${snapshot.id} frozen boundary is incomplete or contains unused records.`);
      if (snapshot.factorVersions.length !== usedFactorIds.size || snapshot.factorVersions.some((factor) => !usedFactorIds.has(factor.id))) errors.push(`Report snapshot ${snapshot.id} factor inventory is incomplete or contains unused versions.`);
      const expectedTotals = summarizeActivities(snapshot.inventory);
      if (!near(snapshot.totals.totalTonnesCo2e, expectedTotals.totalTonnesCo2e) || Object.keys(expectedTotals.byScope).some((scope) => !near(snapshot.totals.byScope?.[scope], expectedTotals.byScope[scope]))) errors.push(`Report snapshot ${snapshot.id} totals do not match its frozen inventory.`);
      if (JSON.stringify(snapshot.quality) !== JSON.stringify(qualitySummary(snapshot.inventory))) errors.push(`Report snapshot ${snapshot.id} quality summary does not match its frozen inventory.`);
    }
  }
  for (const review of state.reviews) {
    const period = find(state.periods, review.periodId);
    const actor = find(state.actors, review.actorId);
    const decisionValid = ["Submitted", "Changes requested", "Approved", "Attested"].includes(review.decision) || /^Reopened from (Approved|Attested)$/.test(String(review.decision || ""));
    if (!period || !actor || !decisionValid || !Number.isInteger(Number(review.revision)) || Number(review.revision) < 1 || Number(review.revision) > Number(period?.revision || 0) || !cleanText(review.notes, 6, 2000) || !validTimestamp(review.createdAt)) errors.push(`Review ${review.id} has invalid immutable history fields.`);
    if (["Changes requested"].includes(review.decision) || String(review.decision || "").startsWith("Reopened from ")) {
      if (Number(review.nextRevision) !== Number(review.revision) + 1) errors.push(`Review ${review.id} is missing its correction revision link.`);
    }
    if (["Approved", "Attested"].includes(review.decision)) {
      const snapshot = find(state.reportSnapshots, review.snapshotId);
      if (!snapshot || snapshot.periodId !== review.periodId || Number(snapshot.revision) !== Number(review.revision)) errors.push(`Review ${review.id} references an invalid frozen snapshot.`);
    }
  }
  for (const attestation of state.attestations) {
    const snapshot = state.reportSnapshots.find((row) => row.id === attestation.snapshotId);
    if (!snapshot || snapshot.periodId !== attestation.periodId || Number(snapshot.revision) !== Number(attestation.revision)) errors.push(`Attestation ${attestation.id} references an invalid snapshot.`);
    const review = state.reviews.find((row) => row.periodId === attestation.periodId && row.revision === attestation.revision && row.snapshotId === attestation.snapshotId && row.decision === "Attested" && row.actorId === attestation.actorId && row.createdAt === attestation.createdAt);
    if (!find(state.actors, attestation.actorId) || !review || !cleanText(attestation.actorName, 2, 200) || attestation.signerName !== attestation.actorName || !cleanText(attestation.signerName, 2, 200) || !cleanText(attestation.statement, 20, 2000) || !validTimestamp(attestation.createdAt)) errors.push(`Attestation ${attestation.id} has invalid immutable history fields.`);
  }
  for (const snapshot of state.reportSnapshots) {
    const submitted = state.reviews.find((row) => row.periodId === snapshot.periodId && Number(row.revision) === Number(snapshot.revision) && row.decision === "Submitted" && row.createdAt <= snapshot.createdAt);
    const approved = state.reviews.find((row) => row.periodId === snapshot.periodId && Number(row.revision) === Number(snapshot.revision) && row.decision === "Approved" && row.snapshotId === snapshot.id && row.createdAt === snapshot.createdAt);
    if (!submitted || !approved) errors.push(`Report snapshot ${snapshot.id} is missing its submission or approval history.`);
  }
  for (const period of state.periods) {
    for (let revision = 2; revision <= Number(period.revision); revision += 1) {
      if (!state.reviews.some((row) => row.periodId === period.id && Number(row.nextRevision) === revision && Number(row.revision) === revision - 1 && (row.decision === "Changes requested" || String(row.decision).startsWith("Reopened from ")))) errors.push(`Period ${period.id} is missing the transition into revision ${revision}.`);
    }
    const submitted = state.reviews.some((row) => row.periodId === period.id && Number(row.revision) === Number(period.revision) && row.decision === "Submitted");
    const currentSnapshot = state.reportSnapshots.find((row) => row.periodId === period.id && Number(row.revision) === Number(period.revision));
    if (["Submitted", "Approved", "Attested"].includes(period.status) && !submitted) errors.push(`Period ${period.id} is missing submission history for its current revision.`);
    if (["Approved", "Attested"].includes(period.status) && !currentSnapshot) errors.push(`Period ${period.id} is missing a frozen snapshot for its current terminal revision.`);
    if (period.status === "Attested" && !state.attestations.some((row) => row.periodId === period.id && Number(row.revision) === Number(period.revision) && row.snapshotId === currentSnapshot?.id)) errors.push(`Period ${period.id} is missing attestation history for its current revision.`);
    if (period.status === "Correction" && Number(period.revision) < 2) errors.push(`Correction period ${period.id} must follow a prior reviewed revision.`);
  }
  for (const record of state.recalculations) {
    const oldPeriodId = record.oldPeriodId || record.oldCalculation?.periodId;
    const newPeriodId = record.newPeriodId || record.newCalculation?.periodId;
    const oldPeriod = find(state.periods, oldPeriodId);
    const newPeriod = find(state.periods, newPeriodId);
    const oldRevision = Number(record.oldPeriodRevision ?? record.periodRevision);
    const newRevision = Number(record.newPeriodRevision ?? record.periodRevision);
    if (!find(state.activities, record.activityId) || !oldPeriod || !newPeriod || record.oldCalculation?.periodId !== oldPeriodId || record.newCalculation?.periodId !== newPeriodId || record.periodId !== newPeriodId || Number(record.periodRevision) !== newRevision || !find(state.actors, record.actorId) || !Number.isInteger(oldRevision) || oldRevision < 1 || oldRevision > Number(oldPeriod?.revision || 0) || !Number.isInteger(newRevision) || newRevision < 1 || newRevision > Number(newPeriod?.revision || 0) || !cleanText(record.reason, 8, 1000) || !validTimestamp(record.createdAt)) errors.push(`Recalculation ${record.id} has invalid immutable history fields.`);
    for (const calculation of [record.oldCalculation, record.newCalculation]) {
      for (const message of calculationIntegrityErrors(calculation)) errors.push(`Recalculation ${record.id}: ${message}`);
    }
  }
  for (const event of state.audit) if (!find(state.actors, event.actorId) || !APP_CONFIG.roles.includes(event.actorRole) || !cleanText(event.action, 3, 200) || !cleanText(event.resourceType, 2, 200) || !cleanText(event.resourceId, 2, 200) || !cleanText(event.summary, 3, 2000) || !validTimestamp(event.createdAt)) errors.push(`Audit event ${event.id} has invalid immutable history fields.`);
  return { ok: errors.length === 0, errors, state };
}

export function calculateActivity(db, raw, { calculatedAt = new Date().toISOString(), allowArchivedReferences = false } = {}) {
  const errors = [];
  const period = find(db.periods, raw.periodId);
  const entity = find(db.entities, raw.entityId);
  const site = find(db.sites, raw.siteId);
  const supplier = raw.supplierId ? find(db.suppliers, raw.supplierId) : null;
  const factor = find(db.factors, raw.factorId);
  const quantity = numberValue(raw.quantity);

  if (!period || (!allowArchivedReferences && period.archivedAt)) errors.push("An active reporting period is required.");
  if (!entity || (!allowArchivedReferences && entity.archivedAt)) errors.push("An active legal entity is required.");
  if (!site || (!allowArchivedReferences && site.archivedAt)) errors.push("An active site is required.");
  if (site && entity && site.entityId !== entity.id) errors.push("The site does not belong to the selected legal entity.");
  const organization = entity ? find(db.organizations, entity.organizationId) : null;
  if (!organization || (!allowArchivedReferences && organization.archivedAt)) errors.push("An active organization boundary is required.");
  if (period && organization && period.organizationId !== organization.id) errors.push("The legal entity is outside the reporting-period organization.");
  if (raw.supplierId && (!supplier || (!allowArchivedReferences && supplier.archivedAt))) errors.push("Linked supplier must exist and be active.");
  if (supplier && period && supplier.organizationId !== period.organizationId) errors.push("The supplier is outside the reporting-period organization.");
  if (!validDate(raw.occurrenceDate)) errors.push("Activity date must be a valid ISO date.");
  if (period && validDate(raw.occurrenceDate) && (raw.occurrenceDate < period.startDate || raw.occurrenceDate > period.endDate)) errors.push("Activity date must fall inside the reporting period.");
  if (!Number.isFinite(quantity) || quantity <= 0) errors.push("Quantity must be greater than zero.");
  if (!allUnits.has(raw.unit)) errors.push("Entered unit is not supported.");
  if (!factor || (!allowArchivedReferences && factor.archivedAt) || factor.status !== "Published") errors.push("A published, active emission factor is required.");
  if (!SCOPE_CATEGORIES[raw.scope]?.includes(raw.category)) errors.push("Category is not valid for the selected scope.");
  if (factor && (factor.scope !== raw.scope || factor.category !== raw.category)) errors.push("Emission factor scope and category must match the activity.");
  if (factor && validDate(raw.occurrenceDate) && (raw.occurrenceDate < factor.validFrom || raw.occurrenceDate > factor.validTo)) errors.push("Emission factor is not valid on the activity date.");
  if (factor && site && raw.scope === "Scope 2" && isGridRegion(factor.geography) && factor.geography.toUpperCase() !== site.gridRegion.toUpperCase()) errors.push("Grid-specific Scope 2 factor geography must match the site's grid region.");
  const conversion = factor ? unitConversion(raw.unit, factor.activityUnit) : null;
  if (factor && conversion === null) errors.push(`Unit ${raw.unit || "(missing)"} is incompatible with factor unit ${factor.activityUnit}.`);
  if (errors.length) return fail(errors);

  const normalizedQuantity = round(quantity * conversion, 10);
  const grossKgCo2e = round(normalizedQuantity * Number(factor.kgCo2ePerUnit), 10);
  const ownershipMultiplier = Number(entity.ownershipPct) / 100;
  const allocatedKgCo2e = round(grossKgCo2e * ownershipMultiplier, 10);
  const tonnesCo2e = round(allocatedKgCo2e / 1000, 10);
  const calculation = {
    periodId: period.id,
    entityId: entity.id,
    siteId: site.id,
    siteGridRegion: site.gridRegion,
    occurrenceDate: raw.occurrenceDate,
    scope: raw.scope,
    category: raw.category,
    enteredQuantity: quantity,
    enteredUnit: raw.unit,
    normalizedQuantity,
    normalizedUnit: factor.activityUnit,
    conversionMultiplier: conversion,
    factorId: factor.id,
    factorFamilyId: factor.familyId,
    factorVersion: factor.version,
    factorName: factor.name,
    factorKgCo2ePerUnit: Number(factor.kgCo2ePerUnit),
    factorUnit: factor.factorUnit,
    factorSource: factor.source,
    factorGeography: factor.geography,
    factorValidFrom: factor.validFrom,
    factorValidTo: factor.validTo,
    ownershipPct: Number(entity.ownershipPct),
    grossKgCo2e,
    allocatedKgCo2e,
    tonnesCo2e,
    formula: `${quantity} ${raw.unit} × ${conversion} ${factor.activityUnit}/${raw.unit} × ${factor.kgCo2ePerUnit} kg CO2e/${factor.activityUnit} × ${entity.ownershipPct}% ownership ÷ 1000`,
    calculatedAt
  };
  return ok({ calculation, qualityFlags: computeQualityFlags(raw, factor, supplier) });
}

export function unitConversion(from, to) {
  for (const units of Object.values(unitGroups)) {
    if (units[from] && units[to]) return round(units[from] / units[to], 12);
  }
  return null;
}

export function compatibleFactors(db, raw) {
  const site = find(db.sites, raw.siteId);
  const entity = find(db.entities, raw.entityId);
  const period = find(db.periods, raw.periodId);
  const date = validDate(raw.occurrenceDate) ? raw.occurrenceDate : null;
  if ((raw.siteId && (!site || site.archivedAt)) || (raw.entityId && (!entity || entity.archivedAt)) || (raw.periodId && (!period || period.archivedAt))) return [];
  if (site && entity && site.entityId !== entity.id) return [];
  if (period && entity && period.organizationId !== entity.organizationId) return [];
  if (period && date && (date < period.startDate || date > period.endDate)) return [];
  return db.factors
    .filter((factor) => factor.status === "Published" && !factor.archivedAt)
    .filter((factor) => factor.scope === raw.scope && factor.category === raw.category)
    .filter((factor) => !date || (date >= factor.validFrom && date <= factor.validTo))
    .filter((factor) => !raw.unit || unitConversion(raw.unit, factor.activityUnit) !== null)
    .filter((factor) => raw.scope !== "Scope 2" || !site || !isGridRegion(factor.geography) || factor.geography.toUpperCase() === site.gridRegion.toUpperCase())
    .sort((left, right) => Number(right.version) - Number(left.version) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
}

export function computeQualityFlags(activity, factor, supplier) {
  const flags = [];
  if (!String(activity.evidenceRef || "").trim()) flags.push(flag("MISSING_EVIDENCE", "High", "No evidence reference is attached."));
  if (activity.estimated) flags.push(flag("ESTIMATED_ACTIVITY", "High", "Activity quantity is explicitly estimated."));
  if (activity.quality === "Low") flags.push(flag("LOW_DATA_QUALITY", "High", "Source data is marked low quality."));
  if (["Estimate", "Industry-average"].includes(activity.dataSource)) flags.push(flag("SECONDARY_DATA", "Medium", `Activity uses ${activity.dataSource.toLowerCase()} data.`));
  if (Number(factor?.uncertaintyPct) > 20) flags.push(flag("HIGH_FACTOR_UNCERTAINTY", "Medium", `Factor uncertainty is ${factor.uncertaintyPct}%.`));
  if (activity.scope === "Scope 3" && !supplier) flags.push(flag("MISSING_SUPPLIER", "Medium", "Scope 3 activity has no linked supplier."));
  return flags;
}

export function createEntity(db, key, input, actor) {
  const config = getCollectionConfig(key);
  if (!config) return fail(["Collection is not supported."], 404);
  const now = new Date().toISOString();
  const values = sanitizeFields(config, input);
  const validation = validateEntityInput(db, key, values, null);
  if (!validation.ok) return validation;
  const row = { id: makeId(config.prefix), ...values, ...defaultsFor(key), archivedAt: null, createdAt: now, updatedAt: now };
  if (key === "activities") {
    const calculation = calculateActivity(db, row, { calculatedAt: now });
    if (!calculation.ok) return calculation;
    Object.assign(row, calculation.value);
  }
  db[key].push(row);
  addAudit(db, actor, `${key}.created`, singularResource(key), row.id, `Created ${displayValue(config, row)}.`);
  return ok(row, 201);
}

export function updateEntity(db, key, id, input, actor) {
  const config = getCollectionConfig(key);
  const row = config ? db[key].find((item) => item.id === id) : null;
  if (!config || !row) return fail([`${config?.singular || "Record"} was not found.`], 404);
  if (row.archivedAt) return fail(["Archived records must be restored before editing."], 409);
  if (key === "factors" && row.status === "Published") return fail(["Published factor versions are immutable; create a new version instead."], 409);
  if (key === "activities") {
    const period = find(db.periods, row.periodId);
    if (!editableStatuses.has(period?.status)) return fail(["Activities in submitted, approved, or attested periods are frozen."], 409);
  }
  if (key === "periods" && !editableStatuses.has(row.status)) return fail(["Submitted, approved, and attested periods are frozen; use a correction workflow."], 409);
  const sanitized = sanitizeFields(config, input);
  if (key === "entities") {
    const sensitive = ["organizationId", "ownershipPct"].some((field) => field in input && sanitized[field] !== row[field]);
    if (sensitive && db.activities.some((item) => item.entityId === row.id)) return fail(["Organization and ownership allocation are versioned once an entity is used; create a new entity and move editable activity with a reason."], 409);
  }
  if (key === "sites") {
    const sensitive = ["entityId", "gridRegion"].some((field) => field in input && sanitized[field] !== row[field]);
    if (sensitive && db.activities.some((item) => item.siteId === row.id)) return fail(["Entity and grid region are versioned once a site is used; create a new site and move editable activity with a reason."], 409);
  }
  if (key === "suppliers" && "organizationId" in input && sanitized.organizationId !== row.organizationId && db.activities.some((item) => item.supplierId === row.id)) return fail(["Supplier organization is versioned once used by activity records."], 409);
  if (key === "periods" && "organizationId" in input && sanitized.organizationId !== row.organizationId && db.activities.some((item) => item.periodId === row.id)) return fail(["Reporting-period organization cannot change after activity has been recorded."], 409);
  const calculationFields = ["periodId", "entityId", "siteId", "scope", "category", "quantity", "unit", "occurrenceDate", "factorId"];
  const calculationChanged = key === "activities" && calculationFields.some((field) => field in sanitized && sanitized[field] !== row[field]);
  const changeReason = calculationChanged ? cleanText(input.changeReason, 8, 1000) : "";
  if (calculationChanged && !changeReason) return fail(["Calculation input changes require a reason of at least 8 characters."]);
  const values = { ...row, ...sanitized };
  const validation = validateEntityInput(db, key, values, row);
  if (!validation.ok) return validation;
  const now = new Date().toISOString();
  const oldCalculation = key === "activities" ? clone(row.calculation) : null;
  Object.assign(row, sanitized, { updatedAt: now });
  if (key === "activities") {
    if (calculationChanged) {
      const calculation = calculateActivity(db, row, { calculatedAt: now });
      if (!calculation.ok) return calculation;
      Object.assign(row, calculation.value);
      const oldPeriod = find(db.periods, oldCalculation.periodId);
      const period = find(db.periods, row.periodId);
      db.recalculations.push({ id: makeId("recalc"), activityId: row.id, periodId: period.id, periodRevision: period.revision, oldPeriodId: oldPeriod.id, oldPeriodRevision: oldPeriod.revision, newPeriodId: period.id, newPeriodRevision: period.revision, oldCalculation, newCalculation: clone(row.calculation), reason: changeReason, actorId: actor.id, createdAt: now });
    } else {
      const factor = find(db.factors, row.factorId);
      const supplier = row.supplierId ? find(db.suppliers, row.supplierId) : null;
      row.qualityFlags = computeQualityFlags(row, factor, supplier);
    }
  }
  addAudit(db, actor, calculationChanged ? "activity.updated_and_recalculated" : `${key}.updated`, singularResource(key), row.id, calculationChanged ? `Updated ${displayValue(config, row)} and retained old/new calculation snapshots: ${changeReason}` : `Updated ${displayValue(config, row)}.`);
  return ok(row);
}

export function archiveEntity(db, key, id, actor) {
  const config = getCollectionConfig(key);
  const row = config ? db[key].find((item) => item.id === id) : null;
  if (!row) return fail([`${config?.singular || "Record"} was not found.`], 404);
  if (row.archivedAt) return fail(["Record is already archived."], 409);
  const blockers = archiveBlockers(db, key, row);
  if (blockers.length) return fail(blockers, 409);
  if (key === "activities") {
    const period = find(db.periods, row.periodId);
    if (!editableStatuses.has(period?.status)) return fail(["Activities in submitted, approved, or attested periods are frozen."], 409);
  }
  row.archivedAt = new Date().toISOString();
  row.updatedAt = row.archivedAt;
  addAudit(db, actor, `${key}.archived`, singularResource(key), row.id, `Archived ${displayValue(config, row)}.`);
  return ok(row);
}

export function restoreEntity(db, key, id, actor) {
  const config = getCollectionConfig(key);
  const row = config ? db[key].find((item) => item.id === id) : null;
  if (!row) return fail([`${config?.singular || "Record"} was not found.`], 404);
  if (!row.archivedAt) return fail(["Record is not archived."], 409);
  if (key === "activities" && !editableStatuses.has(find(db.periods, row.periodId)?.status)) return fail(["Activities in submitted, approved, or attested periods are frozen."], 409);
  const parentErrors = activeParentErrors(db, key, row);
  if (parentErrors.length) return fail(parentErrors, 409);
  row.archivedAt = null;
  row.updatedAt = new Date().toISOString();
  addAudit(db, actor, `${key}.restored`, singularResource(key), row.id, `Restored ${displayValue(config, row)}.`);
  return ok(row);
}

export function publishFactor(db, payload, actor) {
  const factor = find(db.factors, payload.id);
  if (!factor || factor.archivedAt) return fail(["Factor version was not found."], 404);
  if (factor.status === "Published") return fail(["Factor version is already published."], 409);
  const duplicate = db.factors.find((row) => row.id !== factor.id && row.familyId === factor.familyId && Number(row.version) === Number(factor.version));
  if (duplicate) return fail(["Factor family version must be unique."], 409);
  factor.status = "Published";
  factor.publishedAt = new Date().toISOString();
  factor.updatedAt = factor.publishedAt;
  addAudit(db, actor, "factor.published", "factor", factor.id, `Published ${factor.name} v${factor.version}; this version is now immutable.`);
  return ok(factor);
}

export function recalculateActivity(db, payload, actor) {
  const activity = find(db.activities, payload.id);
  if (!activity || activity.archivedAt) return fail(["Activity record was not found."], 404);
  const period = find(db.periods, activity.periodId);
  if (!editableStatuses.has(period?.status)) return fail(["Approved, attested, and submitted inventories cannot be recalculated."], 409);
  const reason = cleanText(payload.reason, 8, 1000);
  if (!reason) return fail(["A recalculation reason of at least 8 characters is required."]);
  const factorId = String(payload.factorId || activity.factorId);
  const candidate = { ...activity, factorId };
  const now = new Date().toISOString();
  const result = calculateActivity(db, candidate, { calculatedAt: now });
  if (!result.ok) return result;
  const oldCalculation = clone(activity.calculation);
  activity.factorId = factorId;
  Object.assign(activity, result.value, { updatedAt: now });
  const record = { id: makeId("recalc"), activityId: activity.id, periodId: period.id, periodRevision: period.revision, oldPeriodId: period.id, oldPeriodRevision: period.revision, newPeriodId: period.id, newPeriodRevision: period.revision, oldCalculation, newCalculation: clone(activity.calculation), reason, actorId: actor.id, createdAt: now };
  db.recalculations.push(record);
  addAudit(db, actor, "activity.recalculated", "activity", activity.id, `Recalculated with ${activity.calculation.factorName} v${activity.calculation.factorVersion}: ${reason}`);
  return ok({ activity, recalculation: record });
}

export function transitionPeriod(db, action, payload, actor) {
  const period = find(db.periods, payload.id);
  if (!period || period.archivedAt) return fail(["Reporting period was not found."], 404);
  const now = new Date().toISOString();
  const note = cleanText(payload.note || payload.reason, 6, 2000);
  const inventory = db.activities.filter((row) => row.periodId === period.id && !row.archivedAt);

  if (action === "submit") {
    if (!editableStatuses.has(period.status)) return fail(["Only draft or correction periods can be submitted."], 409);
    if (!inventory.length) return fail(["At least one active activity is required before submission."], 409);
    if (!String(period.methodology || "").trim()) return fail(["Methodology notes are required before submission."]);
    if (!note) return fail(["A submission note of at least 6 characters is required."]);
    period.status = "Submitted";
    period.submittedAt = now;
    period.updatedAt = now;
    db.reviews.push(reviewRecord(period, "Submitted", note, actor, now));
    addAudit(db, actor, "period.submitted", "period", period.id, `Submitted ${period.label} revision ${period.revision}: ${note}`);
    return ok(period);
  }

  if (action === "request-changes") {
    if (period.status !== "Submitted") return fail(["Changes can be requested only from a submitted period."], 409);
    if (!note) return fail(["Correction instructions of at least 6 characters are required."]);
    const reviewedRevision = period.revision;
    period.status = "Correction";
    period.revision += 1;
    period.submittedAt = null;
    period.approvedAt = null;
    period.attestedAt = null;
    period.updatedAt = now;
    db.reviews.push({ ...reviewRecord(period, "Changes requested", note, actor, now), revision: reviewedRevision, nextRevision: period.revision });
    addAudit(db, actor, "period.changes_requested", "period", period.id, `Opened revision ${period.revision}: ${note}`);
    return ok(period);
  }

  if (action === "approve") {
    if (period.status !== "Submitted") return fail(["Only a submitted period can be approved."], 409);
    if (!note) return fail(["An approval note of at least 6 characters is required."]);
    const snapshot = makeReportSnapshot(db, period, now);
    period.status = "Approved";
    period.approvedAt = now;
    period.attestedAt = null;
    period.updatedAt = now;
    db.reportSnapshots.push(snapshot);
    db.reviews.push({ ...reviewRecord(period, "Approved", note, actor, now), snapshotId: snapshot.id });
    addAudit(db, actor, "period.approved", "period", period.id, `Approved immutable snapshot ${snapshot.id} for revision ${period.revision}: ${note}`);
    return ok({ period, snapshot });
  }

  if (action === "attest") {
    if (period.status !== "Approved") return fail(["Only an approved report can be attested."], 409);
    const signerName = cleanText(payload.signerName, 2, 200);
    const statement = cleanText(payload.statement, 20, 2000);
    if (!signerName || !statement) return fail(["Signer name and an attestation statement of at least 20 characters are required."]);
    if (signerName !== actor.name) return fail(["Signer name must exactly match the authenticated actor name."]);
    const snapshot = latestSnapshot(db, period);
    if (!snapshot || snapshot.revision !== period.revision) return fail(["Approved report snapshot for the current revision is missing."], 409);
    const attestation = { id: makeId("att"), periodId: period.id, revision: period.revision, snapshotId: snapshot.id, signerName, actorName: actor.name, statement, actorId: actor.id, createdAt: now };
    db.attestations.push(attestation);
    period.status = "Attested";
    period.attestedAt = now;
    period.updatedAt = now;
    db.reviews.push({ ...reviewRecord(period, "Attested", `${signerName}: ${statement}`, actor, now), snapshotId: snapshot.id });
    addAudit(db, actor, "period.attested", "period", period.id, `Attested immutable snapshot ${snapshot.id} as ${signerName}.`);
    return ok({ period, attestation });
  }

  if (action === "reopen") {
    if (!immutablePeriodStatuses.has(period.status) || period.status === "Submitted") return fail(["Only approved or attested periods can be reopened through correction."], 409);
    if (!note) return fail(["A correction reason of at least 6 characters is required."]);
    const priorStatus = period.status;
    const priorRevision = period.revision;
    period.status = "Correction";
    period.revision += 1;
    period.submittedAt = null;
    period.approvedAt = null;
    period.attestedAt = null;
    period.updatedAt = now;
    db.reviews.push({ ...reviewRecord(period, `Reopened from ${priorStatus}`, note, actor, now), revision: priorRevision, nextRevision: period.revision });
    addAudit(db, actor, "period.reopened", "period", period.id, `Reopened ${priorStatus.toLowerCase()} report as revision ${period.revision}: ${note}`);
    return ok(period);
  }
  return fail(["Period action is not supported."], 404);
}

export function updateWorkspace(db, input, actor) {
  const name = cleanText(input.name, 2, 200);
  const reportingCurrency = cleanText(input.reportingCurrency, 3, 3)?.toUpperCase();
  const qualityPolicy = cleanText(input.qualityPolicy, 10, 2000);
  const proxies = Array.isArray(input.trustedProxyAddresses) ? [...new Set(input.trustedProxyAddresses.map((v) => String(v).trim()).filter(validProxyAddress))] : null;
  const errors = [];
  if (!name) errors.push("Workspace name is required.");
  if (!/^[A-Z]{3}$/.test(reportingCurrency || "")) errors.push("Reporting currency must be a three-letter code.");
  if (!qualityPolicy) errors.push("Quality policy must be at least 10 characters.");
  if (!proxies?.length) errors.push("At least one valid trusted proxy address is required.");
  if (errors.length) return fail(errors);
  Object.assign(db.workspace, { name, reportingCurrency, qualityPolicy, trustedProxyAddresses: proxies, revision: Number(db.workspace.revision || 0) + 1, updatedAt: new Date().toISOString() });
  addAudit(db, actor, "workspace.updated", "workspace", db.workspace.id, `Updated workspace settings to revision ${db.workspace.revision}.`);
  return ok(db.workspace);
}

export function shapeState(db) {
  const state = normalizeState(db);
  return { ...state, config: publicConfig(), analytics: buildAnalytics(state) };
}

export function buildAnalytics(db) {
  const periods = db.periods.filter((row) => !row.archivedAt).sort((a, b) => b.endDate.localeCompare(a.endDate));
  const periodSummaries = periods.map((period) => inventorySummary(db, period.id));
  const currentPeriod = periods.find((row) => ["Draft", "Correction", "Submitted"].includes(row.status)) || periods[0] || null;
  const current = currentPeriod ? inventorySummary(db, currentPeriod.id) : emptySummary();
  const activities = currentPeriod ? activeActivities(db, currentPeriod.id) : [];
  const scopes = breakdown(activities, (row) => row.scope);
  const categories = breakdown(activities, (row) => row.category);
  const suppliers = breakdown(activities, (row) => find(db.suppliers, row.supplierId)?.name || "Unassigned supplier");
  const sites = breakdown(activities, (row) => find(db.sites, row.siteId)?.name || "Unknown site");
  const entities = breakdown(activities, (row) => find(db.entities, row.entityId)?.name || "Unknown entity");
  const factors = breakdown(activities, (row) => `${row.calculation?.factorName || "Unknown factor"} v${row.calculation?.factorVersion || "?"}`);
  const periodTrend = [...periodSummaries].reverse().map((row) => ({ label: row.label, tonnesCo2e: row.totalTonnesCo2e, records: row.activityCount, status: row.status, revision: row.revision }));
  const targets = db.targets.map((target) => {
    const organizationPeriods = periods.filter((period) => period.organizationId === target.organizationId);
    const targetCurrentPeriod = organizationPeriods.find((period) => ["Draft", "Correction", "Submitted"].includes(period.status)) || organizationPeriods[0] || null;
    return targetProgress(db, target, targetCurrentPeriod);
  });
  return {
    currentPeriodId: currentPeriod?.id || null,
    current,
    periodSummaries,
    scopes,
    categories,
    suppliers,
    sites,
    entities,
    factors,
    periodTrend,
    targets,
    recentAudit: [...db.audit].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8)
  };
}

export function exportSnapshot(db) {
  const state = normalizeState(db);
  return {
    product: APP_CONFIG.slug,
    schemaVersion: APP_CONFIG.schemaVersion,
    exportedAt: new Date().toISOString(),
    integrity: { algorithm: "SHA-256", digest: stateDigest(state) },
    state
  };
}

export function exportReport(db, periodId) {
  const period = find(db.periods, periodId);
  if (!period) return null;
  const snapshots = db.reportSnapshots.filter((row) => row.periodId === period.id).sort(snapshotOrder);
  const snapshot = snapshots[0] || null;
  const currentSnapshot = snapshot && ["Approved", "Attested"].includes(period.status) && Number(snapshot.revision) === Number(period.revision) ? snapshot : null;
  const current = inventorySummary(db, period.id);
  const liveInventory = activeActivities(db, period.id).map((row) => clone(row));
  const resourceIds = new Set([period.id, ...db.activities.filter((row) => row.periodId === period.id).map((row) => row.id), ...snapshots.map((row) => row.id)]);
  for (const row of db.recalculations) if (historyBelongsToPeriod(row, period.id)) {
    resourceIds.add(row.id);
    resourceIds.add(row.activityId);
  }
  for (const rows of [db.reviews, db.attestations]) for (const row of rows) if (historyBelongsToPeriod(row, period.id)) resourceIds.add(row.id);
  return {
    product: APP_CONFIG.slug,
    exportedAt: new Date().toISOString(),
    workspace: { id: db.workspace.id, name: db.workspace.name },
    period: clone(period),
    inventory: currentSnapshot ? clone(currentSnapshot) : { ...current, status: "live-unapproved", workflowStatus: current.status, inventory: liveInventory, boundary: frozenBoundary(db, liveInventory, period.organizationId), factorVersions: frozenFactorVersions(db, liveInventory) },
    frozenSnapshots: snapshots.map((row) => clone(row)),
    recalculations: historyForPeriod(db.recalculations, period.id),
    reviews: historyForPeriod(db.reviews, period.id),
    attestations: historyForPeriod(db.attestations, period.id),
    audit: db.audit.filter((row) => resourceIds.has(row.resourceId)).map((row) => clone(row)).sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)),
    warning: currentSnapshot ? "Frozen approved report snapshot for the current revision." : snapshots.length ? "Live working inventory for an open correction; prior frozen snapshots remain in frozenSnapshots." : "Live working inventory; not approved or attested."
  };
}

export function importSnapshot(db, body, actor) {
  if (body?.confirmation !== "RESTORE ESGSTUFF") return fail(["Restore confirmation must exactly match RESTORE ESGSTUFF."], 400);
  const envelope = body?.snapshot;
  if (!envelope || envelope.product !== APP_CONFIG.slug || envelope.schemaVersion !== APP_CONFIG.schemaVersion || !envelope.state) return fail(["Backup envelope is not a compatible ESGStuff export."], 400);
  if (!validTimestamp(envelope.exportedAt) || envelope.integrity?.algorithm !== "SHA-256" || !/^[a-f0-9]{64}$/.test(String(envelope.integrity?.digest || "")) || envelope.integrity.digest !== stateDigest(envelope.state)) return fail(["Backup integrity digest does not match the exported state."], 400);
  const validation = validateState(envelope.state);
  if (!validation.ok) return fail(validation.errors.slice(0, 30), 400);
  const restored = validation.state;
  const now = new Date().toISOString();
  const restoreActor = restored.actors.find((row) => row.id === actor.id && row.role === "admin" && row.active && !row.archivedAt);
  if (!restoreActor) return fail(["Backup must retain the active administrator performing the restore."], 409);
  restored.audit.push(auditRecord(makeId("aud"), restoreActor.id, restoreActor.role, "workspace.restored", "workspace", restored.workspace.id, `Restored complete backup exported at ${String(envelope.exportedAt || "unknown time")}.`, now));
  for (const key of Object.keys(db)) delete db[key];
  Object.assign(db, restored);
  return ok({ restoredAt: now, workspace: clone(db.workspace), counts: Object.fromEntries(collectionNames.map((key) => [key, db[key].length])) });
}

export function activitiesToCsv(db, periodId = "") {
  const rows = db.activities.filter((row) => !row.archivedAt && (!periodId || row.periodId === periodId)).sort((left, right) => {
    const leftPeriod = find(db.periods, left.periodId);
    const rightPeriod = find(db.periods, right.periodId);
    return String(leftPeriod?.startDate || "").localeCompare(String(rightPeriod?.startDate || "")) || left.occurrenceDate.localeCompare(right.occurrenceDate) || left.id.localeCompare(right.id);
  }).map((row) => ({
    id: row.id,
    periodId: row.periodId,
    periodLabel: find(db.periods, row.periodId)?.label || row.periodId,
    organizationId: find(db.periods, row.periodId)?.organizationId || "",
    entityId: row.entityId,
    entityName: find(db.entities, row.entityId)?.name || row.entityId,
    siteId: row.siteId,
    siteName: find(db.sites, row.siteId)?.name || row.siteId,
    siteGridRegion: row.calculation?.siteGridRegion || "",
    supplierId: row.supplierId || "",
    supplierName: find(db.suppliers, row.supplierId)?.name || "",
    scope: row.scope,
    category: row.category,
    description: row.description,
    occurrenceDate: row.occurrenceDate,
    quantity: row.quantity,
    unit: row.unit,
    normalizedQuantity: row.calculation?.normalizedQuantity,
    normalizedUnit: row.calculation?.normalizedUnit,
    conversionMultiplier: row.calculation?.conversionMultiplier,
    factorId: row.calculation?.factorId,
    factorFamilyId: row.calculation?.factorFamilyId,
    factorName: row.calculation?.factorName,
    factorVersion: row.calculation?.factorVersion,
    factorSource: row.calculation?.factorSource,
    factorGeography: row.calculation?.factorGeography,
    factorValidFrom: row.calculation?.factorValidFrom,
    factorValidTo: row.calculation?.factorValidTo,
    kgCo2ePerUnit: row.calculation?.factorKgCo2ePerUnit,
    factorUnit: row.calculation?.factorUnit,
    grossKgCo2e: row.calculation?.grossKgCo2e,
    ownershipPct: row.calculation?.ownershipPct,
    allocatedKgCo2e: row.calculation?.allocatedKgCo2e,
    tonnesCo2e: row.calculation?.tonnesCo2e,
    formula: row.calculation?.formula,
    calculatedAt: row.calculation?.calculatedAt,
    evidenceRef: row.evidenceRef,
    evidenceNote: row.evidenceNote,
    dataSource: row.dataSource,
    quality: row.quality,
    estimated: row.estimated,
    qualityFlags: row.qualityFlags.map((item) => item.code).join("|")
  }));
  return toCsv(rows);
}

export function toCsv(rows) {
  if (!rows.length) return "\n";
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const line = (values) => values.map(csvCell).join(",");
  return `${line(headers)}\n${rows.map((row) => line(headers.map((key) => row[key]))).join("\n")}\n`;
}

function validateEntityInput(db, key, values, existing) {
  const config = getCollectionConfig(key);
  const errors = validateFields(config, values);
  if (key === "actors") {
    if (!APP_CONFIG.roles.includes(values.role)) errors.push("Actor role is invalid.");
    const duplicate = db.actors.find((row) => row.id !== existing?.id && row.email.toLowerCase() === String(values.email).toLowerCase());
    if (duplicate) errors.push("Actor email must be unique.");
    if (existing?.role === "admin" && existing.active && (!values.active || values.role !== "admin")) {
      const otherAdmin = db.actors.some((row) => row.id !== existing.id && row.role === "admin" && row.active && !row.archivedAt);
      if (!otherAdmin) errors.push("At least one active administrator is required.");
    }
  }
  if (key === "organizations" && db.organizations.some((row) => row.id !== existing?.id && row.name.toLowerCase() === String(values.name).toLowerCase())) errors.push("Organization name must be unique.");
  if (key === "entities" && !findActive(db.organizations, values.organizationId)) errors.push("Active organization is required.");
  if (key === "entities" && db.entities.some((row) => row.id !== existing?.id && row.organizationId === values.organizationId && row.identifier.toLowerCase() === String(values.identifier).toLowerCase())) errors.push("Entity identifier must be unique within the organization.");
  if (key === "sites" && !findActive(db.entities, values.entityId)) errors.push("Active legal entity is required.");
  if (key === "sites" && db.sites.some((row) => row.id !== existing?.id && row.entityId === values.entityId && row.name.toLowerCase() === String(values.name).toLowerCase())) errors.push("Site name must be unique within the legal entity.");
  if (key === "suppliers" && !findActive(db.organizations, values.organizationId)) errors.push("Active organization is required.");
  if (key === "suppliers" && db.suppliers.some((row) => row.id !== existing?.id && row.organizationId === values.organizationId && row.externalId.toLowerCase() === String(values.externalId).toLowerCase())) errors.push("Supplier ID must be unique within the organization.");
  if (key === "periods") {
    if (!findActive(db.organizations, values.organizationId)) errors.push("Active organization is required.");
    if (values.startDate > values.endDate) errors.push("Period start date cannot follow end date.");
    const overlap = db.periods.find((row) => row.id !== existing?.id && !row.archivedAt && row.organizationId === values.organizationId && values.startDate <= row.endDate && values.endDate >= row.startDate);
    if (overlap) errors.push(`Reporting period overlaps ${overlap.label}.`);
    if (db.periods.some((row) => row.id !== existing?.id && row.organizationId === values.organizationId && row.label.toLowerCase() === String(values.label).toLowerCase())) errors.push("Reporting period label must be unique within the organization.");
    if (existing) {
      const outOfRange = db.activities.find((row) => row.periodId === existing.id && (row.occurrenceDate < values.startDate || row.occurrenceDate > values.endDate));
      if (outOfRange) errors.push("New period dates would exclude existing activity records.");
    }
  }
  if (key === "factors") {
    if (!isSafeId(values.familyId)) errors.push("Factor family ID must use letters, numbers, hyphens, or underscores.");
    if (!Number.isInteger(Number(values.version))) errors.push("Factor version must be a whole number.");
    if (!SCOPE_CATEGORIES[values.scope]?.includes(values.category)) errors.push("Factor category is not valid for its scope.");
    if (values.validFrom > values.validTo) errors.push("Factor validity start cannot follow its end.");
    if (!allUnits.has(values.activityUnit)) errors.push("Factor activity unit is unsupported.");
    const duplicate = db.factors.find((row) => row.id !== existing?.id && row.familyId === values.familyId && Number(row.version) === Number(values.version));
    if (duplicate) errors.push("Factor family version must be unique.");
  }
  if (key === "activities") {
    const calculation = calculateActivity(db, values, { calculatedAt: existing?.calculation?.calculatedAt });
    if (!calculation.ok) errors.push(...calculation.errors);
    const period = find(db.periods, values.periodId);
    if (!editableStatuses.has(period?.status)) errors.push("Only draft or correction periods accept activity changes.");
  }
  if (key === "targets") {
    const organization = findActive(db.organizations, values.organizationId);
    const baseline = findActive(db.periods, values.baselinePeriodId);
    if (!organization) errors.push("Active organization is required.");
    if (!baseline || baseline.organizationId !== values.organizationId) errors.push("Baseline period must belong to the target organization.");
    if (baseline && Number(values.targetYear) <= Number(baseline.endDate.slice(0, 4))) errors.push("Target year must follow the baseline period.");
    if (!Array.isArray(values.scopes) || !values.scopes.length || values.scopes.some((scope) => !SCOPE_CATEGORIES[scope])) errors.push("At least one valid scope is required.");
    if (Array.isArray(values.scopes) && Array.isArray(values.categories) && values.categories.some((category) => !values.scopes.some((scope) => SCOPE_CATEGORIES[scope]?.includes(category)))) errors.push("Included categories must belong to one of the selected scopes.");
    if (values.type === "Intensity" && (!values.denominatorLabel || !(Number(values.baselineDenominator) > 0) || !(Number(values.currentDenominator) > 0))) errors.push("Intensity targets require a denominator label and positive baseline/current denominators.");
    if (db.targets.some((row) => row.id !== existing?.id && row.organizationId === values.organizationId && row.name.toLowerCase() === String(values.name).toLowerCase())) errors.push("Target name must be unique within the organization.");
  }
  return errors.length ? fail([...new Set(errors)]) : ok(values);
}

function validateFields(config, values) {
  const errors = [];
  for (const field of config.fields) {
    const value = values[field.name];
    if (field.required && (value === "" || value === null || value === undefined || (Array.isArray(value) && !value.length))) errors.push(`${field.label} is required.`);
    if (field.type === "number" && value !== "" && value !== null && value !== undefined) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < field.min || numeric > field.max) errors.push(`${field.label} must be between ${field.min} and ${field.max}.`);
    }
    if (field.type === "date" && value && !validDate(value)) errors.push(`${field.label} must be a valid date.`);
    if (field.type === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) errors.push(`${field.label} must be a valid email.`);
    if (field.type === "select" && value && !field.options.includes(value)) errors.push(`${field.label} has an unsupported value.`);
    if (["text", "textarea", "email"].includes(field.type) && String(value || "").length > 4000) errors.push(`${field.label} is too long.`);
  }
  return errors;
}

function sanitizeFields(config, input) {
  const result = {};
  for (const field of config.fields) {
    if (!(field.name in (input || {}))) continue;
    let value = input[field.name];
    if (field.type === "number") value = value === "" || value === null ? null : Number(value);
    else if (field.type === "boolean") value = value === true || value === "true";
    else if (field.type === "tags") value = Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
    else value = String(value ?? "").trim();
    result[field.name] = value;
  }
  return result;
}

function defaultsFor(key) {
  if (key === "periods") return { status: "Draft", revision: 1, submittedAt: null, approvedAt: null, attestedAt: null };
  if (key === "factors") return { status: "Draft", publishedAt: null };
  if (key === "activities") return { calculation: null, qualityFlags: [] };
  return {};
}

function archiveBlockers(db, key, row) {
  if (key === "organizations") {
    const count = db.entities.filter((item) => item.organizationId === row.id && !item.archivedAt).length + db.periods.filter((item) => item.organizationId === row.id && !item.archivedAt).length + db.suppliers.filter((item) => item.organizationId === row.id && !item.archivedAt).length + db.targets.filter((item) => item.organizationId === row.id && !item.archivedAt).length;
    return count ? ["Archive active entities, periods, suppliers, and targets first."] : [];
  }
  if (key === "entities" && db.sites.some((item) => item.entityId === row.id && !item.archivedAt)) return ["Archive this entity's active sites first."];
  if (key === "sites" && db.activities.some((item) => item.siteId === row.id && !item.archivedAt)) return ["Site is referenced by active activity records."];
  if (key === "suppliers" && db.activities.some((item) => item.supplierId === row.id && !item.archivedAt)) return ["Supplier is referenced by active activity records."];
  if (key === "periods" && db.targets.some((item) => item.baselinePeriodId === row.id && !item.archivedAt)) return ["Period is the baseline for an active target."];
  if (key === "periods" && db.activities.some((item) => item.periodId === row.id && !item.archivedAt)) return ["Period is referenced by active activity records."];
  if (key === "factors" && db.activities.some((item) => item.factorId === row.id && !item.archivedAt)) return ["Factor is referenced by active activity records; preserve it for provenance."];
  if (key === "actors" && row.role === "admin" && row.active && !db.actors.some((item) => item.id !== row.id && item.role === "admin" && item.active && !item.archivedAt)) return ["At least one active administrator is required."];
  return [];
}

function activeParentErrors(db, key, row) {
  const errors = [];
  if (key === "entities" && !findActive(db.organizations, row.organizationId)) errors.push("Restore the parent organization first.");
  if (key === "sites" && !findActive(db.entities, row.entityId)) errors.push("Restore the parent legal entity first.");
  if (key === "suppliers" && !findActive(db.organizations, row.organizationId)) errors.push("Restore the parent organization first.");
  if (key === "periods" && !findActive(db.organizations, row.organizationId)) errors.push("Restore the parent organization first.");
  if (key === "targets" && (!findActive(db.organizations, row.organizationId) || !findActive(db.periods, row.baselinePeriodId))) errors.push("Restore the target organization and baseline period first.");
  if (key === "activities") {
    if (!findActive(db.periods, row.periodId)) errors.push("Restore the reporting period first.");
    if (!findActive(db.entities, row.entityId)) errors.push("Restore the legal entity first.");
    if (!findActive(db.sites, row.siteId)) errors.push("Restore the site first.");
    if (!findActive(db.factors, row.factorId)) errors.push("Restore the emission factor first.");
    if (row.supplierId && !findActive(db.suppliers, row.supplierId)) errors.push("Restore the supplier first.");
  }
  return errors;
}

function makeReportSnapshot(db, period, createdAt) {
  const inventory = activeActivities(db, period.id).map((row) => clone(row));
  const totals = summarizeActivities(inventory);
  const quality = qualitySummary(inventory);
  return {
    id: makeId("snap"),
    periodId: period.id,
    periodLabel: period.label,
    periodStartDate: period.startDate,
    periodEndDate: period.endDate,
    organizationId: period.organizationId,
    revision: period.revision,
    methodology: period.methodology,
    status: "Approved",
    inventory,
    totals,
    quality,
    boundary: frozenBoundary(db, inventory, period.organizationId),
    factorVersions: frozenFactorVersions(db, inventory),
    createdAt
  };
}

function frozenBoundary(db, inventory, organizationId) {
  const entityIds = new Set(inventory.map((row) => row.entityId));
  const siteIds = new Set(inventory.map((row) => row.siteId));
  const supplierIds = new Set(inventory.map((row) => row.supplierId).filter(Boolean));
  return {
    organization: clone(find(db.organizations, organizationId) || null),
    entities: db.entities.filter((row) => entityIds.has(row.id)).map((row) => clone(row)),
    sites: db.sites.filter((row) => siteIds.has(row.id)).map((row) => clone(row)),
    suppliers: db.suppliers.filter((row) => supplierIds.has(row.id)).map((row) => clone(row))
  };
}

function frozenFactorVersions(db, inventory) {
  return [...new Set(inventory.map((row) => row.calculation.factorId))]
    .map((id) => clone(find(db.factors, id)))
    .filter(Boolean)
    .sort((left, right) => left.id.localeCompare(right.id));
}

function inventorySummary(db, periodId) {
  const period = find(db.periods, periodId);
  const activities = activeActivities(db, periodId);
  return {
    periodId,
    label: period?.label || "Unknown period",
    status: period?.status || "Unknown",
    revision: period?.revision || 0,
    ...summarizeActivities(activities),
    quality: qualitySummary(activities),
    activityCount: activities.length,
    snapshotCount: db.reportSnapshots.filter((row) => row.periodId === periodId).length,
    attestationCount: db.attestations.filter((row) => row.periodId === periodId).length
  };
}

function summarizeActivities(activities) {
  const byScope = { "Scope 1": 0, "Scope 2": 0, "Scope 3": 0 };
  for (const row of activities) byScope[row.scope] = round(byScope[row.scope] + Number(row.calculation?.tonnesCo2e || 0), 10);
  return { totalTonnesCo2e: round(Object.values(byScope).reduce((sum, value) => sum + value, 0), 10), byScope };
}

function qualitySummary(activities) {
  const flags = activities.flatMap((row) => row.qualityFlags || []);
  const high = flags.filter((item) => item.severity === "High").length;
  const medium = flags.filter((item) => item.severity === "Medium").length;
  const penalty = activities.length ? (high * 18 + medium * 7) / activities.length : 0;
  return {
    readinessPct: activities.length ? Math.max(0, Math.round(100 - penalty)) : 0,
    highFlags: high,
    mediumFlags: medium,
    totalFlags: flags.length,
    recordsWithEvidence: activities.filter((row) => String(row.evidenceRef || "").trim()).length,
    estimatedRecords: activities.filter((row) => row.estimated).length,
    basis: "Deterministic completeness indicator; not an ESG rating or assurance opinion."
  };
}

function targetProgress(db, target, currentPeriod) {
  const baselinePeriod = find(db.periods, target.baselinePeriodId);
  const baselineRaw = filteredTargetTotal(db, target, baselinePeriod?.id, true);
  const currentRaw = filteredTargetTotal(db, target, currentPeriod?.id, false);
  const baseline = target.type === "Intensity" ? baselineRaw / Number(target.baselineDenominator || 1) : baselineRaw;
  const current = target.type === "Intensity" ? currentRaw / Number(target.currentDenominator || 1) : currentRaw;
  const targetValue = baseline * (1 - Number(target.reductionPct) / 100);
  const reductionAchievedPct = baseline > 0 ? ((baseline - current) / baseline) * 100 : 0;
  const startYear = Number(baselinePeriod?.endDate?.slice(0, 4) || new Date().getUTCFullYear());
  const currentYear = Number(currentPeriod?.endDate?.slice(0, 4) || startYear);
  const span = Math.max(1, Number(target.targetYear) - startYear);
  const elapsed = Math.max(0, Math.min(span, currentYear - startYear));
  const expectedReductionPct = Number(target.reductionPct) * (elapsed / span);
  return {
    ...clone(target),
    baselineValue: round(baseline, 6),
    currentValue: round(current, 6),
    targetValue: round(targetValue, 6),
    reductionAchievedPct: round(reductionAchievedPct, 2),
    expectedReductionPct: round(expectedReductionPct, 2),
    status: reductionAchievedPct >= expectedReductionPct ? "On trajectory" : "Behind trajectory",
    unitLabel: target.type === "Intensity" ? `t CO2e / ${target.denominatorLabel}` : "t CO2e"
  };
}

function filteredTargetTotal(db, target, periodId, preferSnapshot) {
  if (!periodId) return 0;
  const period = find(db.periods, periodId);
  const snapshot = preferSnapshot && period ? latestSnapshot(db, period) : null;
  const inventory = snapshot?.inventory || activeActivities(db, periodId);
  return inventory.filter((row) => target.scopes.includes(row.scope) && (!target.categories.length || target.categories.includes(row.category))).reduce((sum, row) => sum + Number(row.calculation.tonnesCo2e), 0);
}

function breakdown(activities, keyFn) {
  const map = new Map();
  for (const row of activities) {
    const key = keyFn(row);
    const current = map.get(key) || { label: key, tonnesCo2e: 0, records: 0 };
    current.tonnesCo2e += Number(row.calculation?.tonnesCo2e || 0);
    current.records += 1;
    map.set(key, current);
  }
  return [...map.values()].map((row) => ({ ...row, tonnesCo2e: round(row.tonnesCo2e, 6) })).sort((a, b) => b.tonnesCo2e - a.tonnesCo2e || a.label.localeCompare(b.label));
}

function publicConfig() {
  return { name: APP_CONFIG.name, slug: APP_CONFIG.slug, schemaVersion: APP_CONFIG.schemaVersion, roles: APP_CONFIG.roles, collections: clone(APP_CONFIG.collections), scopeCategories: clone(SCOPE_CATEGORIES), editablePeriodStatuses: clone(APP_CONFIG.editablePeriodStatuses) };
}

function reviewRecord(period, decision, notes, actor, createdAt) {
  return { id: makeId("rev"), periodId: period.id, revision: period.revision, decision, notes, actorId: actor.id, createdAt };
}

function latestSnapshot(db, period) {
  return db.reportSnapshots.filter((row) => row.periodId === period.id).sort(snapshotOrder)[0] || null;
}

function snapshotOrder(left, right) {
  return Number(right.revision) - Number(left.revision) || right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id);
}

function historyForPeriod(rows, periodId) {
  return rows.filter((row) => historyBelongsToPeriod(row, periodId)).map((row) => clone(row)).sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

function historyBelongsToPeriod(row, periodId) {
  return row.periodId === periodId || row.oldPeriodId === periodId || row.newPeriodId === periodId || row.oldCalculation?.periodId === periodId || row.newCalculation?.periodId === periodId;
}

function activeActivities(db, periodId) {
  return db.activities.filter((row) => (!periodId || row.periodId === periodId) && !row.archivedAt && row.calculation);
}

function addAudit(db, actor, action, resourceType, resourceId, summary) {
  db.audit.push(auditRecord(makeId("aud"), actor.id, actor.role, action, resourceType, resourceId, String(summary).slice(0, 2000), new Date().toISOString()));
}

function auditRecord(id, actorId, actorRole, action, resourceType, resourceId, summary, createdAt) {
  return { id, actorId, actorRole, action, resourceType, resourceId, summary, createdAt };
}

function csvCell(value) {
  let text = value === null || value === undefined ? "" : Array.isArray(value) || typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[\u0000-\u0020\u007f\uFEFF]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function validProxyAddress(value) {
  return /^[a-zA-Z0-9:.\-]{2,200}$/.test(value);
}

function isGridRegion(value) {
  return /^[A-Z]{2}-[A-Z0-9]+$/i.test(String(value || ""));
}

function cleanText(value, min, max) {
  const text = String(value || "").trim();
  return text.length >= min && text.length <= max ? text : "";
}

function singularResource(key) {
  return getCollectionConfig(key)?.singular.toLowerCase().replaceAll(" ", "_") || key;
}

function displayValue(config, row) {
  return String(row[config.display] || row.id).slice(0, 200);
}

function find(rows, id) {
  return rows?.find((row) => row.id === id) || null;
}

function findActive(rows, id) {
  const row = find(rows, id);
  return row && !row.archivedAt ? row : null;
}

function numberValue(value) {
  if (typeof value === "string" && !value.trim()) return NaN;
  return Number(value);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validTimestamp(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function makeId(prefix) {
  return `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
}

function round(value, places = 6) {
  const multiplier = 10 ** places;
  return Math.round((Number(value) + Number.EPSILON) * multiplier) / multiplier;
}

function near(a, b) {
  return Math.abs(Number(a) - Number(b)) <= Math.max(1e-8, Math.abs(Number(b)) * 1e-10);
}

function calculationMatches(actual, expected) {
  const numeric = ["enteredQuantity", "normalizedQuantity", "conversionMultiplier", "factorVersion", "factorKgCo2ePerUnit", "ownershipPct", "grossKgCo2e", "allocatedKgCo2e", "tonnesCo2e"];
  const textual = ["periodId", "entityId", "siteId", "siteGridRegion", "occurrenceDate", "scope", "category", "enteredUnit", "normalizedUnit", "factorId", "factorFamilyId", "factorName", "factorUnit", "factorSource", "factorGeography", "factorValidFrom", "factorValidTo", "formula", "calculatedAt"];
  return Boolean(actual) && numeric.every((key) => near(actual[key], expected[key])) && textual.every((key) => actual[key] === expected[key]);
}

function stateDigest(state) {
  return createHash("sha256").update(stableJson(normalizeState(state))).digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function calculationIntegrityErrors(calculation) {
  if (!calculation || typeof calculation !== "object") return ["calculation provenance is missing."];
  const errors = [];
  const requiredText = ["periodId", "entityId", "siteId", "occurrenceDate", "scope", "category", "enteredUnit", "normalizedUnit", "factorId", "factorFamilyId", "factorName", "factorUnit", "factorSource", "factorGeography", "factorValidFrom", "factorValidTo", "formula"];
  if (requiredText.some((key) => !String(calculation[key] || "").trim())) errors.push("calculation provenance has missing required fields.");
  if (!validDate(calculation.occurrenceDate) || !validDate(calculation.factorValidFrom) || !validDate(calculation.factorValidTo) || calculation.factorValidFrom > calculation.factorValidTo || calculation.occurrenceDate < calculation.factorValidFrom || calculation.occurrenceDate > calculation.factorValidTo) errors.push("calculation factor validity dates are inconsistent.");
  if (!validTimestamp(calculation.calculatedAt)) errors.push("calculation timestamp is invalid.");
  if (!SCOPE_CATEGORIES[calculation.scope]?.includes(calculation.category)) errors.push("calculation scope/category provenance is invalid.");
  const conversion = unitConversion(calculation.enteredUnit, calculation.normalizedUnit);
  if (conversion === null || !near(calculation.conversionMultiplier, conversion)) errors.push("calculation unit conversion provenance is invalid.");
  const quantity = Number(calculation.enteredQuantity);
  const factorValue = Number(calculation.factorKgCo2ePerUnit);
  const ownershipPct = Number(calculation.ownershipPct);
  if (!(quantity > 0) || !(factorValue > 0) || !(ownershipPct > 0 && ownershipPct <= 100) || !Number.isInteger(Number(calculation.factorVersion)) || Number(calculation.factorVersion) < 1) errors.push("calculation numeric provenance is invalid.");
  if (conversion !== null) {
    const normalized = round(quantity * conversion, 10);
    const gross = round(normalized * factorValue, 10);
    const allocated = round(gross * (ownershipPct / 100), 10);
    if (!near(calculation.normalizedQuantity, normalized) || !near(calculation.grossKgCo2e, gross) || !near(calculation.allocatedKgCo2e, allocated) || !near(calculation.tonnesCo2e, round(allocated / 1000, 10))) errors.push("calculation arithmetic provenance is invalid.");
    const formula = `${quantity} ${calculation.enteredUnit} × ${conversion} ${calculation.normalizedUnit}/${calculation.enteredUnit} × ${factorValue} kg CO2e/${calculation.normalizedUnit} × ${ownershipPct}% ownership ÷ 1000`;
    if (calculation.formula !== formula) errors.push("calculation formula provenance is invalid.");
  }
  return [...new Set(errors)];
}

function factorSnapshotMatchesCalculation(factor, calculation) {
  return Boolean(factor)
    && factor.id === calculation.factorId
    && factor.familyId === calculation.factorFamilyId
    && Number(factor.version) === Number(calculation.factorVersion)
    && factor.name === calculation.factorName
    && near(factor.kgCo2ePerUnit, calculation.factorKgCo2ePerUnit)
    && factor.source === calculation.factorSource
    && (!("scope" in factor) || factor.scope === calculation.scope)
    && (!("category" in factor) || factor.category === calculation.category)
    && (!("activityUnit" in factor) || factor.activityUnit === calculation.normalizedUnit)
    && (!("factorUnit" in factor) || factor.factorUnit === calculation.factorUnit)
    && (!("geography" in factor) || factor.geography === calculation.factorGeography)
    && (!("validFrom" in factor) || factor.validFrom === calculation.factorValidFrom)
    && (!("validTo" in factor) || factor.validTo === calculation.factorValidTo);
}

function exactIdInventory(rows, expectedIds) {
  const ids = rows.map((row) => row?.id);
  return ids.length === expectedIds.size && new Set(ids).size === ids.length && ids.every((id) => isSafeId(id) && expectedIds.has(id));
}

function flag(code, severity, message) {
  return { code, severity, message };
}

function emptySummary() {
  return { periodId: null, label: "No reporting period", status: "Empty", revision: 0, totalTonnesCo2e: 0, byScope: { "Scope 1": 0, "Scope 2": 0, "Scope 3": 0 }, quality: qualitySummary([]), activityCount: 0, snapshotCount: 0, attestationCount: 0 };
}

function ok(value, status = 200) {
  return { ok: true, value, status };
}

function fail(errors, status = 400) {
  return { ok: false, errors: Array.isArray(errors) ? errors : [errors], status };
}
