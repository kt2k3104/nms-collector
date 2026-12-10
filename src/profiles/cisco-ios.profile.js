"use strict";

const { number, averagePercent, percent } = require("../utils/values");

module.exports = {
  id: "cisco-ios",
  tables: {
    cpu: "1.3.6.1.4.1.9.9.109.1.1.1.1.3",
    used: "1.3.6.1.4.1.9.9.48.1.1.1.5",
    free: "1.3.6.1.4.1.9.9.48.1.1.1.6",
  },
  metrics(t) {
    let used = 0,
      free = 0;

    for (const [index, value] of Object.entries(t.used || {})) {
      const u = number(value),
        f = number(t.free?.[index]);
      if (u !== undefined && f !== undefined && u >= 0 && f >= 0) {
        used += u;
        free += f;
      }
    }
    return {
      cpu_pct: averagePercent(Object.values(t.cpu || {})),
      memory_pct:
        used + free > 0 ? percent((100 * used) / (used + free)) : undefined,
    };
  },
};
