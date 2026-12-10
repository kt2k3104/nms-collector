"use strict";

const { counter } = require("./values");

// Use monotonic time and BigInt. Do not guess whether a decreasing counter wrapped or reset.
class RateTracker {
  constructor(maxGapMs = 120000) {
    this.previous = new Map();
    this.maxGapMs = maxGapMs;
  }
  update(key, { value, bits, t, uptime, discontinuity, identity }) {
    const v = counter(value);

    const old = this.previous.get(key);

    if (v === undefined || !Number.isFinite(t)) {
      this.previous.delete(key);
      return undefined;
    }

    this.previous.set(key, { v, bits, t, uptime, discontinuity, identity });

    if (
      !old ||
      old.bits !== bits ||
      old.identity !== identity ||
      t <= old.t ||
      t - old.t > this.maxGapMs ||
      v < old.v
    )
      return undefined;

    if (uptime !== undefined && old.uptime !== undefined && uptime < old.uptime)
      return undefined;

    if (
      discontinuity !== undefined &&
      old.discontinuity !== undefined &&
      discontinuity !== old.discontinuity
    )
      return undefined;

    const result = (Number(v - old.v) * 8000) / (t - old.t);

    return Number.isFinite(result) ? Math.round(result) : undefined;
  }

  clearDevice(id) {
    for (const key of this.previous.keys())
      if (key.startsWith(`${id}:`)) this.previous.delete(key);
  }

  prune(t) {
    for (const [key, v] of this.previous)
      if (t - v.t > this.maxGapMs) this.previous.delete(key);
  }
}

module.exports = { RateTracker };
