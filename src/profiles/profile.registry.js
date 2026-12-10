"use strict";

const { profile: generic } = require("./generic-snmp.profile");

const cisco = require("./cisco-ios.profile");

const linux = require("./linux.profile");

const profiles = Object.freeze(
  Object.fromEntries([generic, cisco, linux].map((p) => [p.id, p])),
);

function resolveProfile(id, objectId, description = "") {
  if (id !== "auto") {
    if (!Object.hasOwn(profiles, id)) throw new Error(`Unknown profile: ${id}`);
    return profiles[id];
  }

  const oid = String(objectId ?? "").replace(/^\./, "");

  if (
    oid === "1.3.6.1.4.1.9" ||
    oid.startsWith("1.3.6.1.4.1.9.") ||
    /\bcisco\b.*\b(?:ios|ios-xe)\b/i.test(description)
  )
    return cisco;

  if (oid === "1.3.6.1.4.1.8072.3.2.10") return linux;
  return generic;
}

module.exports = { profiles, resolveProfile };
