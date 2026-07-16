import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoots = ["server", "public", "scripts", "tests"];
const errors = [];
const files = [];

for (const folder of sourceRoots) await walk(path.join(root, folder));
for (const file of files) {
  const source = await readFile(file, "utf8");
  const relative = path.relative(root, file);
  if (/\t/.test(source)) errors.push(`${relative}: tab character found`);
  if (/[ \t]+$/m.test(source)) errors.push(`${relative}: trailing whitespace found`);
  if (!source.endsWith("\n")) errors.push(`${relative}: missing final newline`);
  if (file.endsWith(".js")) {
    if (/\beval\s*\(/.test(source)) errors.push(`${relative}: eval is forbidden`);
    if (/innerHTML\s*\+=/.test(source)) errors.push(`${relative}: incremental innerHTML is forbidden`);
    if (/document\.write\s*\(/.test(source)) errors.push(`${relative}: document.write is forbidden`);
  }
}

const html = await readFile(path.join(root, "public", "index.html"), "utf8");
for (const required of ["<main", "aria-live", "viewport", "styles.css", "app.js"]) if (!html.includes(required)) errors.push(`public/index.html: missing ${required}`);
const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
for (const script of ["install", "dev", "typecheck", "lint", "test", "build", "secret-scan"]) if (!packageJson.scripts?.[script]) errors.push(`package.json: missing ${script} script`);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else console.log(`Lint passed for ${files.length} source files.`);

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(full);
    else if (/\.(?:js|html|css)$/.test(entry.name)) files.push(full);
  }
}
