"use strict";

const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const run = promisify(execFile);

function parsePing(output) {
  const loss = output.match(/([\d.]+)% packet loss/);
  const rtt = output.match(/(?:rtt|round-trip).*?=\s*[\d.]+\/([\d.]+)\//);

  if (!loss) return {};

  const packet_loss = Number(loss[1]);

  if (!Number.isFinite(packet_loss) || packet_loss < 0 || packet_loss > 100)
    return {};

  const latency_ms = rtt ? Number(rtt[1]) : undefined;

  return {
    reachable: packet_loss < 100,
    packet_loss,
    ...(Number.isFinite(latency_ms) && latency_ms >= 0 ? { latency_ms } : {}),
  };
}

async function ping(host) {
  try {
    const { stdout } = await run(
      "ping",
      ["-n", "-c", "3", "-W", "1", "--", host],
      { timeout: 8000, env: { ...process.env, LC_ALL: "C" } },
    );

    return parsePing(stdout);
  } catch (e) {
    return parsePing(e.stdout || "");
  } // Missing binary/DNS failure is unknown, not measured 100% loss.
}

module.exports = { ping, parsePing };
