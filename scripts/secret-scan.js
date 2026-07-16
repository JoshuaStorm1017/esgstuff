import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const forbiddenNames = [/^\.env(?:\.|$)/i, /credentials?/i, /\.pem$/i, /\.key$/i, /id_rsa/i, /id_ed25519/i, /\.p12$/i, /\.pfx$/i];
const secretShapes = [
  /-----BEGIN [A-Z ]+ PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{20,}\b/,
  /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*["'][^"']{12,}["']/i
];
const findings = [];
let scanned = 0;

await walk(root);
if (findings.length) {
  console.error(`Secret scan blocked ${findings.length} file(s): ${findings.map((item) => path.relative(root, item)).join(", ")}`);
  process.exitCode = 1;
} else console.log(`Secret scan passed across ${scanned} text files; no credential files or secret-shaped values found.`);

async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if ([".git", "dist", "node_modules"].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) { await walk(full); continue; }
    if (forbiddenNames.some((pattern) => pattern.test(entry.name))) { findings.push(full); continue; }
    if (full.endsWith(path.join("scripts", "secret-scan.js")) || !/\.(?:js|json|md|html|css|txt|yml|yaml)$/.test(entry.name)) continue;
    scanned += 1;
    const source = await readFile(full, "utf8");
    if (secretShapes.some((pattern) => pattern.test(source))) findings.push(full);
  }
}
