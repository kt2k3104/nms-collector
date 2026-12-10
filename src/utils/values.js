"use strict";

const number = (v) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const text = (v, max = 2048) => {
  const s = Buffer.isBuffer(v)
    ? v.toString("utf8")
    : typeof v === "string"
      ? v
      : undefined;

  return s?.replace(/\0/g, "").slice(0, max);
};

const percent = (v) =>
  Number.isFinite(v) && v >= 0 && v <= 100 ? v : undefined;

function averagePercent(values) {
  const valid = values.map(percent).filter((v) => v !== undefined);

  return valid.length
    ? valid.reduce((a, b) => a + b, 0) / valid.length
    : undefined;
}

function counter(v) {
  if (Buffer.isBuffer(v))
    return v.length > 0 && v.length <= 8
      ? BigInt("0x" + v.toString("hex"))
      : undefined;

  if (typeof v === "bigint") return v >= 0n ? v : undefined;

  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0)
    return BigInt(v);

  return undefined;
}

module.exports = { number, text, percent, averagePercent, counter };
