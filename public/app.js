const main = document.querySelector("#main");
const modalRoot = document.querySelector("#modal-root");
const actorSelect = document.querySelector("#actor-select");
const roleChip = document.querySelector("#role-chip");
const workspaceName = document.querySelector("#workspace-name");
const nav = document.querySelector("#nav");

let state = null;
let activeView = location.hash.slice(1) || "dashboard";
let selectedActorId = localStorage.getItem("esgstuff.actor") || "";
const listState = {};

const viewMeta = {
  dashboard: ["Inventory overview", "A decision-grade view of emissions, source quality, and reduction trajectory."],
  activities: ["Activity inventory", "Every quantity, factor version, ownership allocation, and evidence reference in the ledger."],
  periods: ["Reports & assurance", "Move inventories through review without rewriting approved or attested history."],
  factors: ["Emission factor library", "Versioned, sourced multipliers with explicit validity and immutable published values."],
  boundary: ["Reporting boundary", "Organizations, legal entities, and operating sites included in the inventory."],
  suppliers: ["Supplier coverage", "Trace Scope 3 records to counterparties and see where primary evidence is thin."],
  targets: ["Reduction targets", "Progress computed from actual inventory periods—never from marketing claims."],
  audit: ["Audit trail", "Append-only actor, action, resource, and timestamp history for every mutation."],
  settings: ["Workspace settings", "Actor access, local deployment controls, and complete data portability."]
};

const compatibleUnitGroups = [
  { kWh: 1, MWh: 1000, GJ: 277.7777777778 },
  { L: 1, gal: 3.785411784 },
  { kg: 1, tonne: 1000, lb: 0.45359237 },
  { km: 1, mile: 1.609344 },
  { therm: 1 },
  { "passenger-km": 1 },
  { "tonne-km": 1 },
  { USD: 1 }
];

boot();

async function boot() {
  bindShell();
  try {
    await loadState();
  } catch (error) {
    if (selectedActorId) {
      selectedActorId = "";
      localStorage.removeItem("esgstuff.actor");
      try { await loadState(); return; } catch (second) { renderFatal(second); return; }
    }
    renderFatal(error);
  }
}

function bindShell() {
  nav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (!button) return;
    navigate(button.dataset.view);
  });
  document.querySelector("#mobile-nav").addEventListener("click", () => {
    const open = document.body.classList.toggle("nav-open");
    document.querySelector("#mobile-nav").setAttribute("aria-expanded", String(open));
  });
  actorSelect.addEventListener("change", async () => {
    selectedActorId = actorSelect.value;
    localStorage.setItem("esgstuff.actor", selectedActorId);
    await withBusy(actorSelect, async () => { await loadState(); toast(`Now acting as ${state.session.name}.`); });
  });
  window.addEventListener("hashchange", () => {
    activeView = location.hash.slice(1) || "dashboard";
    render();
  });
  document.addEventListener("click", handleActionClick);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modalRoot.firstChild) closeModal();
  });
  main.addEventListener("input", handleListInput);
  main.addEventListener("change", handleListInput);
  main.addEventListener("submit", handleInlineSubmit);
}

async function loadState() {
  state = await api("/api/state", { actorOverride: selectedActorId, rawState: true });
  syncShellState();
  render();
}

function syncShellState() {
  selectedActorId = state.session.id;
  localStorage.setItem("esgstuff.actor", selectedActorId);
  workspaceName.textContent = state.workspace.name;
  actorSelect.innerHTML = state.actors.filter((actor) => actor.active && !actor.archivedAt).map((actor) => `<option value="${attr(actor.id)}" ${actor.id === selectedActorId ? "selected" : ""}>${html(actor.name)} · ${html(actor.role)}</option>`).join("");
  roleChip.textContent = state.session.role;
  roleChip.className = `role-chip status-${state.session.role}`;
}

function navigate(view) {
  if (!viewMeta[view]) view = "dashboard";
  document.body.classList.remove("nav-open");
  document.querySelector("#mobile-nav").setAttribute("aria-expanded", "false");
  if (location.hash === `#${view}`) {
    activeView = view;
    render();
  } else location.hash = view;
}

function render() {
  if (!state) return;
  if (!viewMeta[activeView]) activeView = "dashboard";
  for (const button of nav.querySelectorAll("[data-view]")) button.classList.toggle("active", button.dataset.view === activeView);
  const renderers = {
    dashboard: renderDashboard,
    activities: renderActivities,
    periods: renderPeriods,
    factors: renderFactors,
    boundary: renderBoundary,
    suppliers: () => renderStandardCollection("suppliers"),
    targets: renderTargets,
    audit: renderAudit,
    settings: renderSettings
  };
  main.innerHTML = renderers[activeView]();
  main.focus({ preventScroll: true });
}

function pageHead(view, actions = "") {
  const [title, lede] = viewMeta[view];
  return `<header class="page-head"><div><p class="eyebrow">${html(state.workspace.name)}</p><h1>${html(title)}</h1><p class="lede">${html(lede)}</p></div>${actions ? `<div class="actions">${actions}</div>` : ""}</header>`;
}

function renderDashboard() {
  const a = state.analytics;
  const c = a.current;
  const prior = a.periodSummaries.find((row) => row.periodId !== c.periodId);
  const change = prior?.totalTonnesCo2e ? ((c.totalTonnesCo2e - prior.totalTonnesCo2e) / prior.totalTonnesCo2e) * 100 : null;
  return `${pageHead("dashboard", `<button class="btn" data-action="download" data-url="/api/export/activities.csv?periodId=${attr(c.periodId || "")}" data-filename="esgstuff-activities.csv">Export ledger</button><button class="btn primary" data-action="navigate" data-view="activities">Open inventory</button>`)}
    <section class="metric-grid" aria-label="Inventory metrics">
      ${metric("Total inventory", `${formatNumber(c.totalTonnesCo2e, 1)} t`, `${c.label} · allocated CO2e`, true)}
      ${metric("Year-over-year", change === null ? "—" : `${change > 0 ? "+" : ""}${formatNumber(change, 1)}%`, prior ? `Against ${prior.label}` : "No comparable prior period")}
      ${metric("Data readiness", `${c.quality.readinessPct}%`, `${c.quality.totalFlags} disclosed quality flags`)}
      ${metric("Report state", c.status, `Revision ${c.revision} · ${c.snapshotCount} frozen snapshot${c.snapshotCount === 1 ? "" : "s"}`)}
    </section>
    <div class="notice info"><strong>Interpretation boundary:</strong> Scope 2 is location-based. Data readiness measures evidence and source completeness; it is not an ESG score, assurance conclusion, or claim of environmental performance.</div>
    <section class="grid-2">
      <article class="card"><div class="card-head"><div><h2>Inventory by scope</h2><p>Allocated tonnes CO2e in ${html(c.label)}</p></div><span class="pill">${c.activityCount} records</span></div>${scopeSummary(c.byScope)}</article>
      <article class="card"><div class="card-head"><div><h2>Category drivers</h2><p>Largest sources first</p></div></div>${breakdown(a.categories, 6)}</article>
    </section>
    <section class="grid-3">
      <article class="card"><div class="card-head"><div><h2>Legal entities</h2><p>Ownership-allocated footprint</p></div></div>${breakdown(a.entities, 5)}</article>
      <article class="card"><div class="card-head"><div><h2>Site footprint</h2><p>Operating locations</p></div></div>${breakdown(a.sites, 5)}</article>
      <article class="card"><div class="card-head"><div><h2>Supplier exposure</h2><p>Scope-linked counterparties</p></div></div>${breakdown(a.suppliers, 5)}</article>
    </section>
    <section class="grid-2">
      <article class="card"><div class="card-head"><div><h2>Reporting-period trend</h2><p>Computed inventory, oldest to newest</p></div></div>${breakdown(a.periodTrend, 8)}</article>
      <article class="card"><div class="card-head"><div><h2>Factor drivers</h2><p>Frozen versions used by current activity</p></div></div>${breakdown(a.factors, 6)}</article>
    </section>
    <section class="grid-2">
      <article class="card"><div class="card-head"><div><h2>Target trajectory</h2><p>Computed from reported periods</p></div></div>${targetMini(a.targets.filter((row) => !row.archivedAt))}</article>
      <article class="card"><div class="card-head"><div><h2>Recent changes</h2><p>Append-only audit activity</p></div><button class="btn subtle" data-action="navigate" data-view="audit">All</button></div>${auditTimeline(a.recentAudit)}</article>
    </section>`;
}

