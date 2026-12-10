// OID map adapted from the supplied TikTok-derived project: cisco-ios-generic.profile.ts.
const snmp = require("net-snmp");

const { execFile } = require("node:child_process");

const { randomUUID } = require("node:crypto");

const { promisify } = require("node:util");

const run = promisify(execFile);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const OID = {
  descr: "1.3.6.1.2.1.1.1.0",
  uptime: "1.3.6.1.2.1.1.3.0",
  name: "1.3.6.1.2.1.1.5.0",
  cpu: "1.3.6.1.4.1.9.9.109.1.1.1.1.3",
  used: "1.3.6.1.4.1.9.9.48.1.1.1.5",
  free: "1.3.6.1.4.1.9.9.48.1.1.1.6",
  ifName: "1.3.6.1.2.1.2.2.1.2",
  admin: "1.3.6.1.2.1.2.2.1.7",
  oper: "1.3.6.1.2.1.2.2.1.8",
  in32: "1.3.6.1.2.1.2.2.1.10",
  out32: "1.3.6.1.2.1.2.2.1.16",
  in64: "1.3.6.1.2.1.31.1.1.1.6",
  out64: "1.3.6.1.2.1.31.1.1.1.10",
};

function number(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function text(v) {
  return Buffer.isBuffer(v)
    ? v.toString("utf8").slice(0, 2048)
    : typeof v === "string"
      ? v.slice(0, 2048)
      : undefined;
}

function counter(v) {
  if (Buffer.isBuffer(v))
    return v.length ? BigInt("0x" + v.toString("hex")) : 0n;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v >>> 0);
  return undefined;
}

function get(s, oids) {
  return new Promise((resolve, reject) =>
    s.get(oids, (err, v) =>
      err ? reject(err) : resolve(v.filter((x) => !snmp.isVarbindError(x))),
    ),
  );
}

function walk(s, oid) {
  return new Promise((resolve, reject) => {
    const all = {};
    s.subtree(
      oid,
      20,
      (batch) => {
        for (const v of batch)
          if (!snmp.isVarbindError(v) && v.oid.startsWith(oid + "."))
            all[v.oid.slice(oid.length + 1)] = v.value;
      },
      (err) => (err ? reject(err) : resolve(all)),
    );
  });
}

