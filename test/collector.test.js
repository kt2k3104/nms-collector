"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { resolveProfile } = require("../src/profiles/profile.registry");
const cisco = require("../src/profiles/cisco-ios.profile");
const linux = require("../src/profiles/linux.profile");
const { SYSTEM, INTERFACES } = require("../src/profiles/generic-snmp.profile");
const { counter } = require("../src/utils/values");
const { RateTracker } = require("../src/utils/counter");
const { parsePing } = require("../src/collectors/icmp.collector");
const { walk } = require("../src/collectors/snmp.client");
const { pollSnmp } = require("../src/collectors/snmp.collector");
const {
  normalizeDevice,
  loadConfig,
} = require("../src/services/config.service");
const { collect, pool } = require("../src/services/polling.service");
const { upload } = require("../src/services/api.service");

const device = normalizeDevice({
  id: "router-01",
  name: "Cisco Router 01",
  host: "172.30.250.11",
  community: "public",
  source: "simulator",
  profile: "auto",
});

const quiet = { log() {}, warn() {}, error() {} };

const key = "test-key-12345678901234567890";

test("profile resolution: explicit, Cisco, Linux, generic fallback", () => {
  assert.equal(resolveProfile("auto", ".1.3.6.1.4.1.9.1.123").id, "cisco-ios");
  assert.equal(resolveProfile("auto", "1.3.6.1.4.1.8072.3.2.10").id, "linux");
  assert.equal(resolveProfile("auto", "1.3.6.1.4.1.2636.1").id, "generic-snmp");
  assert.equal(
    resolveProfile("generic-snmp", "1.3.6.1.4.1.9.1").id,
    "generic-snmp",
  );
  assert.throws(() => resolveProfile("unknown", ""));
});

test("Cisco CPU and paired memory pools, missing values not zero", () => {
  assert.deepEqual(
    cisco.metrics({
      cpu: { 1: 20, 2: 40, 3: 101 },
      used: { 1: 20, 2: 70, 3: 50 },
      free: { 1: 80, 2: 30 },
    }),
    { cpu_pct: 30, memory_pct: 45 },
  );
  assert.deepEqual(cisco.metrics({}), {
    cpu_pct: undefined,
    memory_pct: undefined,
  });
});

test("Linux HOST-RESOURCES-MIB excludes disk and swap", () => {
  const t = {
    cpu: { 1: 10, 2: 30 },
    storageType: { 1: "1.3.6.1.2.1.25.2.1.2", 2: "1.3.6.1.2.1.25.2.1.4" },
    storageSize: { 1: 100, 2: 1000 },
    storageUsed: { 1: 60, 2: 900 },
  };
  assert.deepEqual(linux.metrics(t), { cpu_pct: 20, memory_pct: 60 });
  assert.equal(linux.metrics({ ...t, storageType: {} }).memory_pct, undefined);
});

test("Counter64 preserves precision and rates use elapsed time", () => {
  assert.equal(
    counter(Buffer.from("ffffffffffffffff", "hex")),
    18446744073709551615n,
  );
  const r = new RateTracker();
  assert.equal(
    r.update("d:1:in", { value: 9007199254740993n, bits: 64, t: 0 }),
    undefined,
  );
  assert.equal(
    r.update("d:1:in", { value: 9007199254741993n, bits: 64, t: 2000 }),
    4000,
  );
});

test("counter decrease, reboot, discontinuity, source change and long gap are not zero rates", () => {
  const r = new RateTracker(10000),
    k = "d:1:in";
  const step = (value, t, uptime = 100, bits = 64, discontinuity = 1) =>
    r.update(k, { value, t, uptime, bits, discontinuity });
  assert.equal(step(100, 0), undefined);
  assert.equal(step(90, 1000), undefined);
  assert.equal(step(100, 2000, 50), undefined);
  assert.equal(step(200, 3000, 60, 64, 2), undefined);
  assert.equal(step(300, 4000, 70, 32, 2), undefined);
  assert.equal(step(300, 5000, 80, 32, 2), 0);
  assert.equal(step(400, 20000, 90, 32, 2), undefined);
  r.clearDevice("d");
  assert.equal(step(500, 21000), undefined);
});

