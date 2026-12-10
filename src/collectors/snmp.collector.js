"use strict";

const { SYSTEM, INTERFACES } = require("../profiles/generic-snmp.profile");
const { resolveProfile } = require("../profiles/profile.registry");
const { number, text, counter } = require("../utils/values");
const { openSession, get, walk } = require("./snmp.client");
const { performance } = require("node:perf_hooks");

function normalizeInterfaces(device, tables, tracker, t, uptime) {
  const indices = [
    ...new Set(
      [
        "ifName",
        "ifDescr",
        "admin",
        "oper",
        "in64",
        "out64",
        "in32",
        "out32",
      ].flatMap((k) => Object.keys(tables[k] || {})),
    ),
  ]
    .filter((i) => /^\d{1,80}$/.test(i))
    .sort((a, b) => Number(a) - Number(b))
    .slice(0, 128);

  return indices.map((index) => {
    const name =
      text(tables.ifName?.[index], 255) || text(tables.ifDescr?.[index], 255);

    const admin = number(tables.admin?.[index]),
      oper = number(tables.oper?.[index]);

    const item = { index, name };

    if (Number.isInteger(admin) && admin >= 1 && admin <= 3)
      item.admin_status = admin;

    if (Number.isInteger(oper) && oper >= 1 && oper <= 7)
      item.oper_status = oper;

    for (const dir of ["in", "out"]) {
      const high = tables[dir + "64"]?.[index],
        use64 = counter(high) !== undefined;
      const value = use64 ? high : tables[dir + "32"]?.[index];
      const rate = tracker.update(`${device.id}:${index}:${dir}`, {
        value,
        bits: use64 ? 64 : 32,
        t,
        uptime,
        discontinuity: number(tables.discontinuity?.[index]),
        identity: name,
      });
      if (rate !== undefined) item[dir + "_bps"] = rate;
    }

    return item;
  });
}

async function pollSnmp(
  device,
  tracker,
  { library, logger = console, now = () => performance.now() } = {},
) {
  const lib = library || require("net-snmp");
  let session;

  try {
    session = openSession(device, lib);
    // net-snmp sessions can emit transport errors; avoid an unhandled EventEmitter error.
    session.on?.("error", () => {});

    const system = await get(session, Object.values(SYSTEM), lib);

    if (!Object.keys(system).length)
      throw new Error("No accessible system OID");

    const ticks = number(system[SYSTEM.uptime]);

    const sys_descr = text(system[SYSTEM.sys_descr]);

    const profile = resolveProfile(
      device.profile,
      system[SYSTEM.object_id],
      sys_descr,
    );

    const entries = Object.entries({ ...INTERFACES, ...profile.tables });

    const tables = {};

    const failures = [];

    // Bound simultaneous SNMP requests per device; preserve data from successful columns.
    for (let i = 0; i < entries.length; i += 5) {
      await Promise.all(
        entries.slice(i, i + 5).map(async ([key, oid]) => {
          try {
            tables[key] = await walk(session, oid, lib);
          } catch {
            tables[key] = {};
            failures.push(key);
          }
        }),
      );
    }

    if (failures.length)
      logger.warn(
        `[${device.id}] SNMP columns unavailable: ${failures.join(",")}`,
      );

    const t = now();

    tracker.prune(t);

    if (!Object.values(tables).some((v) => Object.keys(v).length))
      tracker.clearDevice(device.id);

    return {
      profile: profile.id,
      data: {
        snmp_ok: true,
        sys_descr,
        sys_name: text(system[SYSTEM.sys_name], 255),
        uptime_s: ticks >= 0 ? ticks / 100 : undefined,
        ...profile.metrics(tables),
        interfaces: normalizeInterfaces(device, tables, tracker, t, ticks),
      },
    };
  } catch {
    tracker.clearDevice(device.id);
    logger.warn(`[${device.id}] SNMP system query failed`);
    return { profile: device.profile, data: { snmp_ok: false } };
  } finally {
    session?.close();
  }
}

module.exports = { pollSnmp, normalizeInterfaces };
