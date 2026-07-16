import { APP_CONFIG } from "./config.js";
import {
  activitiesToCsv,
  archiveEntity,
  clone,
  collectionKeys,
  createEntity,
  exportReport,
  exportSnapshot,
  getCollectionConfig,
  importSnapshot,
  isSafeId,
  publishFactor,
  recalculateActivity,
  restoreEntity,
  shapeState,
  transitionPeriod,
  updateEntity,
  updateWorkspace
} from "./domain.js";
import { mutateDb, readDb } from "./store.js";

const collections = new Set(collectionKeys());
const mutationMethods = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const editorRoles = ["admin", "editor"];
const reviewerRoles = ["admin", "reviewer"];
const securityHeaders = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "cross-origin-resource-policy": "same-origin"
};

export async function handleApi(req, res, url) {
  try {
    if (req.method === "GET" && url.pathname === "/api/health") return sendJson(res, 200, { ok: true, product: APP_CONFIG.slug, schemaVersion: APP_CONFIG.schemaVersion });
    const initialDb = await readDb();
    if (mutationMethods.has(req.method)) enforceMutationIntegrity(req, initialDb);
    const actor = resolveActor(req, initialDb);

    if (req.method === "GET" && url.pathname === "/api/state") return sendJson(res, 200, { ...shapeState(initialDb), session: actor });

    if (req.method === "GET" && url.pathname === "/api/export/backup.json") {
      requireRole(actor, ["admin"], "Complete backups require an administrator.");
      return download(res, "esgstuff-complete-backup.json", "application/json", `${JSON.stringify(exportSnapshot(initialDb), null, 2)}\n`);
    }

    if (req.method === "GET" && url.pathname === "/api/export/activities.csv") {
      requireRole(actor, APP_CONFIG.roles, "Ledger exports require an active workspace actor.");
      const periodId = url.searchParams.get("periodId") || "";
      if (periodId && !isSafeId(periodId)) throw new RequestError("Period filter is invalid.", 400);
      return download(res, `esgstuff-activities${periodId ? `-${periodId}` : ""}.csv`, "text/csv", activitiesToCsv(initialDb, periodId));
    }

    const reportExport = url.pathname.match(/^\/api\/export\/reports\/([^/]+)\.json$/);
    if (req.method === "GET" && reportExport) {
      const periodId = decodeId(reportExport[1]);
      const report = exportReport(initialDb, periodId);
      if (!report) throw new RequestError("Reporting period was not found.", 404);
      return download(res, `esgstuff-${periodId}-report.json`, "application/json", `${JSON.stringify(report, null, 2)}\n`);
    }

    if (req.method === "POST" && url.pathname === "/api/import/restore") {
      requireRole(actor, ["admin"], "Complete restore requires an administrator.");
      const body = await readJson(req);
      return mutate(res, actor, (db) => importSnapshot(db, body, actor));
    }

    if (req.method === "PATCH" && url.pathname === "/api/workspace") {
      requireRole(actor, ["admin"], "Workspace settings require an administrator.");
      const body = await readJson(req);
      return mutate(res, actor, (db) => updateWorkspace(db, body, actor));
    }

    if (req.method === "POST" && url.pathname === "/api/actions/factor-publish") {
      requireRole(actor, ["admin"], "Publishing factor versions requires an administrator.");
      const body = await readJson(req);
      return mutate(res, actor, (db) => publishFactor(db, body, actor));
    }

    if (req.method === "POST" && url.pathname === "/api/actions/activity-recalculate") {
      requireRole(actor, editorRoles, "Recalculation requires an editor or administrator.");
      const body = await readJson(req);
      return mutate(res, actor, (db) => recalculateActivity(db, body, actor));
    }

    const periodAction = url.pathname.match(/^\/api\/actions\/period-(submit|request-changes|approve|attest|reopen)$/);
    if (req.method === "POST" && periodAction) {
      const action = periodAction[1];
      requireRole(actor, ["submit"].includes(action) ? editorRoles : reviewerRoles, action === "submit" ? "Submitting requires an editor or administrator." : "Review transitions require a reviewer or administrator.");
      const body = await readJson(req);
      return mutate(res, actor, (db) => transitionPeriod(db, action, body, actor));
    }

    const root = url.pathname.match(/^\/api\/([a-zA-Z0-9]+)$/);
    if (root && req.method === "POST" && collections.has(root[1])) {
      const key = root[1];
      authorizeCollectionWrite(actor, key);
      const body = await readJson(req);
      return mutate(res, actor, (db) => createEntity(db, key, body, actor));
    }

    const item = url.pathname.match(/^\/api\/([a-zA-Z0-9]+)\/([^/]+)(?:\/(archive|restore))?$/);
    if (item && collections.has(item[1])) {
      const [, key, encodedId, operation] = item;
      const id = decodeId(encodedId);
      if (req.method === "GET" && !operation) {
        const row = initialDb[key].find((entry) => entry.id === id);
        if (!row) throw new RequestError(`${getCollectionConfig(key).singular} was not found.`, 404);
        return sendJson(res, 200, row);
      }
      authorizeCollectionWrite(actor, key);
      if (req.method === "PATCH" && !operation) {
        const body = await readJson(req);
        return mutate(res, actor, (db) => updateEntity(db, key, id, body, actor));
      }
      if (req.method === "POST" && operation === "archive") return mutate(res, actor, (db) => archiveEntity(db, key, id, actor));
      if (req.method === "POST" && operation === "restore") return mutate(res, actor, (db) => restoreEntity(db, key, id, actor));
    }

    return sendJson(res, 404, { errors: ["Route was not found."] });
  } catch (error) {
    if (error instanceof RequestError) return sendJson(res, error.status, { errors: [error.message] });
    console.error(error);
    return sendJson(res, 500, { errors: ["Unexpected server error."] });
  }
}