test("ICMP success, packet loss and unknown output", () => {
  assert.deepEqual(
    parsePing(
      "3 packets transmitted, 2 received, 33.3333% packet loss\nrtt min/avg/max/mdev = 1.0/2.0/3.0/0.1 ms",
    ),
    { reachable: true, packet_loss: 33.3333, latency_ms: 2 },
  );
  assert.deepEqual(
    parsePing("3 packets transmitted, 0 received, 100% packet loss"),
    { reachable: false, packet_loss: 100 },
  );
  assert.deepEqual(parsePing("ping: not found"), {});
});

test("configuration rejects duplicate IDs and incompatible ICMP-only mode", () => {
  const env = {
    COLLECTOR_KEY: key,
    CLOUD_API_URL: "http://backend:9000/api/v1",
    DEVICES_JSON: JSON.stringify([device, device]),
  };
  assert.throws(() => loadConfig(env), /Duplicate/);
  assert.throws(
    () => normalizeDevice({ ...device, snmp_enabled: false }),
    /ICMP-only/,
  );
  assert.throws(() => normalizeDevice({ ...device, host: "--help" }), /IPv4/);
  assert.throws(
    () => loadConfig({ ...env, CLOUD_API_URL: "http://example.com/api/v1" }),
    /HTTPS/,
  );
  assert.equal(
    loadConfig({ ...env, DEVICES_JSON: JSON.stringify([device]) }).devices
      .length,
    1,
  );
});

test("subtree accumulates all callback batches and ignores varbind errors", async () => {
  const lib = { isVarbindError: (v) => v.error };
  const s = {
    subtree(oid, n, feed, done) {
      feed([{ oid: oid + ".1", value: 1 }]);
      feed([
        { oid: oid + ".2", value: 2 },
        { oid: oid + ".3", error: true },
      ]);
      done();
    },
  };
  assert.deepEqual({ ...(await walk(s, "1.2.3", lib)) }, { 1: 1, 2: 2 });
});

test("subtree row cap and deadline reject incomplete tables", async () => {
  const lib = { isVarbindError: () => false };
  await assert.rejects(
    walk(
      {
        subtree(oid, n, feed, done) {
          feed([
            { oid: oid + ".1", value: 1 },
            { oid: oid + ".2", value: 2 },
          ]);
          done();
        },
      },
      "1.2",
      lib,
      { maxRows: 1 },
    ),
    /row limit/,
  );
  await assert.rejects(
    walk({ subtree() {} }, "1.2", lib, { timeoutMs: 10 }),
    /deadline/,
  );
});

function mockLibrary(system, tables, failGet = false) {
  let closed = 0;
  return {
    Version2c: 1,
    isVarbindError: (v) => !!v.error,
    closed: () => closed,
    createSession() {
      return {
        on() {},
        close() {
          closed++;
        },
        get(oids, cb) {
          if (failGet) return cb(new Error("timeout"));
          cb(
            null,
            oids.map((oid) => ({
              oid,
              value: system[oid],
              error: !Object.hasOwn(system, oid),
            })),
          );
        },
        subtree(oid, n, feed, done) {
          if (!Object.hasOwn(tables, oid))
            return done(new Error("unsupported"));
          feed(
            Object.entries(tables[oid]).map(([i, value]) => ({
              oid: oid + "." + i,
              value,
            })),
          );
          done();
        },
      };
    },
  };
}

