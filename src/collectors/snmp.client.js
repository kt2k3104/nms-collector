"use strict";
// The dependency is loaded only when used, so pure unit tests need no installed packages.
function openSession(device, library = require("net-snmp")) {
  return library.createSession(device.host, device.community, {
    port: device.port,
    version: library.Version2c,
    timeout: 1500,
    retries: 1,
  });
}

function get(session, oids, library) {
  return new Promise((resolve, reject) =>
    session.get(oids, (err, vars) => {
      if (err) return reject(err);
      resolve(
        Object.fromEntries(
          (vars || [])
            .filter((v) => !library.isVarbindError(v))
            .map((v) => [v.oid, v.value]),
        ),
      );
    }),
  );
}

function walk(
  session,
  oid,
  library,
  { maxRows = 1024, timeoutMs = 8000 } = {},
) {
  return new Promise((resolve, reject) => {
    const rows = Object.create(null);
    let count = 0,
      ended = false;

    const finish = (err) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      err ? reject(err) : resolve(rows);
    };

    const timer = setTimeout(
      () => finish(new Error("SNMP subtree deadline exceeded")),
      timeoutMs,
    );

    try {
      session.subtree(
        oid,
        20,
        (batch) => {
          if (ended) return true;
          for (const v of batch || []) {
            if (library.isVarbindError(v) || !v.oid.startsWith(oid + "."))
              continue;
            const index = v.oid.slice(oid.length + 1);
            if (!Object.hasOwn(rows, index)) count++;
            if (count > maxRows) {
              finish(new Error("SNMP subtree row limit exceeded"));
              return true;
            }
            rows[index] = v.value;
          }
          return false;
        },
        finish,
      );
    } catch (e) {
      finish(e);
    }
  });
}

module.exports = { openSession, get, walk };
