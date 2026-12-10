"use strict";

const fs = require("node:fs");
const { normalizeDevice } = require("./config.service");

async function request(
  config,
  path,
  { method = "GET", body, fetchImpl = fetch } = {},
) {
  const r = await fetchImpl(config.baseUrl + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-collector-id": config.collectorId,
      "x-collector-key": config.key,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    redirect: "error",
    cache: "no-store",
  });

  if (!r.ok) {
    await r.body?.cancel().catch(() => {});
    throw Error(`HTTP ${r.status}`);
  }

  return r.json();
}

function credentials(file) {
  let data;

  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw Error("Cannot read SNMP credentials file");
  }

  if (!data || typeof data !== "object" || Array.isArray(data))
    throw Error("Invalid SNMP credentials file");
  return data;
}

function resolveRemoteConfig(config, data, secrets, logger = console) {
  if (
    !data ||
    data.collector_id !== config.collectorId ||
    !Array.isArray(data.devices) ||
    data.devices.length > 100 ||
    !Number.isInteger(data.poll_seconds) ||
    data.poll_seconds < 5 ||
    data.poll_seconds > 3600
  )
    throw Error("Invalid backend configuration");

  if (new Set(data.devices.map((d) => d?.id)).size !== data.devices.length)
    throw Error("Duplicate device ids in backend configuration");

  const devices = [];

  for (const raw of data.devices) {
    // Only use secrets explicitly provisioned locally; never trust a remote
    // community string, and never echo a community or a credential in logs.
    if (
      !raw ||
      typeof raw.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(raw.id) ||
      !Number.isInteger(raw.config_version) ||
      raw.config_version < 1 ||
      raw.config_version > 2147483647 ||
      typeof raw.credential_ref !== "string"
    )
      throw Error("Invalid managed device record");

    const community = Object.hasOwn(secrets, raw.credential_ref)
      ? secrets[raw.credential_ref]
      : undefined;

    if (typeof community !== "string" || !community || community.length > 255) {
      logger.warn(`[${raw.id}] local SNMP credential missing; skipped`);
      continue;
    }

    try {
      const d = normalizeDevice({
        id: raw.id,
        name: raw.name,
        host: raw.host,
        profile: raw.profile,
        source: raw.source,
        port: raw.port,
        community,
      });
      devices.push({ ...d, config_version: raw.config_version });
    } catch {
      logger.warn(`[${raw.id}] invalid managed device config; skipped`);
    }
  }

  return { intervalMs: data.poll_seconds * 1000, devices };
}

async function synchronize(
  config,
  logger = console,
  { fetchImpl = fetch, readCredentials = credentials } = {},
) {
  const data = await request(config, "/collectors/config", { fetchImpl });

  // Empty assignments are valid and do not require an SNMP secret.
  const secrets =
    Array.isArray(data?.devices) && data.devices.length
      ? readCredentials(config.credentialsFile)
      : {};

  return resolveRemoteConfig(config, data, secrets, logger);
}

async function heartbeat(config, { fetchImpl = fetch } = {}) {
  const result = await request(config, "/collectors/heartbeat", {
    method: "POST",
    body: { version: "0.3.0" },
    fetchImpl,
  });

  if (result?.success !== true) throw Error("Heartbeat not acknowledged");
}

module.exports = { resolveRemoteConfig, synchronize, heartbeat };