function renderActivities() {
  const canEdit = can("edit");
  const actions = `${canEdit ? `<button class="btn primary" data-action="create" data-key="activities">Add activity</button>` : ""}<button class="btn" data-action="download" data-url="/api/export/activities.csv" data-filename="esgstuff-activities.csv">Export CSV</button>`;
  const rows = filtered("activities", state.activities, ["scope", "category", "description", "dataSource", "evidenceRef"]);
  return `${pageHead("activities", actions)}${controls("activities", ["Scope 1", "Scope 2", "Scope 3"], "All scopes")}
    <section class="card table-card">${rows.length ? `<div class="table-scroll"><table><thead><tr><th>Activity</th><th>Period</th><th>Scope / category</th><th>Input</th><th class="number">t CO2e</th><th>Quality</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map(activityRow).join("")}</tbody></table></div>` : emptyState("No matching activity records", "Change the filters or add a record to an editable period.", canEdit ? `<button class="btn primary" data-action="create" data-key="activities">Add activity</button>` : "")}</section>`;
}

function activityRow(row) {
  const period = byId("periods", row.periodId);
  const flags = row.qualityFlags || [];
  return `<tr><td><div class="cell-main"><strong>${html(row.description)}</strong><small>${html(byId("sites", row.siteId)?.name || "Unknown site")} · ${html(row.occurrenceDate)}</small></div></td><td><span class="pill status-${slug(period?.status)}">${html(period?.label || "Unknown")}</span></td><td><div class="cell-main"><strong>${html(row.scope)}</strong><small>${html(row.category)}</small></div></td><td><div class="cell-main"><strong>${formatNumber(row.quantity)} ${html(row.unit)}</strong><small>${html(row.calculation.factorName)} v${html(row.calculation.factorVersion)}</small></div></td><td class="number"><strong>${formatNumber(row.calculation.tonnesCo2e, 2)}</strong></td><td>${flags.length ? `<div class="quality-list">${flags.slice(0, 2).map((f) => `<span class="quality-tag" title="${attr(f.message)}">${html(f.code.replaceAll("_", " "))}</span>`).join("")}${flags.length > 2 ? `<span class="quality-tag">+${flags.length - 2}</span>` : ""}</div>` : `<span class="pill status-high">Clear</span>`}</td><td>${rowButtons("activities", row)}</td></tr>`;
}

function renderPeriods() {
  const rows = filtered("periods", state.periods, ["label", "status", "methodology"]);
  const actions = can("edit") ? `<button class="btn primary" data-action="create" data-key="periods">New period</button>` : "";
  return `${pageHead("periods", actions)}${controls("periods", ["Draft", "Correction", "Submitted", "Approved", "Attested"], "All states")}
    <section class="card table-card">${rows.length ? `<div class="table-scroll"><table><thead><tr><th>Period</th><th>Dates</th><th>Status</th><th class="number">Inventory</th><th>Assurance history</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map(periodRow).join("")}</tbody></table></div>` : emptyState("No reporting periods", "Create a period before recording activity.", actions)}</section>`;
}

function periodRow(row) {
  const summary = state.analytics.periodSummaries.find((item) => item.periodId === row.id) || {};
  return `<tr><td><div class="cell-main"><strong>${html(row.label)}</strong><small>Revision ${row.revision}</small></div></td><td>${html(row.startDate)}<br><small>through ${html(row.endDate)}</small></td><td><span class="pill ${row.archivedAt ? "status-archived" : `status-${slug(row.status)}`}">${row.archivedAt ? "Archived" : html(row.status)}</span></td><td class="number"><strong>${formatNumber(summary.totalTonnesCo2e || 0, 1)} t</strong><br><small>${summary.activityCount || 0} records</small></td><td>${summary.snapshotCount || 0} snapshot${summary.snapshotCount === 1 ? "" : "s"}<br><small>${summary.attestationCount || 0} attestation${summary.attestationCount === 1 ? "" : "s"}</small></td><td>${rowButtons("periods", row)}</td></tr>`;
}

function renderFactors() {
  const rows = filtered("factors", state.factors, ["name", "familyId", "scope", "category", "geography", "source", "status"]);
  const actions = can("admin") ? `<button class="btn primary" data-action="create" data-key="factors">New factor version</button>` : "";
  return `${pageHead("factors", actions)}<div class="notice">Published versions are immutable. To change a multiplier, create a new family version and explicitly recalculate editable activity.</div>${controls("factors", ["Draft", "Published"], "All factor states")}
    <section class="card table-card">${rows.length ? `<div class="table-scroll"><table><thead><tr><th>Factor</th><th>Scope / category</th><th>Geography</th><th class="number">Multiplier</th><th>Validity</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map(factorRow).join("")}</tbody></table></div>` : emptyState("No matching factor versions", "Change filters or add a sourced factor version.", actions)}</section>`;
}

function factorRow(row) {
  return `<tr><td><div class="cell-main"><strong>${html(row.name)} · v${row.version}</strong><small>${html(row.source)}</small></div></td><td><div class="cell-main"><strong>${html(row.scope)}</strong><small>${html(row.category)}</small></div></td><td>${html(row.geography)}</td><td class="number"><strong>${formatNumber(row.kgCo2ePerUnit, 6)}</strong><br><small>${html(row.factorUnit)}</small></td><td>${html(row.validFrom)}<br><small>to ${html(row.validTo)}</small></td><td><span class="pill ${row.archivedAt ? "status-archived" : `status-${slug(row.status)}`}">${row.archivedAt ? "Archived" : html(row.status)}</span></td><td>${rowButtons("factors", row)}</td></tr>`;
}

function renderBoundary() {
  return `${pageHead("boundary")}<div class="boundary-stack">${["organizations", "entities", "sites"].map((key) => {
    const rows = filtered(`boundary-${key}`, state[key], configSearchFields(key));
    return `<section class="card"><div class="section-title"><div><h2>${html(labelPlural(key))}</h2><p class="lede">${rows.length} shown · ${state[key].length} total</p></div>${canWriteCollection(key) ? `<button class="btn" data-action="create" data-key="${key}">Add ${html(state.config.collections[key].singular.toLowerCase())}</button>` : ""}</div>${controls(`boundary-${key}`, [], "", true)}${compactTable(key, rows)}</section>`;
  }).join("")}</div>`;
}

function renderStandardCollection(key) {
  const rows = filtered(key, state[key], configSearchFields(key));
  const canEdit = can("edit");
  const action = canEdit ? `<button class="btn primary" data-action="create" data-key="${key}">Add ${html(state.config.collections[key].singular.toLowerCase())}</button>` : "";
  return `${pageHead(key, action)}${controls(key, [], "")}${compactTable(key, rows)}`;
}

