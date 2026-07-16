# ESGStuff Product Specification

## Product intent

ESGStuff is a free, self-hosted carbon accounting and disclosure workspace that replaces the core inventory, calculation, review, target, and audit workflows sold by Watershed, Workiva Carbon, Sweep, and Persefoni. It is built for operators who need defensible greenhouse-gas inventories without surrendering activity data to a proprietary platform or paying per-user and consultant-shaped fees.

**Anti-lock-in headline:** Own the ledger. See every factor. Export every calculation.

The core product runs with Node.js 24 and local atomic JSON storage. It requires no paid API, hosted identity provider, external database, or cloud account. Every derived tonne of CO2e must trace back to an activity record, factor version, conversion, calculation formula, and actor-visible audit event.

## Pain and pricing problem

Paid carbon platforms bundle opaque factor libraries, per-seat pricing, consulting dependencies, and hard-to-extract evidence. Teams often cannot reproduce a historical number after a factor changes, distinguish estimated data from supplier-specific data, or move a complete inventory—including review history—to another system. ESGStuff makes provenance and portability first-class: versioned factors are never mutated in place, approved reports freeze their calculation snapshot, terminal attestations are append-only, and a complete JSON backup can restore the workspace.

## Roles and trust model

- **Admin:** workspace settings, actors, factor versions, organization hierarchy, restore, all workflow actions.
- **Editor:** create and edit sites, periods, activities, evidence metadata, suppliers, and targets; submit reports.
- **Reviewer:** review submitted reports, request corrections, approve, and attest.
- **Viewer:** read dashboards, reports, activities, audit history, and exports.
- Local mode identifies an actor from an explicit local actor selector. Trusted-proxy mode accepts an actor header only from configured loopback/trusted proxy addresses. The server validates actor existence and active status on every mutation.
- All state-changing requests must be same-origin and use JSON content types. Cross-site mutation attempts are rejected.

## Exact workflows

1. **Configure the reporting boundary**
   - Create an organization, legal entities, and operating sites with country, grid region, ownership percentage, and status.
   - Archive and restore entities/sites without deleting historical links.
   - Search, filter, sort, inspect, and edit each hierarchy level.
2. **Open a reporting period**
   - Create a non-overlapping period for an organization with start/end dates and methodology notes.
   - Draft periods accept activity changes; submitted/approved/attested periods are frozen.
   - A reviewer can request correction; an admin/reviewer can reopen with a mandatory reason while preserving terminal history.
3. **Manage versioned emission factors**
   - Add a factor version with scope, category, geography, activity unit, factor unit, kg CO2e multiplier, validity dates, source, methodology, and uncertainty.
   - Publishing makes a factor selectable. Published factors are immutable; replacements are new versions.
   - The server rejects unit-incompatible or date-invalid factor use.
4. **Capture activity and evidence**
   - Add activity records tied to a period, site/entity, supplier, category, quantity, unit, occurrence date, factor version, evidence references, data source, and quality dimensions.
   - The server validates boundary membership, period dates, permitted scope/category pairings, canonical unit conversions, and factor compatibility.
   - CO2e is calculated deterministically as normalized activity quantity multiplied by the frozen factor value, with ownership allocation where applicable.
5. **Recalculate with provenance**
   - Recalculate one record or an editable period against an explicitly chosen compatible factor version.
   - Store old/new factor versions, normalized quantities, formula, result, actor, timestamp, and reason. Never silently rewrite provenance.
6. **Resolve data quality**
   - Surface missing evidence, estimates, low-quality sources, high factor uncertainty, boundary gaps, and stale factors as computed flags.
   - Dashboard quality scores are deterministic counts/weights, not green marketing claims.
7. **Review, approve, attest, correct**
   - Editors submit complete draft periods. Submission fails on blocking integrity errors.
   - Reviewers request changes or approve with notes. Approval freezes a complete report/calculation snapshot.
   - Reviewers/admins attest approved reports with a signed-name statement. Approval and attestation records are immutable terminal history.
   - Corrections create a reasoned reopen event and a new revision while retaining prior frozen snapshots and attestations.
8. **Track targets**
   - Create absolute or intensity targets by scope/category, baseline period, target year, reduction percentage, optional denominator, and owner.
   - Compute baseline, current progress, required trajectory, and status from actual period inventories; allow archive/edit while draft.
9. **Analyze inventory**
   - Dashboard totals and trends by scope, category, supplier, entity, site, factor, and period.
   - Make Scope 2 location-based values explicit and avoid unsupported market-based claims.
   - Search/filter/sort activity and factor tables with detail/edit/archive flows.
10. **Port data**
    - Export activities and calculated results to CSV.
    - Export reports and complete workspace backups to JSON.
    - Validate and atomically restore a complete backup with schema/version checks, referential integrity, and a mandatory confirmation phrase.
