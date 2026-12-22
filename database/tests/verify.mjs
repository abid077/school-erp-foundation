// Destructive failure drills run only on a brand-new, password-protected,
// loopback-only cluster. There is deliberately no database URL option.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { upgradeFixture } from "./upgrade.mjs";
import { raceAndRollback } from "./reliability.mjs";

const scripts = fileURLToPath(new URL("../", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "accounting-check-"));
const original = join(root, "original"),
  backup = join(root, "backup"),
  restored = join(root, "restored");
const password = randomUUID();
let running, db;
async function start(dir) {
  const server = createServer();
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  await new Promise((ok) => server.close(ok));
  execFileSync("pg_ctl", [
    "-D",
    dir,
    "-l",
    join(root, "log"),
    "-o",
    "-k '' -h 127.0.0.1 -p " + port + " -c jit=off",
    "-w",
    "start",
  ]);
  running = dir;
  db = postgres({
    host: "127.0.0.1",
    port,
    user: "postgres",
    database: "postgres",
    password,
    max: 12,
    ssl: false,
    onnotice: () => {},
    connection: { application_name: "finance_test" },
  });
  const [settings] =
    await db`select current_setting('data_directory') as path,current_setting('server_version') as version`;
  assert.equal(settings.path, dir);
  console.log(
    "PostgreSQL",
    settings.version,
    dir === original ? "test cluster" : "recovered cluster",
  );
}
async function stop() {
  if (!running) return;
  await db.end({ timeout: 5 });
  execFileSync("pg_ctl", ["-D", running, "-m", "fast", "-w", "stop"]);
  running = undefined;
}
async function snapshot() {
  const tables = await db`select tablename from pg_tables where schemaname='school' order by 1`;
  const result = {};
  for (const { tablename } of tables) {
    const [row] =
      await db`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]')::text as contents from school.${db(tablename)} t`;
    result[tablename] = row.contents;
  }
  return result;
}
async function rpc(user, company, op, p = {}) {
  return db.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claim.sub',${user},true)`;
    const [r] = await tx`select public.school_erp(${op},${company},${tx.json(p)}) as result`;
    return r.result;
  });
}
async function createBooks(name, starts) {
  const user = randomUUID();
  await db`insert into auth.users(id,email,email_confirmed_at) values(${user},${user + "@example.invalid"},now())`;
  const { id } = await rpc(user, null, "create", { name, starts });
  return { user, id, call: (op, p) => rpc(user, id, op, p) };
}
try {
  const file = join(root, "admin-password");
  writeFileSync(file, password + "\n", { mode: 0o600 });
  execFileSync("initdb", [
    "-D",
    original,
    "-E",
    "UTF8",
    "--locale=C",
    "-U",
    "postgres",
    "--auth-host=scram-sha-256",
    "--auth-local=trust",
    "--pwfile=" + file,
  ]);
  rmSync(file);
  await start(original);
  const read = (name) => readFileSync(join(scripts, name), "utf8");
  await db.unsafe(read("tests/auth.sql")).simple();
  const files = readdirSync(scripts).sort();
  let checkUpgrade;
  for (const name of files.filter((f) => /^\d{3}_.*\.sql$/.test(f))) {
    if (name.startsWith("017_")) checkUpgrade = await upgradeFixture({ createBooks, snapshot });
    await db.begin((tx) => tx.unsafe(read(name)).simple());
  }
  await checkUpgrade();
  for (const name of files.filter((f) => /checks\.sql$/.test(f))) {
    await db.unsafe(read(name)).simple();
    console.log("PASS", name);
  }
  const drill = await raceAndRollback({ db, createBooks, snapshot });
  const yearly = process.argv.includes("--year")
    ? await (await import("./year.mjs")).financialYear({ db, createBooks })
    : null;
  const before = await snapshot();
  await stop();
  // A cold physical backup, copied to a different directory for recovery.
  cpSync(original, backup, { recursive: true });
  cpSync(backup, restored, { recursive: true });
  // PostgreSQL refuses a data directory that a permissive umask left group-readable.
  chmodSync(restored, 0o700);
  await start(restored);
  const after = await snapshot();
  assert.deepEqual(Object.keys(before), Object.keys(after));
  for (const table of Object.keys(before))
    assert.ok(before[table] === after[table], table + " changed on restore");
  await drill.replay();
  if (yearly) await yearly.checkRecovery();
  console.log(
    "PASS backup and recovery",
    Object.keys(before).length,
    "tables matched row-for-row, RPC replay verified",
  );
} finally {
  await stop();
  rmSync(root, { recursive: true, force: true });
}