function compactTable(key, rows) {
  const config = state.config.collections[key];
  const visibleFields = config.fields.filter((field) => !["textarea", "boolean"].includes(field.type)).slice(0, 4);
  if (!rows.length) return emptyState(`No matching ${labelPlural(key).toLowerCase()}`, "Change the search or archive filter.");
  const body = rows.map((row) => {
    const inactive = key === "actors" && !row.active;
    const status = row.archivedAt ? "Archived" : inactive ? "Inactive" : "Active";
    const statusClass = row.archivedAt || inactive ? "status-archived" : "status-high";
    return `<tr>${visibleFields.map((field, index) => `<td>${index === 0 ? `<div class="cell-main"><strong>${formatField(field, row[field.name])}</strong><small>${html(row.id)}</small></div>` : formatField(field, row[field.name])}</td>`).join("")}<td><span class="pill ${statusClass}">${status}</span></td><td>${rowButtons(key, row)}</td></tr>`;
  }).join("");
  return `<div class="table-scroll"><table><thead><tr>${visibleFields.map((field) => `<th>${html(field.label)}</th>`).join("")}<th>Status</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function renderTargets() {
  const targets = filtered("targets", state.analytics.targets, ["name", "type", "owner", "status"]);
  const actions = can("edit") ? `<button class="btn primary" data-action="create" data-key="targets">New target</button>` : "";
  return `${pageHead("targets", actions)}${controls("targets", ["On trajectory", "Behind trajectory"], "All trajectories")}
    <div class="notice info">Progress is a mathematical comparison to the selected baseline and current reporting period. It does not assert that a target is science-based, externally validated, or achieved.</div>
    <section class="target-list">${targets.length ? targets.map(targetCard).join("") : emptyState("No matching reduction targets", "Change filters or add a target tied to a baseline period.", actions)}</section>`;
}

function targetCard(row) {
  const width = Math.max(0, Math.min(100, (row.reductionAchievedPct / Math.max(.01, row.reductionPct)) * 100));
  return `<article class="target"><div class="target-top"><div><h2>${html(row.name)}</h2><p>${html(row.type)} · ${html(row.scopes.join(", "))} · owner ${html(row.owner)}</p></div><span class="pill ${row.archivedAt ? "status-archived" : row.status === "On trajectory" ? "status-approved" : "status-correction"}">${row.archivedAt ? "Archived" : html(row.status)}</span></div><div class="progress" aria-label="${formatNumber(width, 0)} percent of target reduction reached"><span style="width:${width}%"></span></div><div class="scope-legend"><div class="scope-box"><span>Baseline</span><strong>${formatNumber(row.baselineValue, 2)}</strong></div><div class="scope-box"><span>Current</span><strong>${formatNumber(row.currentValue, 2)}</strong></div><div class="scope-box"><span>${html(row.targetYear)} target value</span><strong>${formatNumber(row.targetValue, 2)} ${html(row.unitLabel)}</strong></div></div><div class="actions" style="margin-top:12px"><button class="btn" data-action="detail" data-key="targets" data-id="${attr(row.id)}">Inspect</button>${canEditRow("targets", row) ? `<button class="btn" data-action="edit" data-key="targets" data-id="${attr(row.id)}">Edit</button>` : ""}</div></article>`;
}

function renderAudit() {
  const actors = new Map(state.actors.map((actor) => [actor.id, actor.name]));
  const rows = filtered("audit", state.audit, ["action", "resourceType", "resourceId", "summary", "actorRole", "actorId"]);
  return `${pageHead("audit")}<div class="notice info">Audit entries are append-only through the application API. Complete backups preserve the full history.</div>${controls("audit", ["admin", "editor", "reviewer", "viewer"], "All actor roles", false, "actorRole")}
    <section class="card table-card">${rows.length ? `<div class="table-scroll"><table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Resource</th><th>Summary</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${formatDateTime(row.createdAt)}</td><td><div class="cell-main"><strong>${html(actors.get(row.actorId) || row.actorId)}</strong><small>${html(row.actorRole)}</small></div></td><td><span class="pill">${html(row.action)}</span></td><td>${html(row.resourceType)}<br><small>${html(row.resourceId)}</small></td><td>${html(row.summary)}</td></tr>`).join("")}</tbody></table></div>` : emptyState("No matching audit entries", "Change the filters to inspect other events.")}</section>`;
}

function renderSettings() {
  const admin = can("admin");
  const actorRows = state.actors;
  return `${pageHead("settings")}
    <section class="grid-2">
      <article class="card"><div class="card-head"><div><h2>Workspace controls</h2><p>Local units, policy, and trusted proxy peers</p></div><span class="pill">revision ${state.workspace.revision}</span></div>
        <form id="settings-form" class="form-grid">
          <div class="field full"><label for="workspace-name-input">Workspace name</label><input id="workspace-name-input" name="name" value="${attr(state.workspace.name)}" ${admin ? "" : "disabled"} required></div>
          <div class="field"><label for="currency-input">Reporting currency</label><input id="currency-input" name="reportingCurrency" value="${attr(state.workspace.reportingCurrency)}" maxlength="3" ${admin ? "" : "disabled"} required></div>
          <div class="field"><label>Actor mode</label><input value="${attr(state.session.authMode)}" disabled></div>
          <div class="field full"><label for="quality-policy-input">Data quality policy</label><textarea id="quality-policy-input" name="qualityPolicy" ${admin ? "" : "disabled"} required>${html(state.workspace.qualityPolicy)}</textarea></div>
          <div class="field full"><label for="proxy-input">Trusted proxy addresses (comma-separated)</label><input id="proxy-input" name="trustedProxyAddresses" value="${attr(state.workspace.trustedProxyAddresses.join(", "))}" ${admin ? "" : "disabled"} required><span class="help">These addresses matter only when trusted-proxy authentication is enabled at process startup.</span></div>
          ${admin ? `<div class="field full"><button class="btn primary" type="submit">Save workspace settings</button></div>` : ""}
        </form>
      </article>
      <article class="card"><div class="card-head"><div><h2>Portability & recovery</h2><p>Open-format escape hatch with integrity checks</p></div></div>
        <div class="notice">A restore replaces the full workspace after schema, reference, calculation, and administrator checks. Test backups on a separate data file.</div>
        <div class="actions">${admin ? `<button class="btn" data-action="download" data-url="/api/export/backup.json" data-filename="esgstuff-complete-backup.json">Download complete backup</button><button class="btn danger" data-action="choose-restore">Restore backup</button><input id="restore-file" type="file" accept="application/json,.json" class="sr-only">` : `<span class="pill status-submitted">Administrator only</span>`}</div>
      </article>
    </section>
    <section class="card"><div class="section-title"><div><h2>Actors & roles</h2><p class="lede">Local actor selection is for trusted workstations; put real authentication at the proxy.</p></div>${admin ? `<button class="btn" data-action="create" data-key="actors">Add actor</button>` : ""}</div>${compactTable("actors", actorRows)}</section>`;
}

