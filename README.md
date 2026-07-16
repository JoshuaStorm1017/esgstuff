# ESGStuff

**Own the ledger. See every factor. Export every calculation.**

ESGStuff is a free, self-hosted alternative to Watershed, Workiva Carbon, Sweep, and Persefoni for building defensible greenhouse-gas inventories. It combines an activity ledger, versioned emission factors, deterministic Scope 1/2/3 calculations, report review and attestation, quality flags, targets, supplier/category analysis, and complete data portability in one dependency-free Node.js application.

## What works

- Organization boundaries: organizations, legal entities, operating sites, ownership allocation, suppliers, archive/restore, and referential safeguards.
- Reporting periods with date overlap protection, revisions, submission gates, correction requests, approval, frozen snapshots, attestations, and reasoned reopen.
- Activity records with evidence metadata, source/quality fields, compatible unit conversion, occurrence/period validation, and calculation provenance.
- Versioned factors with immutable published versions, geography, validity windows, sources, uncertainty, publish workflow, and explicit replacements.
- Deterministic CO2e calculations with canonical quantities, conversion multipliers, factor snapshots, ownership allocation, and reasoned recalculation history.
- Activity entry continuously narrows published factors by scope/category, validity date, convertible unit, and grid geography; a new record starts on a coherent factor/unit/date combination and shows an explicit no-compatible-factor state when the library has a gap.
- Honest quality flags for missing evidence, estimates, secondary sources, high factor uncertainty, and low confidence—while date-invalid factors are rejected outright and sustainability claims are never invented.
- Computed dashboards and breakdowns by scope, category, supplier, legal entity, site, frozen factor version, period, and organization-specific target trajectory.
- Role-aware admin/editor/reviewer/viewer access, actor selector for local operation, append-only audit history, and same-origin mutation protection.
- Deterministically ordered, spreadsheet-injection-safe CSV activity export with full calculation provenance; self-contained JSON report export; complete JSON backup; schema/integrity-checked atomic restore.

## Quick start

Requires Node.js 24 or newer. There are no third-party runtime or development dependencies.

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:4317`. The first start creates `data/esgstuff.json` with a realistic fictional workspace. Select another actor in the header to verify role-aware controls.

> The included organizations, activity, factors, evidence references, and results are fictional product data. Replace the factor library with authoritative sources appropriate to your inventory and have material disclosures reviewed by qualified practitioners.

## Scripts

```bash
npm run dev          # serve the API and responsive SPA
npm run typecheck    # parse every JavaScript source file
npm run lint         # project-specific static and integrity checks
npm test             # domain, store, API/security, and UI tests
npm run build        # typecheck, lint, and copy a deployment artifact
npm run secret-scan  # reject credential files and secret-shaped source values
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4317` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |
| `ESGSTUFF_DATA_FILE` | `data/esgstuff.json` | Persistent JSON file |
| `ESGSTUFF_TRUST_PROXY_AUTH` | off | Require proxy-supplied actor identity |
| `ESGSTUFF_MAX_IMPORT_MB` | `25` | JSON request limit, 1–250 MB |

Local mode accepts the selected active actor ID through `X-ESGStuff-Actor-Id`. This is convenient for a single trusted workstation and intentionally not password authentication. In trusted-proxy mode, ESGStuff accepts that header only when the socket peer is loopback or listed in workspace settings. The proxy must authenticate the user and overwrite the header.

## Calculation model

An activity calculation stores all inputs needed to reproduce its result:

```text
normalized quantity = entered quantity × unit conversion
gross kg CO2e       = normalized quantity × published factor kg CO2e/unit
allocated kg CO2e   = gross kg CO2e × legal-entity ownership percentage
t CO2e              = allocated kg CO2e ÷ 1000
```

The stored snapshot includes entered and normalized units, conversion multiplier, factor ID/family/version/value/source, entity ownership, formula, and timestamp. Factor replacements are new versions. Recalculation is explicit and reasoned. Scope 2 is labeled location-based; ESGStuff does not infer market-based renewable claims.

## Report integrity

- Draft and Correction periods accept ledger changes; Submitted, Approved, and Attested periods are frozen.
- Approval stores a deep-frozen inventory/report snapshot. Attestation references that snapshot.
- Review, approval, attestation, and correction events are append-only. Reopen increments the period revision, clears stale current-revision terminal timestamps, and preserves previous terminal history. An attestation signer must exactly match the authenticated actor name, which is frozen into the attestation.
- Application immutability is useful operational control, not a substitute for an auditor, legal advice, or external WORM retention.

## Backup and recovery

Settings → Download complete backup exports the entire schema with a canonical SHA-256 integrity digest. Restore requires the exact phrase `RESTORE ESGSTUFF`; the server checks the digest, export timestamp, schema version, collection shape, IDs, factor/period/site/entity links, calculation and frozen-history consistency, and retention of the administrator performing the restore before replacing the live state atomically. An open correction exports its live working inventory alongside every prior frozen snapshot so revision state is never mislabeled.

Keep filesystem-level backups as well. To test a restore safely, start another process with a separate `ESGSTUFF_DATA_FILE`.

## Architecture

- `server/domain.js`: validation, calculations, report transitions, dashboards, import/export, and audit logic.
- `server/store.js`: serialized atomic JSON reads and write-then-rename persistence.
- `server/routes.js`: HTTP API, roles, trusted-proxy identity, request integrity, and exports.
- `public/`: dependency-free responsive SPA with modal workflows and accessible state feedback.
- `tests/`: adversarial unit, persistence, API/security, and UI contract tests.

The production artifact in `dist/` is generated and intentionally ignored. Run `node dist/server/index.js` after `npm run build`.

## Deployment

Use a persistent volume and a process supervisor. Terminate TLS and perform identity authentication at a reverse proxy. Do not use ephemeral serverless filesystems for the JSON data file. Health checks are available at `/api/health`.

Run one ESGStuff process per data file. Atomic writes and an in-process mutation queue protect a single process; the dependency-free JSON store is not a distributed database or multi-writer high-availability system. Evidence fields retain references and notes rather than binary documents, so keep source documents in a controlled repository and use stable IDs or content hashes in the ledger.

## License

MIT. Seed organizations, people, suppliers, evidence references, and numbers are fictional.
