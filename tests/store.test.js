import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createDefaultState } from "../server/domain.js";
import { dataFilePath, mutateDb, readDb, writeDb } from "../server/store.js";

let directory;
let file;

test.beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "esgstuff-store-"));
  file = path.join(directory, "workspace.json");
  process.env.ESGSTUFF_DATA_FILE = file;
});

test.afterEach(async () => {
  delete process.env.ESGSTUFF_DATA_FILE;
  await rm(directory, { recursive: true, force: true });
});

test("missing data file is seeded atomically", async () => {
  const db = await readDb();
  assert.equal(db.workspace.name, "Northwind Industrial Group");
  assert.equal(dataFilePath(), file);
  const persisted = JSON.parse(await readFile(file, "utf8"));
  assert.equal(persisted.schemaVersion, 1);
});

test("valid state round-trips without changing calculations", async () => {
  const db = createDefaultState();
  const tonnes = db.activities[0].calculation.tonnesCo2e;
  await writeDb(db);
  const loaded = await readDb();
  assert.equal(loaded.activities[0].calculation.tonnesCo2e, tonnes);
  assert.equal(loaded.reportSnapshots.length, 1);
});

test("invalid state is refused before replacing a good file", async () => {
  const db = createDefaultState();
  await writeDb(db);
  const before = await readFile(file, "utf8");
  db.activities[0].calculation.tonnesCo2e += 10;
  await assert.rejects(writeDb(db), /Refusing to persist invalid/);
  assert.equal(await readFile(file, "utf8"), before);
});

test("concurrent mutations are serialized without lost updates", async () => {
  await writeDb(createDefaultState());
  await Promise.all(Array.from({ length: 8 }, (_, index) => mutateDb(async (db) => {
    const revision = db.workspace.revision;
    await new Promise((resolve) => setTimeout(resolve, index % 2));
    db.workspace.revision = revision + 1;
    db.workspace.updatedAt = new Date().toISOString();
    return { ok: true, value: db.workspace.revision };
  })));
  const loaded = await readDb();
  assert.equal(loaded.workspace.revision, 9);
});
