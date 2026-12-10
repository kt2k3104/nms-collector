"use strict";

const SYSTEM = Object.freeze({
  sys_descr: "1.3.6.1.2.1.1.1.0",
  object_id: "1.3.6.1.2.1.1.2.0",
  uptime: "1.3.6.1.2.1.1.3.0",
  sys_name: "1.3.6.1.2.1.1.5.0",
});

const INTERFACES = Object.freeze({
  ifDescr: "1.3.6.1.2.1.2.2.1.2",
  ifName: "1.3.6.1.2.1.31.1.1.1.1",
  admin: "1.3.6.1.2.1.2.2.1.7",
  oper: "1.3.6.1.2.1.2.2.1.8",
  in32: "1.3.6.1.2.1.2.2.1.10",
  out32: "1.3.6.1.2.1.2.2.1.16",
  in64: "1.3.6.1.2.1.31.1.1.1.6",
  out64: "1.3.6.1.2.1.31.1.1.1.10",
  discontinuity: "1.3.6.1.2.1.31.1.1.1.19",
});

module.exports = {
  SYSTEM,
  INTERFACES,
  profile: { id: "generic-snmp", tables: {}, metrics: () => ({}) },
};
