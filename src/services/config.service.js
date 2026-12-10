"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { isIP } = require("node:net");
const { profiles } = require("../profiles/profile.registry");
function integer(value, fallback, min, max, label) {
  const n = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(`${label} must be an integer ${min}..${max}`);
  return n;
}
function normalizeDevice(d) {
  if (!d || typeof d !== "object" || Array.isArray(d))
    throw new Error("Invalid device object");
  if (typeof d.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(d.id))
    throw new Error("Device id must be 1..80 letters, digits, _ or -");
  if (typeof d.name !== "string" || !d.name.trim() || d.name.length > 100)
    throw new Error(`${d.id}: invalid name`);
  // This MVP uses IPv4 SNMP transport and IPv4 or DNS names. Never pass flags or URLs to ping.
  if (
    typeof d.host !== "string" ||
    d.host.length > 253 ||
    !(
      isIP(d.host) === 4 ||
      /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(d.host)
    ) ||
    isIP(d.host) === 6
  )
    throw new Error(`${d.id}: use IPv4 or DNS hostname`);
  const profile = d.profile ?? "auto";
  if (profile !== "auto" && !Object.hasOwn(profiles, profile))
    throw new Error(`${d.id}: unsupported profile`);
  const source = d.source ?? "virtual";
  if (!["simulator", "real", "virtual"].includes(source))
    throw new Error(`${d.id}: invalid source`);
  if (d.snmp_enabled === false)
    throw new Error(`${d.id}: ICMP-only requires a backend contract update`);
  const community = d.community_env
    ? process.env[d.community_env]
    : d.community;
  if (typeof community !== "string" || !community || community.length > 255)
    throw new Error(`${d.id}: configure SNMP community (or community_env)`);
  return {
    id: d.id,
    name: d.name,
    host: d.host,
    profile,
    source,
    community,
    port: integer(d.port, 161, 1, 65535, `${d.id} port`),
  };
}
function loadConfig(env = process.env) {
  const base = new URL(env.CLOUD_API_URL || "http://backend:9000/api/v1");
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname.replace(/\/$/, "") !== "/api/v1"
  )
    throw new Error("CLOUD_API_URL must be http(s)://host/api/v1");
  if (
    base.protocol === "http:" &&
    !["backend", "localhost", "127.0.0.1"].includes(base.hostname) &&
    env.ALLOW_INSECURE_HTTP !== "true"
  )
    throw new Error(
      "Use HTTPS for remote backend; ALLOW_INSECURE_HTTP=true only for trusted lab",
    );
  if (typeof env.COLLECTOR_KEY !== "string" || env.COLLECTOR_KEY.length < 24)
    throw new Error("COLLECTOR_KEY must have at least 24 characters");

  const config = {
    baseUrl: base.href.replace(/\/$/, ""),
    key: env.COLLECTOR_KEY,
    intervalMs: integer(env.POLL_SECONDS, 15, 5, 3600, "POLL_SECONDS") * 1000,
    concurrency: integer(env.POLL_CONCURRENCY, 2, 1, 8, "POLL_CONCURRENCY"),
  };

  // With an ID, the backend is the sole source of device assignments. Do not
  // silently fall back to a static list if config synchronization fails.
  if (env.COLLECTOR_ID) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(env.COLLECTOR_ID))
      throw new Error("Invalid COLLECTOR_ID");

    return {
      ...config,
      collectorId: env.COLLECTOR_ID,
      credentialsFile:
        env.SNMP_CREDENTIALS_FILE || "config/credentials.local.json",
      devices: [],
    };
  }

  let raw;
  try {
    raw = JSON.parse(
      env.DEVICES_JSON ||
        fs.readFileSync(
          path.resolve(env.DEVICES_FILE || "config/devices.json"),
          "utf8",
        ),
    );
  } catch {
    throw new Error(
      "Cannot read/parse device configuration (DEVICES_JSON or DEVICES_FILE)",
    );
  }
  if (!Array.isArray(raw) || !raw.length || raw.length > 100)
    throw new Error("Configure 1..100 devices");
  const devices = raw.map(normalizeDevice);
  if (new Set(devices.map((d) => d.id)).size !== devices.length)
    throw new Error("Duplicate device ids");
  return { ...config, devices };
}
module.exports = { loadConfig, normalizeDevice };
