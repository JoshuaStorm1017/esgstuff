import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
for (const item of ["server", "public", "package.json", "README.md", "SECURITY.md", "LICENSE", "SPEC.md"]) await cp(path.join(root, item), path.join(dist, item), { recursive: true });
const manifest = {
  product: "esgstuff",
  builtAt: new Date().toISOString(),
  runtime: "Node.js >=24",
  entrypoint: "server/index.js",
  persistence: "Atomic JSON; configure ESGSTUFF_DATA_FILE on a persistent volume",
  externalRuntimeDependencies: 0
};
await writeFile(path.join(dist, "build-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log("Production artifact created in dist/ with zero external runtime dependencies.");
