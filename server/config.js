export const SCOPE_CATEGORIES = {
  "Scope 1": ["Stationary combustion", "Mobile combustion", "Fugitive emissions", "Process emissions"],
  "Scope 2": ["Purchased electricity", "Purchased steam and heat"],
  "Scope 3": ["Purchased goods and services", "Capital goods", "Fuel and energy activities", "Upstream transportation", "Waste", "Business travel", "Employee commuting", "Downstream transportation", "Use of sold products", "End-of-life"]
};

export const APP_CONFIG = {
  name: "ESGStuff",
  slug: "esgstuff",
  schemaVersion: 1,
  port: 4317,
  dataEnv: "ESGSTUFF_DATA_FILE",
  dataFile: "esgstuff.json",
  roles: ["admin", "editor", "reviewer", "viewer"],
  editablePeriodStatuses: ["Draft", "Correction"],
  collections: {
    organizations: {
      singular: "Organization", prefix: "org", display: "name",
      fields: [
        field("name", "Organization name", "text", true),
        field("industry", "Industry", "text", true),
        field("baseCountry", "Base country", "text", true),
        field("description", "Boundary description", "textarea", true)
      ]
    },
    entities: {
      singular: "Legal entity", prefix: "ent", display: "name",
      fields: [
        relation("organizationId", "Organization", "organizations", true),
        field("name", "Legal entity name", "text", true),
        field("identifier", "Registration / internal ID", "text", true),
        field("country", "Country", "text", true),
        number("ownershipPct", "Ownership allocation (%)", true, 0.01, 100)
      ]
    },
    sites: {
      singular: "Site", prefix: "site", display: "name",
      fields: [
        relation("entityId", "Legal entity", "entities", true),
        field("name", "Site name", "text", true),
        field("country", "Country", "text", true),
        field("gridRegion", "Electricity grid region", "text", true),
        select("siteType", "Site type", ["Office", "Plant", "Warehouse", "Data center", "Retail", "Other"], true)
      ]
    },
    suppliers: {
      singular: "Supplier", prefix: "sup", display: "name",
      fields: [
        relation("organizationId", "Organization", "organizations", true),
        field("name", "Supplier name", "text", true),
        field("externalId", "Supplier ID", "text", true),
        field("country", "Country", "text", true),
        field("category", "Procurement category", "text", true),
        select("dataTier", "Data tier", ["Supplier-specific", "Hybrid", "Industry-average", "Spend-based"], true)
      ]
    },
    periods: {
      singular: "Reporting period", prefix: "per", display: "label",
      fields: [
        relation("organizationId", "Organization", "organizations", true),
        field("label", "Period label", "text", true),
        field("startDate", "Starts", "date", true),
        field("endDate", "Ends", "date", true),
        field("methodology", "Methodology and boundary notes", "textarea", true)
      ]
    },
    factors: {
      singular: "Emission factor version", prefix: "fac", display: "name",
      fields: [
        field("familyId", "Factor family ID", "text", true),
        number("version", "Version", true, 1, 999),
        field("name", "Factor name", "text", true),
        select("scope", "Scope", ["Scope 1", "Scope 2", "Scope 3"], true),
        select("category", "Category", allCategories(), true),
        field("geography", "Geography", "text", true),
        select("activityUnit", "Activity unit", ["kWh", "MWh", "GJ", "therm", "L", "gal", "kg", "tonne", "lb", "km", "mile", "passenger-km", "tonne-km", "USD"], true),
        number("kgCo2ePerUnit", "kg CO2e per activity unit", true, 0.000000001, 1000000000),
        field("factorUnit", "Factor unit label", "text", true),
        field("validFrom", "Valid from", "date", true),
        field("validTo", "Valid through", "date", true),
        field("source", "Source / publication", "text", true),
        field("methodology", "Methodology notes", "textarea", true),
        number("uncertaintyPct", "Uncertainty (%)", true, 0, 100)
      ]
    },
    activities: {
      singular: "Activity record", prefix: "act", display: "description",
      fields: [
        relation("periodId", "Reporting period", "periods", true),
        relation("entityId", "Legal entity", "entities", true),
        relation("siteId", "Site", "sites", true),
        relation("supplierId", "Supplier", "suppliers", false),
        select("scope", "Scope", ["Scope 1", "Scope 2", "Scope 3"], true),
        select("category", "Category", allCategories(), true),
        field("description", "Activity description", "text", true),
        number("quantity", "Quantity", true, 0.000000001, 1000000000000000),
        select("unit", "Entered unit", ["kWh", "MWh", "GJ", "therm", "L", "gal", "kg", "tonne", "lb", "km", "mile", "passenger-km", "tonne-km", "USD"], true),
        field("occurrenceDate", "Activity date", "date", true),
        relation("factorId", "Emission factor version", "factors", true),
        field("evidenceRef", "Evidence reference", "text", false),
        field("evidenceNote", "Evidence note", "textarea", false),
        select("dataSource", "Data source", ["Meter", "Invoice", "Supplier-specific", "Travel system", "ERP", "Estimate", "Industry-average"], true),
        select("quality", "Data quality", ["High", "Medium", "Low"], true),
        field("estimated", "Estimated activity", "boolean", true)
      ]
    },
    targets: {
      singular: "Reduction target", prefix: "tgt", display: "name",
      fields: [
        relation("organizationId", "Organization", "organizations", true),
        field("name", "Target name", "text", true),
        select("type", "Target type", ["Absolute", "Intensity"], true),
        field("scopes", "Included scopes", "tags", true),
        field("categories", "Included categories (blank = all)", "tags", false),
        relation("baselinePeriodId", "Baseline period", "periods", true),
        number("targetYear", "Target year", true, 2000, 2200),
        number("reductionPct", "Reduction commitment (%)", true, 0.01, 100),
        field("denominatorLabel", "Intensity denominator", "text", false),
        number("baselineDenominator", "Baseline denominator", false, 0.000000001, 1000000000000000),
        number("currentDenominator", "Current denominator", false, 0.000000001, 1000000000000000),
        field("owner", "Accountable owner", "text", true)
      ]
    },
    actors: {
      singular: "Actor", prefix: "usr", display: "name",
      fields: [
        field("name", "Name", "text", true),
        field("email", "Email", "email", true),
        select("role", "Role", ["admin", "editor", "reviewer", "viewer"], true),
        field("active", "Active", "boolean", true)
      ]
    }
  },
  seeds: {
    workspace: {
      id: "workspace_esgstuff",
      name: "Northwind Industrial Group",
      reportingCurrency: "USD",
      defaultMassUnit: "tonne CO2e",
      actorMode: "local-selector",
      trustedProxyAddresses: ["127.0.0.1", "::1"],
      qualityPolicy: "Evidence is expected for material activity. Estimates and industry-average factors stay visible as quality flags.",
      revision: 1,
      createdAt: "2025-01-02T14:00:00.000Z",
      updatedAt: "2026-07-16T12:00:00.000Z"
    },
    actors: [
      seed("usr_alex", { name: "Alex Morgan", email: "alex.morgan@example.test", role: "admin", active: true }),
      seed("usr_priya", { name: "Priya Shah", email: "priya.shah@example.test", role: "editor", active: true }),
      seed("usr_jordan", { name: "Jordan Lee", email: "jordan.lee@example.test", role: "reviewer", active: true }),
      seed("usr_sam", { name: "Sam Rivera", email: "sam.rivera@example.test", role: "viewer", active: true })
    ],
    organizations: [
      seed("org_northwind", { name: "Northwind Industrial Group", industry: "Industrial equipment", baseCountry: "United States", description: "Operational-control boundary with ownership allocation retained in each calculation." })
    ],
    entities: [
      seed("ent_us", { organizationId: "org_northwind", name: "Northwind Manufacturing LLC", identifier: "US-4815", country: "United States", ownershipPct: 100 }),
      seed("ent_ca", { organizationId: "org_northwind", name: "Northwind Canada Ltd", identifier: "CA-7721", country: "Canada", ownershipPct: 80 })
    ],
    sites: [
      seed("site_detroit", { entityId: "ent_us", name: "Detroit Assembly", country: "United States", gridRegion: "US-MI", siteType: "Plant" }),
      seed("site_toledo", { entityId: "ent_us", name: "Toledo Distribution", country: "United States", gridRegion: "US-OH", siteType: "Warehouse" }),
      seed("site_hamilton", { entityId: "ent_ca", name: "Hamilton Components", country: "Canada", gridRegion: "CA-ON", siteType: "Plant" })
    ],
    suppliers: [
      seed("sup_energy", { organizationId: "org_northwind", name: "Great Lakes Energy", externalId: "V-1002", country: "United States", category: "Utilities", dataTier: "Supplier-specific" }),
      seed("sup_steel", { organizationId: "org_northwind", name: "Keystone Steel Cooperative", externalId: "V-2044", country: "United States", category: "Metals", dataTier: "Hybrid" }),
      seed("sup_freight", { organizationId: "org_northwind", name: "Blue Route Freight", externalId: "V-3118", country: "United States", category: "Logistics", dataTier: "Industry-average" }),
      seed("sup_travel", { organizationId: "org_northwind", name: "Orbit Corporate Travel", externalId: "V-4210", country: "United States", category: "Travel", dataTier: "Industry-average" })
    ],
    periods: [
      seed("per_2024", { organizationId: "org_northwind", label: "FY 2024", startDate: "2024-01-01", endDate: "2024-12-31", methodology: "Operational control; location-based Scope 2; GHG Protocol-aligned category labels.", status: "Approved", revision: 1, submittedAt: "2025-02-04T15:00:00.000Z", approvedAt: "2025-02-12T17:00:00.000Z", attestedAt: null }),
      seed("per_2025", { organizationId: "org_northwind", label: "FY 2025", startDate: "2025-01-01", endDate: "2025-12-31", methodology: "Operational control; location-based Scope 2; supplier-specific data preferred where available.", status: "Draft", revision: 1, submittedAt: null, approvedAt: null, attestedAt: null })
    ],
    factors: [
      factor("fac_gas_v1", "ef_natural_gas", 1, "Natural gas combustion", "Scope 1", "Stationary combustion", "North America", "therm", 5.302, "kg CO2e/therm", "2023-01-01", "2024-12-31", "Public inventory factor set 2024", "CO2, CH4, and N2O expressed as CO2e.", 5, "Published"),
      factor("fac_gas_v2", "ef_natural_gas", 2, "Natural gas combustion", "Scope 1", "Stationary combustion", "North America", "therm", 5.318, "kg CO2e/therm", "2025-01-01", "2026-12-31", "Public inventory factor set 2025", "Updated combustion factor; use as a new version, never overwrite v1.", 5, "Published"),
      factor("fac_diesel_v1", "ef_diesel", 1, "On-road diesel", "Scope 1", "Mobile combustion", "North America", "L", 2.69, "kg CO2e/L", "2024-01-01", "2026-12-31", "Public inventory factor set 2025", "Tailpipe combustion gases expressed as CO2e.", 6, "Published"),
      factor("fac_grid_mi_v1", "ef_grid_mi", 1, "Michigan grid electricity — location based", "Scope 2", "Purchased electricity", "US-MI", "kWh", 0.386, "kg CO2e/kWh", "2024-01-01", "2025-12-31", "Public regional grid inventory 2025", "Location-based generation mix; no renewable instrument claim.", 9, "Published"),
      factor("fac_grid_on_v1", "ef_grid_on", 1, "Ontario grid electricity — location based", "Scope 2", "Purchased electricity", "CA-ON", "kWh", 0.035, "kg CO2e/kWh", "2024-01-01", "2025-12-31", "Public regional grid inventory 2025", "Location-based generation mix; no renewable instrument claim.", 8, "Published"),
      factor("fac_steel_v1", "ef_steel", 1, "Purchased steel — supplier hybrid", "Scope 3", "Purchased goods and services", "North America", "tonne", 1210, "kg CO2e/tonne", "2024-01-01", "2025-12-31", "Supplier EPD hybridized with industry upstream data", "Cradle-to-gate estimate; supplier evidence remains attached at activity level.", 18, "Published"),
      factor("fac_freight_v1", "ef_road_freight", 1, "Heavy road freight", "Scope 3", "Upstream transportation", "North America", "tonne-km", 0.092, "kg CO2e/tonne-km", "2024-01-01", "2025-12-31", "Public freight inventory 2025", "Average heavy-duty road freight intensity.", 22, "Published"),
      factor("fac_air_v1", "ef_air_travel", 1, "Medium-haul air travel", "Scope 3", "Business travel", "Global", "passenger-km", 0.158, "kg CO2e/passenger-km", "2024-01-01", "2025-12-31", "Public travel inventory 2025", "Includes radiative forcing treatment described by the source.", 25, "Published"),
      factor("fac_waste_draft", "ef_landfill", 1, "Mixed landfill waste", "Scope 3", "Waste", "United States", "tonne", 490, "kg CO2e/tonne", "2025-01-01", "2026-12-31", "Draft internal factor review", "Not selectable until an admin publishes this version.", 35, "Draft")
    ],
    activities: [
      activity("act_2024_gas", "per_2024", "ent_us", "site_detroit", "sup_energy", "Scope 1", "Stationary combustion", "Detroit assembly natural gas", 118000, "therm", "2024-12-15", "fac_gas_v1", "INV-GL-2024-12", "Utility annual reconciliation", "Invoice", "High", false),
      activity("act_2024_power", "per_2024", "ent_us", "site_detroit", "sup_energy", "Scope 2", "Purchased electricity", "Detroit purchased electricity", 5400000, "kWh", "2024-12-15", "fac_grid_mi_v1", "METER-DET-2024", "Validated meter rollup", "Meter", "High", false),
      activity("act_2024_steel", "per_2024", "ent_us", "site_detroit", "sup_steel", "Scope 3", "Purchased goods and services", "Purchased coil steel", 860, "tonne", "2024-11-30", "fac_steel_v1", "EPD-KSC-41", "Supplier EPD plus purchased mass ledger", "Supplier-specific", "Medium", false),
      activity("act_2024_freight", "per_2024", "ent_us", "site_toledo", "sup_freight", "Scope 3", "Upstream transportation", "Inbound component freight", 2400000, "tonne-km", "2024-12-20", "fac_freight_v1", "", "Distance and load estimate awaiting carrier evidence", "Estimate", "Low", true),
      activity("act_2025_gas", "per_2025", "ent_us", "site_detroit", "sup_energy", "Scope 1", "Stationary combustion", "Detroit assembly natural gas", 112500, "therm", "2025-12-15", "fac_gas_v2", "INV-GL-2025-12", "Utility annual reconciliation", "Invoice", "High", false),
      activity("act_2025_diesel", "per_2025", "ent_us", "site_toledo", "sup_energy", "Scope 1", "Mobile combustion", "Distribution fleet diesel", 94000, "L", "2025-12-12", "fac_diesel_v1", "FUELCARD-2025", "Fuel-card annual ledger", "ERP", "High", false),
      activity("act_2025_power_us", "per_2025", "ent_us", "site_detroit", "sup_energy", "Scope 2", "Purchased electricity", "Detroit purchased electricity", 5120000, "kWh", "2025-12-15", "fac_grid_mi_v1", "METER-DET-2025", "Validated meter rollup", "Meter", "High", false),
      activity("act_2025_power_ca", "per_2025", "ent_ca", "site_hamilton", "sup_energy", "Scope 2", "Purchased electricity", "Hamilton purchased electricity", 1900000, "kWh", "2025-12-15", "fac_grid_on_v1", "METER-HAM-2025", "Validated meter rollup", "Meter", "High", false),
      activity("act_2025_steel", "per_2025", "ent_us", "site_detroit", "sup_steel", "Scope 3", "Purchased goods and services", "Purchased coil steel", 825000, "kg", "2025-11-30", "fac_steel_v1", "EPD-KSC-41", "Supplier EPD plus purchased mass ledger", "Supplier-specific", "Medium", false),
      activity("act_2025_freight", "per_2025", "ent_us", "site_toledo", "sup_freight", "Scope 3", "Upstream transportation", "Inbound component freight", 2250000, "tonne-km", "2025-12-20", "fac_freight_v1", "CARRIER-AGG-2025", "Carrier lane and load aggregation", "Industry-average", "Medium", false),
      activity("act_2025_travel", "per_2025", "ent_us", "site_detroit", "sup_travel", "Scope 3", "Business travel", "Commercial air travel", 410000, "passenger-km", "2025-12-18", "fac_air_v1", "", "Travel-system rollup; ticket evidence pending", "Travel system", "Medium", false)
    ],
    targets: [
      seed("tgt_ops_2030", { organizationId: "org_northwind", name: "Operational emissions reduction", type: "Absolute", scopes: ["Scope 1", "Scope 2"], categories: [], baselinePeriodId: "per_2024", targetYear: 2030, reductionPct: 35, denominatorLabel: "", baselineDenominator: null, currentDenominator: null, owner: "Priya Shah" }),
      seed("tgt_all_2032", { organizationId: "org_northwind", name: "Revenue intensity reduction", type: "Intensity", scopes: ["Scope 1", "Scope 2", "Scope 3"], categories: [], baselinePeriodId: "per_2024", targetYear: 2032, reductionPct: 40, denominatorLabel: "million USD revenue", baselineDenominator: 182, currentDenominator: 201, owner: "Alex Morgan" })
    ]
  }
};