function controls(key, options = [], allLabel = "All", compact = false, filterField = "status") {
  const current = listState[key] || {};
  return `<div class="toolbar"><label class="sr-only" for="search-${attr(key)}">Search</label><input id="search-${attr(key)}" data-list="${attr(key)}" data-filter="query" value="${attr(current.query || "")}" aria-label="Search ${attr(labelPlural(key))}">${options.length ? `<label class="sr-only" for="status-${attr(key)}">Filter</label><select id="status-${attr(key)}" data-list="${attr(key)}" data-filter="value" data-field="${attr(filterField)}"><option value="">${html(allLabel)}</option>${options.map((value) => `<option value="${attr(value)}" ${current.value === value ? "selected" : ""}>${html(value)}</option>`).join("")}</select>` : ""}<label class="sr-only" for="sort-${attr(key)}">Sort</label><select id="sort-${attr(key)}" data-list="${attr(key)}" data-filter="sort"><option value="updated-desc" ${current.sort === "updated-desc" ? "selected" : ""}>Recently updated</option><option value="name-asc" ${current.sort === "name-asc" ? "selected" : ""}>A–Z</option><option value="name-desc" ${current.sort === "name-desc" ? "selected" : ""}>Z–A</option></select>${key !== "audit" ? `<label class="actor-picker"><input type="checkbox" data-list="${attr(key)}" data-filter="archived" ${current.archived ? "checked" : ""}> Include archived</label>` : ""}</div>`;
}

function filtered(key, rows, fields) {
  const controls = listState[key] || {};
  let result = [...rows];
  if (!controls.archived && rows.some((row) => "archivedAt" in row)) result = result.filter((row) => !row.archivedAt);
  if (controls.query) {
    const query = controls.query.toLowerCase();
    result = result.filter((row) => fields.some((field) => String(row[field] ?? "").toLowerCase().includes(query)));
  }
  if (controls.value) {
    const field = document.querySelector(`[data-list="${CSS.escape(key)}"][data-filter="value"]`)?.dataset.field || (key === "activities" ? "scope" : "status");
    result = result.filter((row) => String(row[field]) === controls.value);
  }
  const displayField = key === "audit" ? "action" : key.startsWith("boundary-") ? state.config.collections[key.replace("boundary-", "")]?.display : state.config.collections[key]?.display;
  if (controls.sort === "name-asc") result.sort((a, b) => String(a[displayField] || a.createdAt || "").localeCompare(String(b[displayField] || b.createdAt || "")));
  else if (controls.sort === "name-desc") result.sort((a, b) => String(b[displayField] || b.createdAt || "").localeCompare(String(a[displayField] || a.createdAt || "")));
  else result.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  return result;
}

function rowButtons(key, row) {
  const editable = canEditRow(key, row);
  const canWrite = canWriteCollection(key);
  return `<div class="row-actions"><button class="icon-btn" title="Inspect" aria-label="Inspect ${attr(row.id)}" data-action="detail" data-key="${attr(key)}" data-id="${attr(row.id)}">→</button>${editable ? `<button class="icon-btn" title="Edit" aria-label="Edit ${attr(row.id)}" data-action="edit" data-key="${attr(key)}" data-id="${attr(row.id)}">✎</button>` : ""}${canWrite ? row.archivedAt ? `<button class="icon-btn" title="Restore" aria-label="Restore ${attr(row.id)}" data-action="restore" data-key="${attr(key)}" data-id="${attr(row.id)}">↺</button>` : `<button class="icon-btn" title="Archive" aria-label="Archive ${attr(row.id)}" data-action="archive" data-key="${attr(key)}" data-id="${attr(row.id)}">⌫</button>` : ""}</div>`;
}

function canEditRow(key, row) {
  if (row.archivedAt) return false;
  if (["organizations", "entities", "factors", "actors"].includes(key) && !can("admin")) return false;
  if (key === "factors") return row.status !== "Published";
  if (!can("edit")) return false;
  if (key === "activities") return state.config.editablePeriodStatuses.includes(byId("periods", row.periodId)?.status);
  if (key === "periods") return state.config.editablePeriodStatuses.includes(row.status);
  return true;
}

function canWriteCollection(key) {
  return ["organizations", "entities", "factors", "actors"].includes(key) ? can("admin") : can("edit");
}

function handleListInput(event) {
  const control = event.target.closest("[data-list][data-filter]");
  if (!control) return;
  const key = control.dataset.list;
  listState[key] ||= {};
  listState[key][control.dataset.filter] = control.type === "checkbox" ? control.checked : control.value;
  render();
  const next = main.querySelector(`[data-list="${CSS.escape(key)}"][data-filter="${CSS.escape(control.dataset.filter)}"]`);
  next?.focus();
  if (control.selectionStart !== undefined && next) next.setSelectionRange(control.selectionStart, control.selectionEnd);
}

async function handleActionClick(event) {
  const action = event.target.closest("[data-action]");
  if (!action) return;
  const name = action.dataset.action;
  if (name === "navigate") return navigate(action.dataset.view);
  if (name === "create") return openEntityForm(action.dataset.key);
  if (name === "create-factor-version") return openFactorReplacement(action.dataset.id);
  if (name === "edit") return openEntityForm(action.dataset.key, byId(action.dataset.key, action.dataset.id));
  if (name === "detail") return openDetail(action.dataset.key, byId(action.dataset.key, action.dataset.id));
  if (name === "close-modal") return closeModal();
  if (name === "archive" || name === "restore") return mutateArchive(name, action.dataset.key, action.dataset.id, action);
  if (name === "period-action") return openPeriodAction(action.dataset.periodAction, action.dataset.id);
  if (name === "recalculate") return openRecalculate(action.dataset.id);
  if (name === "publish-factor") return openPublish(action.dataset.id);
  if (name === "download") return downloadFile(action.dataset.url, action.dataset.filename, action);
  if (name === "choose-restore") return document.querySelector("#restore-file")?.click();
}

async function handleInlineSubmit(event) {
  if (event.target.id !== "settings-form") return;
  event.preventDefault();
  const data = formObject(event.target);
  data.trustedProxyAddresses = data.trustedProxyAddresses.split(",").map((item) => item.trim()).filter(Boolean);
  await submitMutation(event.submitter, "/api/workspace", "PATCH", data, "Workspace settings saved.");
}

main.addEventListener("change", async (event) => {
  if (event.target.id !== "restore-file" || !event.target.files?.[0]) return;
  try {
    const snapshot = JSON.parse(await event.target.files[0].text());
    openActionModal("Restore complete workspace", "This replaces all current data after server-side integrity checks.", [
      { name: "confirmation", label: "Type RESTORE ESGSTUFF", type: "text", required: true }
    ], async (values, button) => {
      await submitMutation(button, "/api/import/restore", "POST", { confirmation: values.confirmation, snapshot }, "Workspace restored from backup.");
    }, "Restore workspace", true);
  } catch (error) { toast(`Backup could not be read: ${error.message}`, true); }
  event.target.value = "";
});

function openEntityForm(key, row = null, prefill = null) {
  const config = state.config.collections[key];
  if (!config) return;
  const values = row ? { ...row } : { ...defaultsForForm(key), ...(prefill || {}) };
  const reasonField = row && key === "activities" ? `<div class="field full"><label for="field-changeReason">Calculation change reason</label><textarea id="field-changeReason" name="changeReason"></textarea><span class="help">Required when changing quantity, unit, date, boundary, scope/category, period, or factor. Stored with old/new calculation provenance.</span></div>` : "";
  const fields = config.fields.map((field) => fieldMarkup(field, values[field.name], key)).join("") + reasonField;
  showModal(`${row ? "Edit" : "Add"} ${config.singular.toLowerCase()}`, row ? `Update ${row.id}. Server-side validation and audit history apply.` : "Create a server-backed record in the workspace.", `<form id="entity-form" class="form-grid">${fields}<div id="modal-errors" class="errors full" hidden></div></form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn primary" type="submit" form="entity-form">${row ? "Save changes" : "Create record"}</button>`);
  const form = document.querySelector("#entity-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formObject(form, config.fields);
    try {
      await submitMutation(event.submitter, row ? `/api/${key}/${encodeURIComponent(row.id)}` : `/api/${key}`, row ? "PATCH" : "POST", data, `${config.singular} ${row ? "updated" : "created"}.`, false);
      closeModal();
    } catch (error) { showModalErrors(error); }
  });
  form.addEventListener("change", (event) => refreshDependentOptions(form, key, event.target.name));
  refreshDependentOptions(form, key, "initial");
  form.querySelector("input, select, textarea")?.focus();
}

