import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_CONFIG } from "./config.js";
import { createDefaultState, normalizeState, validateState } from "./domain.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let mutationQueue = Promise.resolve();

export function dataFilePath() {
  return path.resolve(process.env[APP_CONFIG.dataEnv] || path.join(projectRoot, "data", APP_CONFIG.dataFile));
}

export async function readDb() {
  const filePath = dataFilePath();
  try {
    const parsed = JSON.parse(await readFile(filePath, "utf8"));
    const validation = validateState(parsed, { verifyCalculations: true });
    if (!validation.ok) throw new Error(`Persistent ESGStuff state is invalid: ${validation.errors.slice(0, 8).join(" ")}`);
    return validation.state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const seeded = createDefaultState();
    await writeDb(seeded);
    return seeded;
  }
}

export async function writeDb(state) {
  const normalized = normalizeState(state);
  const validation = validateState(normalized, { verifyCalculations: true });
  if (!validation.ok) throw new Error(`Refusing to persist invalid ESGStuff state: ${validation.errors.slice(0, 8).join(" ")}`);
  const filePath = dataFilePath();
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function mutateDb(mutator) {
  const previous = mutationQueue;
  let release;
  mutationQueue = new Promise((resolve) => { release = resolve; });
  await previous;
  try {
    const db = await readDb();
    const result = await mutator(db);
    if (result?.ok) await writeDb(db);
    return result;
  } finally {
    release();
  }
}