export function resolveActor(req, db) {
  const actorId = cleanHeader(header(req, "x-esgstuff-actor-id"));
  const trustProxy = trustedProxyAuthEnabled();
  if (trustProxy && !isTrustedPeer(req.socket?.remoteAddress, db.workspace.trustedProxyAddresses)) throw new RequestError("Actor identity was supplied by an untrusted network peer.", 403);
  if (trustProxy && !actorId) throw new RequestError("Trusted proxy actor identity is required.", 401);
  if (actorId && !isSafeId(actorId)) throw new RequestError("Actor identity is invalid.", 400);
  const selected = actorId ? db.actors.find((row) => row.id === actorId) : db.actors.find((row) => row.role === "admin" && row.active && !row.archivedAt);
  if (!selected || selected.archivedAt || !selected.active || !APP_CONFIG.roles.includes(selected.role)) throw new RequestError("Actor identity is unknown or inactive.", 403);
  return { id: selected.id, name: selected.name, email: selected.email, role: selected.role, authMode: trustProxy ? "trusted-proxy" : "local-selector" };
}

export function trustedProxyAuthEnabled() {
  return /^(?:1|true|yes)$/i.test(String(process.env.ESGSTUFF_TRUST_PROXY_AUTH || ""));
}

export function isTrustedPeer(address, configured = []) {
  const normalized = String(address || "").replace(/^::ffff:/, "");
  return ["127.0.0.1", "::1", ...configured].includes(normalized) || (normalized === "::1" && configured.includes("0:0:0:0:0:0:0:1"));
}

export function enforceMutationIntegrity(req, db = null) {
  const contentType = header(req, "content-type").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new RequestError("State-changing requests require Content-Type: application/json.", 415);
  const fetchSite = header(req, "sec-fetch-site").toLowerCase();
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) throw new RequestError("Cross-origin state-changing requests are forbidden.", 403);
  const origin = header(req, "origin");
  if (!origin) return;
  let actual;
  try { actual = new URL(origin).origin; } catch { throw new RequestError("Request Origin is invalid.", 403); }
  if (actual !== expectedOrigin(req, db)) throw new RequestError("Cross-origin state-changing requests are forbidden.", 403);
}

export async function readJson(req) {
  let body = "";
  let bytes = 0;
  const limit = maxRequestBytes();
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > limit) throw new RequestError(`Request body exceeds the configured ${limit / 1_000_000} MB limit.`, 413);
    body += chunk;
  }
  if (!body.trim()) return {};
  try { return JSON.parse(body); } catch { throw new RequestError("Request body must contain valid JSON.", 400); }
}

export function sendJson(res, status, payload) {
  res.writeHead(status, { ...securityHeaders, "content-type": "application/json; charset=utf-8" });
  res.end(`${JSON.stringify(payload)}\n`);
}

function authorizeCollectionWrite(actor, key) {
  if (["actors", "factors", "organizations", "entities"].includes(key)) return requireRole(actor, ["admin"], `${getCollectionConfig(key).singular} management requires an administrator.`);
  requireRole(actor, editorRoles, "Editing this ledger requires an editor or administrator.");
}

function requireRole(actor, allowed, message) {
  if (!allowed.includes(actor.role)) throw new RequestError(message, 403);
}

async function mutate(res, actor, mutator) {
  const result = await mutateDb(mutator);
  if (!result.ok) return sendJson(res, result.status || 400, { errors: result.errors });
  const state = await readDb();
  const responseActorRow = state.actors.find((row) => row.id === actor.id && row.active && !row.archivedAt) || state.actors.find((row) => row.role === "admin" && row.active && !row.archivedAt);
  const responseActor = { id: responseActorRow.id, name: responseActorRow.name, email: responseActorRow.email, role: responseActorRow.role, authMode: actor.authMode };
  return sendJson(res, result.status || 200, { ...shapeState(state), session: responseActor, mutation: result.value });
}

function expectedOrigin(req, db) {
  const trustProxy = trustedProxyAuthEnabled() && isTrustedPeer(req.socket?.remoteAddress, db?.workspace?.trustedProxyAddresses || []);
  const proto = trustProxy ? header(req, "x-forwarded-proto").split(",", 1)[0].trim() : "";
  const forwardedHost = trustProxy ? header(req, "x-forwarded-host").split(",", 1)[0].trim() : "";
  const protocol = proto || (req.socket?.encrypted ? "https" : "http");
  const host = forwardedHost || header(req, "host");
  try { return new URL(`${protocol}://${host}`).origin; } catch { throw new RequestError("Request host is invalid.", 400); }
}

function maxRequestBytes() {
  const value = Number(process.env.ESGSTUFF_MAX_IMPORT_MB || 25);
  const mb = Number.isFinite(value) && value >= 1 && value <= 250 ? value : 25;
  return Math.floor(mb * 1_000_000);
}

function decodeId(value) {
  let decoded;
  try { decoded = decodeURIComponent(value); } catch { throw new RequestError("Record ID is invalid.", 400); }
  if (!isSafeId(decoded)) throw new RequestError("Record ID is invalid.", 400);
  return decoded;
}

function cleanHeader(value) {
  return String(value || "").replace(/[\r\n\0]/g, "").trim();
}

function header(req, name) {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] || "" : String(value || "");
}

function download(res, filename, contentType, body) {
  res.writeHead(200, { ...securityHeaders, "content-type": `${contentType}; charset=utf-8`, "content-disposition": `attachment; filename="${filename}"` });
  res.end(body);
}

export class RequestError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
