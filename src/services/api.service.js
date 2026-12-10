"use strict";
const { setTimeout: delay } = require("node:timers/promises");
class HttpError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}
async function upload(
  sample,
  config,
  { fetchImpl = fetch, sleep = delay } = {},
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetchImpl(`${config.baseUrl}/metrics/ingest`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-collector-key": config.key,
          ...(config.collectorId
            ? { "x-collector-id": config.collectorId }
            : {}),
        },
        body: JSON.stringify(sample),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});

        throw new HttpError(response.status);
      }

      const result = await response.json();

      if (result?.success !== true)
        throw new Error("Backend did not acknowledge sample");

      return;
    } catch (e) {
      if (
        attempt === 2 ||
        (e instanceof HttpError && e.status !== 429 && e.status < 500)
      )
        throw e;

      await sleep(1000 * (attempt + 1));
    }
  }
}
module.exports = { upload, HttpError };