function openDetail(key, row) {
  if (!row) return;
  const config = state.config.collections[key];
  const details = config.fields.map((field) => `<div class="detail-item"><small>${html(field.label)}</small><strong>${formatField(field, row[field.name]) || "—"}</strong></div>`).join("");
  let extra = "";
  let actions = `<button class="btn" data-action="close-modal">Close</button>`;
  if (key === "activities") {
    extra = activityDetail(row);
    if (canEditRow(key, row)) actions += `<button class="btn" data-action="recalculate" data-id="${attr(row.id)}">Recalculate</button><button class="btn primary" data-action="edit" data-key="activities" data-id="${attr(row.id)}">Edit activity</button>`;
  } else if (key === "periods") {
    extra = periodDetail(row);
    actions += periodActions(row);
  } else if (key === "factors" && can("admin") && row.status === "Draft") {
    actions += `<button class="btn" data-action="edit" data-key="factors" data-id="${attr(row.id)}">Edit draft</button><button class="btn primary" data-action="publish-factor" data-id="${attr(row.id)}">Publish version</button>`;
  } else if (key === "factors" && can("admin") && row.status === "Published") {
    actions += `<button class="btn primary" data-action="create-factor-version" data-id="${attr(row.id)}">Create replacement version</button>`;
  } else if (canEditRow(key, row)) actions += `<button class="btn primary" data-action="edit" data-key="${attr(key)}" data-id="${attr(row.id)}">Edit</button>`;
  showModal(`${config.singular}: ${row[config.display] || row.id}`, `${row.archivedAt ? "Archived" : "Active"} · last updated ${formatDateTime(row.updatedAt)}`, `<div class="detail-grid">${details}</div>${extra}`, actions, true);
}

