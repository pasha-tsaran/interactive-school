import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

async function fixture(t, live) {
  const dir = mkdtempSync(join(tmpdir(), "school-test-"));
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  const env = {...process.env, PORT:String(port), PUBLIC_ORIGIN:"", SCHOOL_OPERATOR_FILE:"", SCHOOL_DATA_DIR:dir};
  if (live) {
    env.SCHOOL_OPERATOR_FILE = join(dir, "operator.json");
    writeFileSync(env.SCHOOL_OPERATOR_FILE, JSON.stringify({name:"Тестовый оператор", address:"Стенд",
      email:"school@example.invalid", serviceDetails:"Только тест", processors:"Тестовая база"}));
  }
  const child = spawn(process.execPath, ["server.mjs"], {env, stdio:["ignore","pipe","inherit"]});
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, "exit");
      child.kill();
      await closed;
    }
    rmSync(dir, {recursive:true, force:true});
  });
  await once(child.stdout, "data");
  const post = (payload, native=false) => fetch(origin + "/api/bookings", {
    method:"POST", headers:{Origin:origin, "Content-Type":native ? "application/x-www-form-urlencoded" : "application/json"},
    body:native ? new URLSearchParams(payload) : JSON.stringify(payload), redirect:"manual"
  });
  return {origin, post, file:join(dir,"bookings.sqlite3"), env};
}

test("в демонстрации форма и прямой POST не собирают данные", async t => {
  const {origin, post, file} = await fixture(t, false);
  const home = await (await fetch(origin)).text();
  assert.match(home, /data-demo method="dialog"/);
  for (const id of ["contact", "name"]) {
    const field = home.match(new RegExp('<input id="' + id + '"[^>]*>'))?.[0];
    assert.ok(field);
    assert.doesNotMatch(field, /\s(?:disabled|readonly|value)\b/i);
  }
  assert.match(await (await fetch(origin+"/consent")).text(), /Образец для вымышленной школы/);
  assert.equal((await post({contact:"+70000000000", consent:"yes"})).status, 503);
  assert.equal(existsSync(file), false);
});

test("только актуальное отдельное согласие создаёт заявку и доказательство", async t => {
  const {origin, post, file, env} = await fixture(t, true);
  const home = await (await fetch(origin)).text();
  const version = home.match(/name="consentVersion" value="([0-9a-f]{64})"/)[1];
  const requestId = crypto.randomUUID();
  const base = {contact:"+70000000000", consentVersion:version, requestId};
  assert.equal((await post(base)).status, 422);
  assert.equal((await post({...base,consent:"yes",consentVersion:"old"},true)).status, 422);
  assert.equal(existsSync(file), false);
  const accepted = {...base,consent:"yes"};
  assert.equal((await post(accepted)).status, 201);
  assert.equal((await post(accepted,true)).status, 303);
  assert.equal((await post({...accepted, name:"Другой"})).status, 409);
  const db = new DatabaseSync(file, {readOnly:true});
  try {
    const rows = db.prepare("SELECT b.*, c.accepted_at, d.body FROM bookings b JOIN booking_consents c USING(request_id) JOIN consent_texts d USING(version)").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].created_at, rows[0].accepted_at);
    assert.equal(rows[0].name, "");
    assert.match(rows[0].body, /Тестовый оператор/);
    execFileSync(process.execPath, ["server.mjs","--close-booking",requestId], {env});
    assert.equal(db.prepare("SELECT count(*) AS n FROM bookings").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM booking_consents").get().n, 0);
  } finally { db.close(); }
});

test("истёкшая запись очищается, прежняя запись не получает согласие задним числом", async t => {
  const {origin, post, file, env} = await fixture(t, true);
  const home = await (await fetch(origin)).text();
  const version = home.match(/name="consentVersion" value="([0-9a-f]{64})"/)[1];
  const id = crypto.randomUUID();
  assert.equal((await post({requestId:id, contact:"+70000000000", consent:"yes", consentVersion:version})).status, 201);
  const db = new DatabaseSync(file);
  try {
    const older = "2000-01-01T00:00:00.000Z";
    db.prepare("UPDATE booking_consents SET accepted_at=? WHERE request_id=?").run(older, id);
    db.prepare("INSERT INTO bookings VALUES (?,?,?,?,?,?,?)").run("legacy", older, "", "+70000000000", "", "", "");
    const rows = JSON.parse(execFileSync(process.execPath, ["server.mjs","--bookings"], {env,encoding:"utf8"}));
    assert.deepEqual(rows.map(row => [row.request_id,row.accepted_at]), [["legacy",null]]);
  } finally { db.close(); }
});