function allCategories() {
  return Object.values(SCOPE_CATEGORIES).flat();
}

function field(name, label, type, required) {
  return { name, label, type, required };
}

function select(name, label, options, required) {
  return { name, label, type: "select", options, required };
}

function relation(name, label, collection, required) {
  return { name, label, type: "relation", collection, required };
}

function number(name, label, required, min, max) {
  return { name, label, type: "number", required, min, max };
}

function seed(id, values) {
  return { id, ...values, archivedAt: null, createdAt: "2025-01-02T14:00:00.000Z", updatedAt: "2026-07-16T12:00:00.000Z" };
}

function factor(id, familyId, version, name, scope, category, geography, activityUnit, kgCo2ePerUnit, factorUnit, validFrom, validTo, source, methodology, uncertaintyPct, status) {
  return seed(id, { familyId, version, name, scope, category, geography, activityUnit, kgCo2ePerUnit, factorUnit, validFrom, validTo, source, methodology, uncertaintyPct, status, publishedAt: status === "Published" ? "2025-01-02T14:00:00.000Z" : null });
}

function activity(id, periodId, entityId, siteId, supplierId, scope, category, description, quantity, unit, occurrenceDate, factorId, evidenceRef, evidenceNote, dataSource, quality, estimated) {
  return seed(id, { periodId, entityId, siteId, supplierId, scope, category, description, quantity, unit, occurrenceDate, factorId, evidenceRef, evidenceNote, dataSource, quality, estimated, calculation: null, qualityFlags: [] });
}
