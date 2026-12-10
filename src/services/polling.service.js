"use strict";

const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");
const { ping } = require("../collectors/icmp.collector");
const { pollSnmp } = require("../collectors/snmp.collector");
const { RateTracker } = require("../utils/counter");
const { upload } = require("./api.service");

async function collect(
  device,
  tracker,
  { pingFn = ping, snmpFn = pollSnmp } = {},
) {
  const [icmp, snmp] = await Promise.all([
    pingFn(device.host),
    snmpFn(device, tracker),
  ]);

  // Only fields accepted by the existing IngestDto. No profile or credentials transmitted.
  const sample = {
    device_id: device.id,
    sample_id: randomUUID(),
    name: device.name,
    host: device.host,
    source: device.source,
    observed_at: new Date().toISOString(),
    ...icmp,
    ...snmp.data,
  };

  return { sample, profile: snmp.profile };
}

async function pool(items, limit, fn) {
  let next = 0;

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i]);
      }
    }),
  );
}

async function run(config, signal, logger = console) {
  const tracker = new RateTracker(Math.max(120000, config.intervalMs * 4));

  logger.log(
    `Collector v0.2.0 | ${config.devices.length} devices | ${config.intervalMs / 1000}s target | ${config.baseUrl}`,
  );

  while (!signal.aborted) {
    const started = performance.now();

    await pool(config.devices, config.concurrency, async (device) => {
      if (signal.aborted) return;
      try {
        const { sample, profile } = await collect(device, tracker);

        await upload(sample, config);

        logger.log(
          `${sample.observed_at} ${device.id} profile=${profile} SNMP: ${sample.snmp_ok} ICMP: ${sample.reachable ?? "unknown"} CPU: ${sample.cpu_pct ?? "n/a"} RAM: ${sample.memory_pct ?? "n/a"} interfaces=${sample.interfaces?.length ?? 0} uploaded`,
        );
      } catch (e) {
        logger.error(
          `[${device.id}] poll/upload failed: ${e.name === "Error" || e.name === "HttpError" ? e.message : e.name}`,
        );
      }
    });

    if (signal.aborted) break;

    const elapsed = performance.now() - started;

    if (elapsed > config.intervalMs)
      logger.warn(
        `Polling cycle exceeded target (${Math.round(elapsed / 1000)}s)`,
      );

    try {
      await delay(Math.max(1000, config.intervalMs - elapsed), undefined, {
        signal,
      });
    } catch (e) {
      if (e.name !== "AbortError") throw e;
    }
  }
}

module.exports = { collect, pool, run };
