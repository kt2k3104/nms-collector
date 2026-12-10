"use strict";

const { loadConfig } = require("./services/config.service");

const { run } = require("./services/polling.service");

async function main() {
  const config = loadConfig();
  const controller = new AbortController();

  for (const event of ["SIGTERM", "SIGINT"])
    process.once(event, () => controller.abort());

  await run(config, controller.signal);
}

if (require.main === module)
  main().catch((e) => {
    console.error(`Collector startup failed: ${e.message}`);
    process.exitCode = 1;
  });
