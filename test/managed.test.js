"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadConfig } = require("../src/services/config.service");
const {
  resolveRemoteConfig,
  synchronize,
  heartbeat,
} = require("../src/services/remote-config.service");
const { collect } = require("../src/services/polling.service");
const { upload } = require("../src/services/api.service");
const key = "test-key-012345678901234567890";
const config = loadConfig({
  COLLECTOR_ID: "collector-test",
  COLLECTOR_KEY: key,
  DEVICES_FILE: "does-not-exist",
});

const d = {
  id: "r1",
  name: "Router",
  host: "172.30.250.11",
  source: "simulator",
  profile: "cisco-ios",
  port: 161,
  credential_ref: "lab-public",
  config_version: 1,
};

const reply = {
  collector_id: "collector-test",
  poll_seconds: 15,
  devices: [d],
};

const quiet = { warn() {} };

test("managed mode ignores local device file; supports empty config", () => {
  assert.equal(config.collectorId, "collector-test");
  assert.deepEqual(config.devices, []);
  assert.deepEqual(
    resolveRemoteConfig(config, { ...reply, devices: [] }, {}, quiet).devices,
    [],
  );
});

test("managed config uses local credential only, sends revision", async () => {
  const r = resolveRemoteConfig(
    config,
    { ...reply, devices: [{ ...d, community: "untrusted" }] },
    { "lab-public": "local-secret" },
    quiet,
  );

  assert.equal(r.devices[0].community, "local-secret");

  const { sample } = await collect(
    r.devices[0],
    {},
    {
      pingFn: async () => ({ reachable: true }),
      snmpFn: async () => ({ profile: "cisco-ios", data: { snmp_ok: true } }),
    },
  );

  assert.equal(sample.config_version, 1);
  assert.ok(!("community" in sample));
});

test("missing credential skips only affected device; rejects duplicate devices and wrong collector", () => {
  assert.deepEqual(resolveRemoteConfig(config, reply, {}, quiet).devices, []);
  assert.throws(() =>
    resolveRemoteConfig(
      config,
      { ...reply, collector_id: "another" },
      {},
      quiet,
    ),
  );

  assert.throws(() =>
    resolveRemoteConfig(config, { ...reply, devices: [d, d] }, {}, quiet),
  );
});

test("configuration, heartbeat and upload send scoped identity", async () => {
  const requests = [];
  const fetchImpl = async (url, opts) => {
    requests.push({ url, opts });
    return Response.json(url.endsWith("/config") ? reply : { success: true });
  };

  const r = await synchronize(config, quiet, {
    fetchImpl,
    readCredentials: () => ({ "lab-public": "public" }),
  });

  assert.equal(r.devices.length, 1);

  await heartbeat(config, { fetchImpl });

  await upload({ config_version: 1 }, config, { fetchImpl });

  for (const { opts } of requests) {
    assert.equal(opts.headers["x-collector-id"], "collector-test");
    assert.equal(opts.headers["x-collector-key"], key);
    assert.equal(opts.redirect, "error");
  }

  assert.deepEqual(JSON.parse(requests[1].opts.body), { version: "0.3.0" });
});

test("config rejection is not replaced by static config", async () => {
  await assert.rejects(
    synchronize(config, quiet, {
      fetchImpl: async () => new Response("", { status: 401 }),
    }),
    /HTTP 401/,
  );
});