function activityDetail(row) {
  const recalc = state.recalculations.filter((item) => item.activityId === row.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return `<section style="margin-top:18px"><div class="card-head"><div><h2>Calculation provenance</h2><p>${formatNumber(row.calculation.tonnesCo2e, 6)} allocated tonnes CO2e</p></div></div><div class="detail-grid"><div class="detail-item"><small>Normalized activity</small><strong>${formatNumber(row.calculation.normalizedQuantity, 6)} ${html(row.calculation.normalizedUnit)}</strong></div><div class="detail-item"><small>Conversion</small><strong>${formatNumber(row.calculation.conversionMultiplier, 12)}</strong></div><div class="detail-item"><small>Factor snapshot</small><strong>${html(row.calculation.factorName)} v${html(row.calculation.factorVersion)} · ${formatNumber(row.calculation.factorKgCo2ePerUnit, 8)}</strong></div><div class="detail-item"><small>Ownership allocation</small><strong>${formatNumber(row.calculation.ownershipPct, 2)}%</strong></div></div><p class="formula" style="margin-top:12px">${html(row.calculation.formula)}</p>${row.qualityFlags.length ? `<div class="notice">${row.qualityFlags.map((flag) => `<strong>${html(flag.code.replaceAll("_", " "))}:</strong> ${html(flag.message)}`).join("<br>")}</div>` : ""}${recalc.length ? `<h2>Recalculation history</h2>${auditTimeline(recalc.map((item) => ({ createdAt: item.createdAt, action: `Factor v${item.oldCalculation.factorVersion} → v${item.newCalculation.factorVersion}`, summary: item.reason })))}` : ""}</section>`;
}

function periodDetail(row) {
  const reviews = state.reviews.filter((item) => item.periodId === row.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const snapshots = state.reportSnapshots.filter((item) => item.periodId === row.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const attestations = state.attestations.filter((item) => item.periodId === row.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return `<section style="margin-top:18px"><div class="actions"><button class="btn" data-action="download" data-url="/api/export/reports/${attr(row.id)}.json" data-filename="esgstuff-${attr(row.id)}-report.json">Export report JSON</button></div><h2 style="margin-top:18px">Immutable snapshots</h2>${snapshots.length ? snapshots.map((snapshot) => `<div class="notice info"><strong>Revision ${snapshot.revision}</strong> · ${formatNumber(snapshot.totals.totalTonnesCo2e, 3)} t CO2e · frozen ${formatDateTime(snapshot.createdAt)}<br>${snapshot.inventory.length} activity records · ${snapshot.factorVersions.length} factor versions · ${snapshot.quality.totalFlags} quality flags</div>`).join("") : `<p class="lede">No approved snapshot yet. Live numbers remain working inventory.</p>`}<h2>Review timeline</h2>${reviews.length ? auditTimeline(reviews.map((item) => ({ createdAt: item.createdAt, action: `${item.decision} · revision ${item.revision}`, summary: item.notes }))) : `<p class="lede">No review events yet.</p>`}${attestations.length ? `<h2>Attestations</h2>${attestations.map((item) => `<div class="notice"><strong>${html(item.signerName)}</strong> · ${formatDateTime(item.createdAt)}<br>${html(item.statement)}<br><small>Snapshot ${html(item.snapshotId)} is retained.</small></div>`).join("")}` : ""}</section>`;
}

function periodActions(row) {
  if (row.archivedAt) return "";
  if (["Draft", "Correction"].includes(row.status) && can("edit")) return `<button class="btn primary" data-action="period-action" data-period-action="submit" data-id="${attr(row.id)}">Submit for review</button>`;
  if (row.status === "Submitted" && can("review")) return `<button class="btn" data-action="period-action" data-period-action="request-changes" data-id="${attr(row.id)}">Request changes</button><button class="btn primary" data-action="period-action" data-period-action="approve" data-id="${attr(row.id)}">Approve snapshot</button>`;
  if (row.status === "Approved" && can("review")) return `<button class="btn" data-action="period-action" data-period-action="reopen" data-id="${attr(row.id)}">Reopen correction</button><button class="btn primary" data-action="period-action" data-period-action="attest" data-id="${attr(row.id)}">Attest report</button>`;
  if (row.status === "Attested" && can("review")) return `<button class="btn" data-action="period-action" data-period-action="reopen" data-id="${attr(row.id)}">Reopen correction</button>`;
  return "";
}

function openPeriodAction(action, id) {
  const details = {
    submit: ["Submit reporting period", "The ledger freezes until review completes.", [{ name: "note", label: "Submission note", type: "textarea", required: true }], "Submit inventory"],
    "request-changes": ["Request corrections", "This opens a new editable revision and preserves the review event.", [{ name: "note", label: "Correction instructions", type: "textarea", required: true }], "Request changes"],
    approve: ["Approve frozen snapshot", "Approval captures all calculations, factor versions, quality flags, and evidence references.", [{ name: "note", label: "Approval basis and limitations", type: "textarea", required: true }], "Approve report"],
    attest: ["Attest approved report", "The attestation is immutable and references the approved snapshot.", [{ name: "signerName", label: "Signer name", type: "text", value: state.session.name, required: true }, { name: "statement", label: "Attestation statement", type: "textarea", required: true }], "Record attestation"],
    reopen: ["Reopen for correction", "A new revision becomes editable while prior snapshots and attestations remain immutable.", [{ name: "reason", label: "Correction reason", type: "textarea", required: true }], "Reopen report"]
  }[action];
  openActionModal(details[0], details[1], details[2], async (values, button) => {
    await submitMutation(button, `/api/actions/period-${action}`, "POST", { id, ...values }, `Period action “${action}” completed.`);
    closeModal();
  }, details[3], ["approve", "attest", "reopen"].includes(action));
}

function openRecalculate(id) {
  const activity = byId("activities", id);
  const factors = compatibleFactorsForActivity(activity);
  const factorOptions = factors.length ? factors.map((factor) => [factor.id, `${factor.name} v${factor.version} · ${factor.kgCo2ePerUnit} ${factor.factorUnit}`]) : [["", "No compatible published factor"]];
  openActionModal("Recalculate activity", factors.length ? "Choose an explicitly compatible factor version. The old and new calculation snapshots remain in provenance." : "No published factor matches this activity's scope, category, date, unit, and site geography. Publish a compatible version first.", [{ name: "factorId", label: "Published factor version", type: "select", options: factorOptions, value: factors.some((factor) => factor.id === activity.factorId) ? activity.factorId : factors[0]?.id || "", required: true }, { name: "reason", label: "Reason for recalculation", type: "textarea", required: true }], async (values, button) => {
    await submitMutation(button, "/api/actions/activity-recalculate", "POST", { id, ...values }, "Activity recalculated with provenance.");
    closeModal();
  }, "Recalculate");
}

function openPublish(id) {
  const factor = byId("factors", id);
  openActionModal("Publish factor version", `Publishing ${factor.name} v${factor.version} makes it selectable and permanently immutable.`, [{ name: "confirmation", label: "Type PUBLISH", type: "text", required: true }], async (values, button) => {
    if (values.confirmation !== "PUBLISH") throw new Error("Confirmation must exactly match PUBLISH.");
    await submitMutation(button, "/api/actions/factor-publish", "POST", { id }, "Factor version published and frozen.");
    closeModal();
  }, "Publish factor");
}

function openFactorReplacement(id) {
  const source = byId("factors", id);
  const versions = state.factors.filter((row) => row.familyId === source.familyId).map((row) => Number(row.version));
  const fields = Object.fromEntries(state.config.collections.factors.fields.map((field) => [field.name, source[field.name]]));
  fields.version = Math.max(...versions, 0) + 1;
  fields.source = `${source.source} — successor review required`;
  fields.methodology = `${source.methodology}\nSuccessor to ${source.name} v${source.version}; confirm source, validity, and multiplier before publishing.`;
  openEntityForm("factors", null, fields);
}

function openActionModal(title, description, fields, onSubmit, submitLabel, danger = false) {
  showModal(title, description, `<form id="action-form" class="form-grid">${fields.map((field) => actionField(field)).join("")}<div id="modal-errors" class="errors full" hidden></div></form>`, `<button class="btn" data-action="close-modal">Cancel</button><button class="btn ${danger ? "danger" : "primary"}" type="submit" form="action-form">${html(submitLabel)}</button>`);
  const form = document.querySelector("#action-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await onSubmit(formObject(form), event.submitter); } catch (error) { showModalErrors(error); }
  });
  form.querySelector("input, select, textarea")?.focus();
}

function actionField(field) {
  if (field.type === "select") return `<div class="field full"><label for="action-${attr(field.name)}">${html(field.label)}</label><select id="action-${attr(field.name)}" name="${attr(field.name)}" ${field.required ? "required" : ""}>${field.options.map(([value, label]) => `<option value="${attr(value)}" ${value === field.value ? "selected" : ""}>${html(label)}</option>`).join("")}</select></div>`;
  if (field.type === "textarea") return `<div class="field full"><label for="action-${attr(field.name)}">${html(field.label)}</label><textarea id="action-${attr(field.name)}" name="${attr(field.name)}" ${field.required ? "required" : ""}></textarea></div>`;
  return `<div class="field full"><label for="action-${attr(field.name)}">${html(field.label)}</label><input id="action-${attr(field.name)}" name="${attr(field.name)}" type="${attr(field.type)}" value="${attr(field.value || "")}" ${field.required ? "required" : ""}></div>`;
}

function fieldMarkup(field, value, key) {
  const id = `field-${field.name}`;
  const full = field.type === "textarea" || ["description", "methodology", "evidenceNote", "qualityPolicy"].includes(field.name) ? " full" : "";
  if (field.type === "boolean") return `<label class="field checkbox${full}"><input id="${attr(id)}" name="${attr(field.name)}" type="checkbox" ${value ? "checked" : ""}><span>${html(field.label)}</span></label>`;
  if (field.type === "textarea") return `<div class="field${full}"><label for="${attr(id)}">${html(field.label)}</label><textarea id="${attr(id)}" name="${attr(field.name)}" ${field.required ? "required" : ""}>${html(value || "")}</textarea></div>`;
  if (field.type === "select") return `<div class="field${full}"><label for="${attr(id)}">${html(field.label)}</label><select id="${attr(id)}" name="${attr(field.name)}" ${field.required ? "required" : ""}>${!field.required ? `<option value="">None</option>` : ""}${field.options.map((option) => `<option value="${attr(option)}" ${String(value) === String(option) ? "selected" : ""}>${html(option)}</option>`).join("")}</select></div>`;
  if (field.type === "relation") {
    let options = state[field.collection].filter((row) => !row.archivedAt || row.id === value);
    if (key === "activities" && field.name === "periodId") options = options.filter((row) => state.config.editablePeriodStatuses.includes(row.status) || row.id === value);
    if (key === "activities" && field.name === "factorId") options = options.filter((row) => row.status === "Published" && (!row.archivedAt || row.id === value));
    const display = state.config.collections[field.collection].display;
    return `<div class="field${full}"><label for="${attr(id)}">${html(field.label)}</label><select id="${attr(id)}" name="${attr(field.name)}" data-relation="${attr(field.collection)}" ${field.required ? "required" : ""}><option value="">${field.required ? "Select…" : "None"}</option>${options.map((row) => `<option value="${attr(row.id)}" ${row.id === value ? "selected" : ""}>${html(row[display])}${row.status ? ` · ${html(row.status)}` : ""}</option>`).join("")}</select></div>`;
  }
  const type = field.type === "tags" ? "text" : field.type;
  const rendered = field.type === "tags" && Array.isArray(value) ? value.join(", ") : value ?? "";
  const step = field.type === "number" ? "step=\"any\"" : "";
  const range = field.type === "number" ? `min="${field.min}" max="${field.max}"` : "";
  return `<div class="field${full}"><label for="${attr(id)}">${html(field.label)}</label><input id="${attr(id)}" name="${attr(field.name)}" type="${attr(type)}" value="${attr(rendered)}" ${field.required ? "required" : ""} ${step} ${range}>${field.type === "tags" ? `<span class="help">Separate multiple values with commas.</span>` : ""}</div>`;
}

function refreshDependentOptions(form, key, changedField = "") {
  if (!["activities", "factors", "targets"].includes(key)) return;
  const scope = form.elements.scope?.value;
  const category = form.elements.category;
  if (category && scope) {
    const allowed = state.config.scopeCategories[scope] || [];
    const current = category.value;
    category.innerHTML = allowed.map((value) => `<option value="${attr(value)}" ${value === current ? "selected" : ""}>${html(value)}</option>`).join("");
  }
  if (key === "activities") {
    const period = byId("periods", form.elements.periodId.value);
    if (changedField === "periodId") {
      const currentDate = form.elements.occurrenceDate.value;
      if (period && (!validIsoDate(currentDate) || currentDate < period.startDate || currentDate > period.endDate)) form.elements.occurrenceDate.value = defaultDateForPeriod(period);
    }
    const entity = form.elements.entityId;
    const currentEntity = entity.value;
    const entityOptions = state.entities.filter((row) => !row.archivedAt && (!period || row.organizationId === period.organizationId));
    const selectedEntity = entityOptions.some((row) => row.id === currentEntity) ? currentEntity : entityOptions[0]?.id || "";
    entity.innerHTML = `<option value="">Select…</option>${entityOptions.map((row) => `<option value="${attr(row.id)}" ${row.id === selectedEntity ? "selected" : ""}>${html(row.name)}</option>`).join("")}`;
    const supplier = form.elements.supplierId;
    const currentSupplier = supplier.value;
    const supplierOptions = state.suppliers.filter((row) => !row.archivedAt && (!period || row.organizationId === period.organizationId));
    const selectedSupplier = supplierOptions.some((row) => row.id === currentSupplier) ? currentSupplier : "";
    supplier.innerHTML = `<option value="">None</option>${supplierOptions.map((row) => `<option value="${attr(row.id)}" ${row.id === selectedSupplier ? "selected" : ""}>${html(row.name)}</option>`).join("")}`;
    const site = form.elements.siteId;
    const currentSite = site.value;
    const siteOptions = state.sites.filter((row) => !row.archivedAt && row.entityId === form.elements.entityId.value);
    const selectedSite = siteOptions.some((row) => row.id === currentSite) ? currentSite : siteOptions[0]?.id || "";
    site.innerHTML = `<option value="">Select…</option>${siteOptions.map((row) => `<option value="${attr(row.id)}" ${row.id === selectedSite ? "selected" : ""}>${html(row.name)} · ${html(row.gridRegion)}</option>`).join("")}`;
    const factor = form.elements.factorId;
    const current = factor.value;
    let draft = activityValuesFromForm(form);
    let options = compatibleFactorsForActivity(draft);
    if (!options.some((row) => row.id === current) && changedField !== "unit") {
      const candidates = compatibleFactorsForActivity(draft, { ignoreUnit: true });
      if (candidates.length) {
        const next = candidates[0];
        if (clientUnitConversion(form.elements.unit.value, next.activityUnit) === null) form.elements.unit.value = next.activityUnit;
        draft = activityValuesFromForm(form);
        options = compatibleFactorsForActivity(draft);
      }
    }
    const selectedFactor = options.some((row) => row.id === current) ? current : options[0]?.id || "";
    factor.innerHTML = options.length ? `<option value="">Select…</option>${options.map((row) => `<option value="${attr(row.id)}" ${row.id === selectedFactor ? "selected" : ""}>${html(row.name)} v${row.version} · ${html(row.activityUnit)} · valid ${html(row.validFrom)}–${html(row.validTo)}</option>`).join("")}` : `<option value="">No compatible published factor</option>`;
    let help = form.querySelector("#factor-compatibility-help");
    if (!help) {
      help = document.createElement("span");
      help.id = "factor-compatibility-help";
      help.className = "help";
      factor.insertAdjacentElement("afterend", help);
    }
    help.textContent = options.length ? `${options.length} published factor${options.length === 1 ? "" : "s"} match period, boundary, scope, category, date, unit, and geography.` : "No published factor matches the selected period, boundary, scope, category, date, unit, and site geography.";
    factor.setAttribute("aria-describedby", help.id);
  }
  if (key === "targets") {
    const baseline = form.elements.baselinePeriodId;
    const current = baseline.value;
    const options = state.periods.filter((row) => !row.archivedAt && row.organizationId === form.elements.organizationId.value);
    const selected = options.some((row) => row.id === current) ? current : options[0]?.id || "";
    baseline.innerHTML = `<option value="">Select…</option>${options.map((row) => `<option value="${attr(row.id)}" ${row.id === selected ? "selected" : ""}>${html(row.label)} · ${html(row.status)}</option>`).join("")}`;
  }
}

function defaultsForForm(key) {
  const values = {};
  const config = state.config.collections[key];
  for (const field of config.fields) {
    if (field.type === "boolean") values[field.name] = field.name === "active";
    else if (field.type === "select") values[field.name] = field.options[0];
    else if (field.type === "relation") {
      let options = state[field.collection].filter((row) => !row.archivedAt);
      if (key === "activities" && field.name === "periodId") options = options.filter((row) => state.config.editablePeriodStatuses.includes(row.status));
      if (key === "activities" && field.name === "factorId") options = options.filter((row) => row.status === "Published");
      values[field.name] = field.required ? options[0]?.id || "" : "";
    } else if (field.type === "tags") values[field.name] = field.name === "scopes" ? ["Scope 1", "Scope 2"] : [];
    else values[field.name] = "";
  }
  if (key === "factors") { values.version = 1; values.uncertaintyPct = 10; values.factorUnit = "kg CO2e/unit"; }
  if (key === "targets") { values.targetYear = 2030; values.reductionPct = 30; }
  if (key === "entities") values.ownershipPct = 100;
  if (key === "activities") {
    values.quality = "Medium";
    values.estimated = false;
    const period = byId("periods", values.periodId);
    values.occurrenceDate = defaultDateForPeriod(period);
    const site = state.sites.find((row) => !row.archivedAt && row.entityId === values.entityId);
    values.siteId = site?.id || "";
    const factor = compatibleFactorsForActivity(values, { ignoreUnit: true })[0];
    if (factor) {
      values.unit = factor.activityUnit;
      values.factorId = factor.id;
    } else values.factorId = "";
  }
  return values;
}

function activityValuesFromForm(form) {
  return {
    periodId: form.elements.periodId?.value || "",
    entityId: form.elements.entityId?.value || "",
    siteId: form.elements.siteId?.value || "",
    scope: form.elements.scope?.value || "",
    category: form.elements.category?.value || "",
    occurrenceDate: form.elements.occurrenceDate?.value || "",
    unit: form.elements.unit?.value || ""
  };
}

function compatibleFactorsForActivity(activity, { ignoreUnit = false } = {}) {
  const site = byId("sites", activity.siteId);
  const entity = byId("entities", activity.entityId);
  const period = byId("periods", activity.periodId);
  if ((activity.siteId && (!site || site.archivedAt)) || (activity.entityId && (!entity || entity.archivedAt)) || (activity.periodId && (!period || period.archivedAt))) return [];
  if (site && entity && site.entityId !== entity.id) return [];
  if (period && entity && period.organizationId !== entity.organizationId) return [];
  if (period && validIsoDate(activity.occurrenceDate) && (activity.occurrenceDate < period.startDate || activity.occurrenceDate > period.endDate)) return [];
  return state.factors
    .filter((factor) => factor.status === "Published" && !factor.archivedAt)
    .filter((factor) => factor.scope === activity.scope && factor.category === activity.category)
    .filter((factor) => !validIsoDate(activity.occurrenceDate) || (activity.occurrenceDate >= factor.validFrom && activity.occurrenceDate <= factor.validTo))
    .filter((factor) => ignoreUnit || !activity.unit || clientUnitConversion(activity.unit, factor.activityUnit) !== null)
    .filter((factor) => activity.scope !== "Scope 2" || !site || !/^[A-Z]{2}-[A-Z0-9]+$/i.test(factor.geography) || factor.geography.toUpperCase() === site.gridRegion.toUpperCase())
    .sort((left, right) => Number(right.version) - Number(left.version) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
}

function clientUnitConversion(from, to) {
  for (const units of compatibleUnitGroups) if (units[from] && units[to]) return units[from] / units[to];
  return null;
}

function validIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
}

function defaultDateForPeriod(period) {
  if (!period) return "";
  const today = new Date().toISOString().slice(0, 10);
  return today < period.startDate ? period.startDate : today > period.endDate ? period.endDate : today;
}

function formObject(form, fields = null) {
  const data = Object.fromEntries(new FormData(form).entries());
  if (fields) {
    for (const field of fields) {
      if (field.type === "boolean") data[field.name] = form.elements[field.name]?.checked || false;
      if (field.type === "number") data[field.name] = data[field.name] === "" ? null : Number(data[field.name]);
      if (field.type === "tags") data[field.name] = String(data[field.name] || "").split(",").map((item) => item.trim()).filter(Boolean);
    }
  }
  return data;
}

async function mutateArchive(operation, key, id, button) {
  if (operation === "archive" && !confirm(`Archive ${id}? Historical references and audit events remain.`)) return;
  try { await submitMutation(button, `/api/${key}/${encodeURIComponent(id)}/${operation}`, "POST", {}, `${state.config.collections[key].singular} ${operation === "archive" ? "archived" : "restored"}.`, false); }
  catch (error) { toast(error.message, true); }
}

async function submitMutation(button, path, method, body, success, catchError = true) {
  try {
    await withBusy(button, async () => {
      state = await api(path, { method, body });
      syncShellState();
      render();
      toast(success);
    });
  } catch (error) {
    if (catchError) toast(error.message, true);
    throw error;
  }
}

async function downloadFile(url, filename, button) {
  try {
    await withBusy(button, async () => {
      const response = await fetch(url, { headers: actorHeaders() });
      if (!response.ok) throw new Error(await errorFromResponse(response));
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
      toast(`${filename} downloaded.`);
    });
  } catch (error) { toast(error.message, true); }
}

async function api(path, options = {}) {
  const headers = actorHeaders(options.actorOverride);
  if (options.method && options.method !== "GET") headers["content-type"] = "application/json";
  const response = await fetch(path, { method: options.method || "GET", headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  if (!response.ok) throw new Error(await errorFromResponse(response));
  return response.json();
}

function actorHeaders(override = selectedActorId) {
  return override ? { "x-esgstuff-actor-id": override } : {};
}

async function errorFromResponse(response) {
  try { const data = await response.json(); return data.errors?.join(" ") || `Request failed (${response.status}).`; }
  catch { return `Request failed (${response.status}).`; }
}

function showModal(title, description, body, footer, wide = false) {
  modalRoot.innerHTML = `<div class="modal-backdrop" role="presentation"><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">${html(title)}</h2><p>${html(description)}</p></div><button class="modal-close" data-action="close-modal" aria-label="Close">×</button></header><div class="modal-body">${body}</div><footer class="modal-foot">${footer}</footer></section></div>`;
  modalRoot.querySelector(".modal-backdrop").addEventListener("mousedown", (event) => { if (event.target === event.currentTarget) closeModal(); });
}

function closeModal() { modalRoot.replaceChildren(); }

function showModalErrors(error) {
  const node = document.querySelector("#modal-errors");
  if (!node) return toast(error.message, true);
  node.hidden = false;
  node.textContent = error.message;
}

function metric(label, value, helper, featured = false) {
  return `<article class="metric ${featured ? "featured" : ""}"><span class="metric-label">${html(label)}</span><strong>${html(value)}</strong><small>${html(helper)}</small></article>`;
}

function scopeSummary(byScope) {
  return `<div class="scope-legend">${Object.entries(byScope).map(([scope, value]) => `<div class="scope-box"><span>${html(scope)}${scope === "Scope 2" ? " · location" : ""}</span><strong>${formatNumber(value, 1)} t</strong></div>`).join("")}</div>`;
}

function breakdown(rows, limit) {
  if (!rows.length) return `<p class="lede">No calculated records in this period.</p>`;
  const max = Math.max(...rows.map((row) => row.tonnesCo2e), 1);
  return `<div class="breakdown">${rows.slice(0, limit).map((row) => `<div class="breakdown-row"><span>${html(row.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(1, (row.tonnesCo2e / max) * 100)}%"></div></div><strong>${formatNumber(row.tonnesCo2e, 1)} t</strong></div>`).join("")}</div>`;
}

function targetMini(rows) {
  if (!rows.length) return `<p class="lede">No active targets.</p>`;
  return `<div class="target-list">${rows.slice(0, 3).map((row) => `<div class="target"><div class="target-top"><strong>${html(row.name)}</strong><span class="pill ${row.status === "On trajectory" ? "status-approved" : "status-correction"}">${html(row.status)}</span></div><p>${formatNumber(row.reductionAchievedPct, 1)}% reduction versus ${formatNumber(row.expectedReductionPct, 1)}% linear expectation</p></div>`).join("")}</div>`;
}

function auditTimeline(rows) {
  if (!rows.length) return `<p class="lede">No events recorded.</p>`;
  return `<div class="timeline">${rows.map((row) => `<div class="timeline-item"><span class="timeline-dot"></span><div><strong>${html(row.action)}</strong><p>${html(row.summary)} · ${formatDateTime(row.createdAt)}</p></div></div>`).join("")}</div>`;
}

function emptyState(title, message, action = "") {
  return `<div class="empty"><div><strong>${html(title)}</strong><p>${html(message)}</p>${action}</div></div>`;
}

function formatField(field, value) {
  if (field.type === "relation") return html(byId(field.collection, value)?.[state.config.collections[field.collection].display] || value || "—");
  if (field.type === "boolean") return value ? "Yes" : "No";
  if (field.type === "tags") return html((value || []).join(", ") || "—");
  if (field.type === "number") return value === null || value === "" ? "—" : formatNumber(value, 4);
  return html(value || "—");
}

function configSearchFields(key) {
  return state.config.collections[key].fields.map((field) => field.name);
}

function labelPlural(key) {
  const known = { organizations: "Organizations", entities: "Legal entities", sites: "Sites", suppliers: "Suppliers", targets: "Targets", actors: "Actors", activities: "Activities", periods: "Periods", factors: "Factors", audit: "Audit entries" };
  return known[key.replace("boundary-", "")] || key;
}

function byId(key, id) { return state[key]?.find((row) => row.id === id) || null; }
function can(permission) {
  const role = state.session.role;
  if (permission === "admin") return role === "admin";
  if (permission === "review") return ["admin", "reviewer"].includes(role);
  if (permission === "edit") return ["admin", "editor"].includes(role);
  return true;
}

function formatNumber(value, digits = 2) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(Number(value || 0));
}
function formatDateTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value || "—") : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
function slug(value) { return String(value || "").toLowerCase().replaceAll(/[^a-z0-9]+/g, "-"); }
function html(value) { return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;"); }
function attr(value) { return html(value); }

async function withBusy(button, work) {
  if (!button) return work();
  const prior = button.disabled;
  button.disabled = true;
  try { return await work(); } finally { button.disabled = prior; }
}

function toast(message, error = false) {
  const node = document.createElement("div");
  node.className = `toast${error ? " error" : ""}`;
  node.textContent = message;
  document.querySelector("#toast-region").append(node);
  setTimeout(() => node.remove(), 4500);
}

function renderFatal(error) {
  main.innerHTML = `<div class="error-state"><h1>Ledger unavailable</h1><p>${html(error.message)}</p><button class="btn primary" id="retry-load">Retry</button></div>`;
  document.querySelector("#retry-load").addEventListener("click", boot, { once: true });
}