async function ping(host) {
  try {
    let output;
    try {
      output = (
        await run("ping", ["-n", "-c", "3", "-W", "1", "--", host], {
          timeout: 8000,
          env: { ...process.env, LC_ALL: "C" },
        })
      ).stdout;
    } catch (e) {
      output = e.stdout || "";
    }
    const loss = output.match(/([\d.]+)% packet loss/);
    const latency = output.match(/(?:rtt|round-trip).*?=\s*[\d.]+\/([\d.]+)\//);
    if (!loss) return {};
    return {
      reachable: Number(loss[1]) < 100,
      packet_loss: Number(loss[1]),
      ...(latency ? { latency_ms: Number(latency[1]) } : {}),
    };
  } catch {
    return {};
  }
}

const previous = new Map();

function rate(key, value, t, uptime) {
  const current = counter(value);
  if (current === undefined) return undefined;
  const old = previous.get(key);
  previous.set(key, { v: current, t, uptime });
  if (
    !old ||
    t <= old.t ||
    current < old.v ||
    (uptime !== undefined && old.uptime !== undefined && uptime < old.uptime)
  )
    return undefined;
  const n = (Number(current - old.v) * 8) / ((t - old.t) / 1000);
  return Number.isFinite(n) ? Math.round(n) : undefined;
}

async function pollSnmp(d) {
  const s = snmp.createSession(d.host, d.community || "public", {
    port: d.port || 161,
    version: snmp.Version2c,
    timeout: 1500,
    retries: 1,
  });
  try {
    let vars;
    try {
      vars = await get(s, [OID.descr, OID.uptime, OID.name]);
    } catch (e) {
      console.warn(d.id, "SNMP GET:", e.message);
      return { snmp_ok: false };
    }
    if (!vars.length) return { snmp_ok: false };
    const v = Object.fromEntries(vars.map((x) => [x.oid, x.value]));
    const ticks = number(v[OID.uptime]);
    const data = {
      snmp_ok: true,
      sys_descr: text(v[OID.descr]),
      sys_name: text(v[OID.name])?.slice(0, 255),
      uptime_s: ticks === undefined ? undefined : ticks / 100,
    };
    const keys = [
      "cpu",
      "used",
      "free",
      "ifName",
      "admin",
      "oper",
      "in64",
      "out64",
      "in32",
      "out32",
    ];
    const results = await Promise.allSettled(keys.map((k) => walk(s, OID[k])));
    const tables = Object.fromEntries(
      keys.map((k, i) => [
        k,
        results[i].status === "fulfilled" ? results[i].value : {},
      ]),
    );
    const cpus = Object.values(tables.cpu).filter(
      (x) => typeof x === "number" && x >= 0 && x <= 100,
    );
    if (cpus.length)
      data.cpu_pct = cpus.reduce((a, b) => a + b, 0) / cpus.length;
    let used = 0,
      free = 0;
    for (const k of Object.keys(tables.used)) {
      const u = number(tables.used[k]),
        f = number(tables.free[k]);
      if (u !== undefined && f !== undefined && u >= 0 && f >= 0) {
        used += u;
        free += f;
      }
    }
    if (used + free > 0) data.memory_pct = (100 * used) / (used + free);
    const indices = [
      ...new Set([
        ...Object.keys(tables.ifName),
        ...Object.keys(tables.oper),
        ...Object.keys(tables.admin),
      ]),
    ].slice(0, 128);
    const t = Date.now();
    data.interfaces = indices.map((index) => {
      const i = { index, name: text(tables.ifName[index])?.slice(0, 255) };
      const a = number(tables.admin[index]),
        o = number(tables.oper[index]);
      if (a >= 1 && a <= 3) i.admin_status = a;
      if (o >= 1 && o <= 7) i.oper_status = o;
      for (const dir of ["in", "out"]) {
        const high = tables[dir + "64"][index];
        const val = high ?? tables[dir + "32"][index];
        const bps = rate(
          `${d.id}:${index}:${dir}:${high !== undefined ? "64" : "32"}`,
          val,
          t,
          ticks,
        );
        if (bps !== undefined) i[dir + "_bps"] = bps;
      }
      return i;
    });
    return data;
  } finally {
    s.close();
  }
}

async function collect(d) {
  const observed_at = new Date().toISOString();
  const [icmp, snmpData] = await Promise.all([
    ping(d.host),
    pollSnmp(d).catch((e) => {
      console.warn(d.id, e.message);
      return { snmp_ok: false };
    }),
  ]);
  return {
    device_id: d.id,
    sample_id: randomUUID(),
    name: d.name,
    host: d.host,
    source: d.source || "simulator",
    observed_at,
    ...icmp,
    ...snmpData,
  };
}

async function send(sample) {
  const base = (
    process.env.CLOUD_API_URL || "http://backend:9000/api/v1"
  ).replace(/\/$/, "");
  const res = await fetch(`${base}/metrics/ingest`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-collector-key": process.env.COLLECTOR_KEY,
    },
    body: JSON.stringify(sample),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok)
    throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

async function main() {
  if (!process.env.COLLECTOR_KEY) throw new Error("COLLECTOR_KEY required");
  const devices = JSON.parse(
    process.env.DEVICES_JSON ||
      '[{"id":"router-01","name":"Cisco Router 01","host":"172.30.250.11"},{"id":"router-02","name":"Cisco Router 02","host":"172.30.250.12"}]',
  );
  if (!Array.isArray(devices) || !devices.length)
    throw new Error("DEVICES_JSON must be a nonempty array");
  const interval = Math.max(5, Number(process.env.POLL_SECONDS || 15)) * 1000;
  while (true) {
    const started = Date.now();
    await Promise.all(
      devices.map(async (d) => {
        try {
          const sample = await collect(d);
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              await send(sample);
              console.log(
                sample.observed_at,
                d.id,
                "SNMP:",
                sample.snmp_ok,
                "ICMP:",
                sample.reachable,
                "CPU:",
                sample.cpu_pct,
              );
              break;
            } catch (e) {
              if (attempt === 1) throw e;
              await wait(1000);
            }
          }
        } catch (e) {
          console.error(d.id, "poll/upload failed:", e.message);
        }
      }),
    );
    await wait(Math.max(1000, interval - (Date.now() - started)));
  }
}

if (require.main === module)
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });

module.exports = { rate, number, counter };
