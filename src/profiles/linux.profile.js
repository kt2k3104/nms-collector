"use strict";

const { number, averagePercent, percent } = require("../utils/values");

// HOST-RESOURCES-MIB: only hrStorageRam, never disk/swap; if ambiguous, omit memory.
module.exports = {
  id: "linux",
  tables: {
    cpu: "1.3.6.1.2.1.25.3.3.1.2",
    storageType: "1.3.6.1.2.1.25.2.3.1.2",
    storageSize: "1.3.6.1.2.1.25.2.3.1.5",
    storageUsed: "1.3.6.1.2.1.25.2.3.1.6",
  },
  metrics(t) {
    const ram = Object.entries(t.storageType || {}).filter(
      ([, v]) => String(v).replace(/^\./, "") === "1.3.6.1.2.1.25.2.1.2",
    );
    let memory_pct;
    if (ram.length === 1) {
      const [i] = ram[0];
      const size = number(t.storageSize?.[i]),
        used = number(t.storageUsed?.[i]);
      if (size > 0 && used >= 0) memory_pct = percent((100 * used) / size);
    }
    return { cpu_pct: averagePercent(Object.values(t.cpu || {})), memory_pct };
  },
};