test("mock Cisco full poll -> strict existing backend payload; second sample has throughput", async () => {
  const system = {
    [SYSTEM.sys_descr]: Buffer.from("Cisco IOS"),
    [SYSTEM.object_id]: "1.3.6.1.4.1.9.1.1",
    [SYSTEM.uptime]: 1000,
    [SYSTEM.sys_name]: "r1",
  };
  const tables = {
    [INTERFACES.ifDescr]: { 1: "eth0" },
    [INTERFACES.admin]: { 1: 1 },
    [INTERFACES.oper]: { 1: 1 },
    [INTERFACES.in64]: { 1: Buffer.from("0000000000000064", "hex") },
    [cisco.tables.cpu]: { 1: 35 },
    [cisco.tables.used]: { 1: 40 },
    [cisco.tables.free]: { 1: 60 },
  };
  const lib = mockLibrary(system, tables),
    tracker = new RateTracker();
  let t = 1000;
  const deps = {
    pingFn: async () => ({ reachable: true, packet_loss: 0, latency_ms: 1 }),
    snmpFn: (d, r) =>
      pollSnmp(d, r, { library: lib, logger: quiet, now: () => t }),
  };
  let { sample, profile } = await collect(device, tracker, deps);
  assert.equal(profile, "cisco-ios");
  assert.equal(sample.cpu_pct, 35);
  assert.equal(sample.memory_pct, 40);
  assert.equal(sample.uptime_s, 10);
  assert.equal(sample.interfaces[0].in_bps, undefined);
  assert.equal(sample.snmp_ok, true);
  assert.equal(sample.source, "simulator");
  assert.match(sample.sample_id, /^[\da-f-]{36}$/);
  t += 2000;
  tables[INTERFACES.in64][1] = Buffer.from("000000000000044c", "hex");
  ({ sample } = await collect(device, tracker, deps));
  assert.equal(sample.interfaces[0].in_bps, 4000);
  assert.equal(lib.closed(), 2);
  const payload = JSON.parse(JSON.stringify(sample));
  const allowed = [
    "device_id",
    "sample_id",
    "name",
    "host",
    "source",
    "observed_at",
    "snmp_ok",
    "reachable",
    "latency_ms",
    "packet_loss",
    "sys_descr",
    "sys_name",
    "uptime_s",
    "cpu_pct",
    "memory_pct",
    "interfaces",
  ];
  assert.ok(Object.keys(payload).every((k) => allowed.includes(k)));
  assert.ok(!("profile" in payload) && !("community" in payload));
  assert.ok(
    Object.keys(payload.interfaces[0]).every((k) =>
      [
        "index",
        "name",
        "oper_status",
        "admin_status",
        "in_bps",
        "out_bps",
      ].includes(k),
    ),
  );
});

test("generic partial SNMP and failed system query do not fabricate data", async () => {
  const lib = mockLibrary(
    { [SYSTEM.object_id]: "1.3.6.1.4.1.2636.1" },
    { [INTERFACES.oper]: { 1: 1 } },
  );
  const tracker = new RateTracker();
  const ok = await pollSnmp(device, tracker, { library: lib, logger: quiet });
  assert.equal(ok.profile, "generic-snmp");
  assert.equal(ok.data.snmp_ok, true);
  assert.equal(ok.data.cpu_pct, undefined);
  const bad = mockLibrary({}, {}, true);
  const fail = await pollSnmp(device, tracker, { library: bad, logger: quiet });
  assert.deepEqual(fail.data, { snmp_ok: false });
  assert.equal(bad.closed(), 1);
});

test("upload to real local HTTP server retries 503 with same sample id and key", async () => {
  const requests = [];
  const s = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    requests.push({
      url: req.url,
      key: req.headers["x-collector-key"],
      body: JSON.parse(raw),
    });
    res.statusCode = requests.length === 1 ? 503 : 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ success: requests.length > 1 }));
  });
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  try {
    await upload(
      { sample_id: "stable" },
      { baseUrl: `http://127.0.0.1:${s.address().port}/api/v1`, key },
      { sleep: async () => {} },
    );
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal(requests[0].url, "/api/v1/metrics/ingest");
    assert.equal(requests[0].key, key);
  } finally {
    await new Promise((r) => s.close(r));
  }
});

test("HTTP 401 does not retry", async () => {
  let count = 0;
  await assert.rejects(
    upload(
      {},
      { baseUrl: "http://backend/api/v1", key },
      {
        fetchImpl: async () => {
          count++;
          return new Response("", { status: 401 });
        },
        sleep: async () => {},
      },
    ),
    /401/,
  );
  assert.equal(count, 1);
});

test("pool limits concurrent work", async () => {
  let active = 0,
    max = 0;
  await pool([1, 2, 3, 4, 5], 2, async () => {
    active++;
    max = Math.max(active, max);
    await new Promise((r) => setTimeout(r, 5));
    active--;
  });
  assert.equal(max, 2);
});