11. **Audit**
    - Append every mutation to an audit trail with actor, role, action, resource, timestamp, and structured summary.
    - Activity provenance, report revisions, approvals, attestations, corrections, imports, and settings changes remain inspectable.

## Data model

- `workspace`: name, reporting currency, default units, settings, actor mode, trusted proxies, revision.
- `actors`: id, name, email, role, active.
- `organizations`: id, name, industry, base country, archivedAt.
- `entities`: id, organizationId, name, identifier, country, ownershipPct, archivedAt.
- `sites`: id, entityId, name, country, gridRegion, siteType, archivedAt.
- `periods`: id, organizationId, label, startDate, endDate, status, revision, methodology, submittedAt, approvedAt, attestedAt, archivedAt.
- `suppliers`: id, organizationId, name, category, country, externalId, archivedAt.
- `factors`: id, familyId, version, name, scope, category, geography, activityUnit, factorUnit, kgCo2ePerUnit, validFrom, validTo, source, methodology, uncertaintyPct, status, archivedAt.
- `activities`: id, periodId, entityId, siteId, supplierId, scope, category, description, quantity, unit, occurrenceDate, factorId, evidence, dataSource, estimated, quality dimensions, calculation snapshot, archivedAt.
- `recalculations`: id, activityId, old/new calculation snapshots, reason, actorId, createdAt.
- `reviews`: id, periodId, revision, decision, notes, actorId, createdAt.
- `reportSnapshots`: id, periodId, revision, status, frozen inventory, totals, quality summary, factor versions, createdAt.
- `attestations`: id, periodId, snapshotId, statement, signerName, actorId, createdAt.
- `targets`: id, organizationId, name, type, scopes/categories, baselinePeriodId, targetYear, reductionPct, denominator, owner, archivedAt.
- `audit`: id, actorId, actorRole, action, resourceType, resourceId, summary, createdAt.

## Must-have screens

- Executive dashboard with inventory KPIs, honest quality flags, scope/category trend, supplier/category breakdown, target progress, and report readiness.
- Inventory ledger with responsive search/filter/sort table, activity detail, creation/edit/recalculation/archive flows.
- Reporting periods with revision timeline, completeness gates, submission/review/approval/attestation/correction controls, and frozen snapshot detail.
- Organization boundary with organizations, entities, sites, and suppliers.
- Factor library with version history, provenance, compatibility, publish, and replacement flows.
- Targets with computed progress and trajectory.
- Audit trail with actor/action/resource filtering and detail.
- Settings/actors/backup and restore.

## Local/self-hosted behavior

- `npm install` performs no dependency download because runtime and tooling use only Node.js built-ins.
- One Node process serves the static responsive SPA and JSON API.
- Atomic write-then-rename JSON persistence with serialized mutations and schema validation.
- `ESGSTUFF_DATA_FILE` can relocate storage; loopback is the default bind address.
- No telemetry, external fonts, CDNs, paid credentials, or required network calls.

## Acceptance criteria

- Every core entity supports server-backed create, list/detail, edit, and archive where semantically safe.
- The server rejects cross-origin mutations, inactive/unknown actors, unauthorized roles, invalid dates, overlaps, out-of-period activity, mismatched scope/category/unit/factor, bad references, negative quantities, and mutation of frozen reports.
- Calculation results are reproducible from stored canonical quantity, conversion, factor value/version, ownership allocation, and formula.
- Published factors cannot be edited in place; approved/attested report snapshots and terminal history cannot be edited or deleted.
- Reopen/correction creates a new report revision and retains prior snapshots/reviews/attestations.
- Dashboard and breakdown numbers are computed from active records, never hard-coded.
- JSON backup round-trips all state. CSV/JSON exports are valid and injection-safe.
- UI is responsive, keyboard-usable, gives loading/empty/error/success feedback, and has no dead controls.
- Seed data demonstrates multiple scopes, categories, suppliers, periods, factor versions, targets, quality flags, and an approved historical report.
- README, MIT license, architecture/deployment/security notes, and all required scripts exist.

## Validation commands

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
npm run secret-scan
pattern='TO''DO|FIX''ME|lorem'' ipsum|place''holder|mock[- ]?''only|fake ''(api|chart|analytics)|st''ub|disabled'' button'
rg -n -i "$pattern" . --glob '!data/**' --glob '!dist/**'
```

Browser QA must verify dashboard render, navigation, activity creation/edit/recalculation, report workflow permissions/freeze behavior, exports, audit visibility, and mobile layout.

## GitHub publishing expectations

- Repository name: `esgstuff` under `JoshuaStorm1017`, public, MIT licensed.
- Confirm active GitHub identity before any write, configure repository-local authorship, run all validation plus credential scan, and only then commit/publish.
- This delegated build task stops before git initialization or publication; the parent automation owns those actions.
