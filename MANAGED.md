# Collector v0.3.0 managed mode — patch for v0.2.0

This ZIP is an overlay, not a replacement repository. Apply to the v0.2.0 Collector that already runs the Cisco and Linux lab. It changes three source files and adds one remote-config service and adds tests/Compose overlay/example credentials. Keep your existing `.git`, `.env*`, `package.json`, `package-lock.json`, `compose.yaml`, `compose.linux.yaml`, and existing device configs. Optionally update package version with `npm version 0.3.0 --no-git-tag-version` (no dependency changes). The runtime log reports 0.3.0.

Without `COLLECTOR_ID`, static mode remains compatible with both Backend v0.1 and v0.2 (unassigned devices only). With `COLLECTOR_ID`, uses new Backend v0.2 management APIs, so set it only after upgrading Backend, registering a collector and assigning devices. Never use the legacy global key for managed mode.

## Quick start

1. `npm test` (original 14 tests plus 5 managed tests).
2. On Backend v0.2 Swagger (`http://localhost:9000/api/docs`), login as admin and authorize JWT. POST `/collectors` with `{"id":"collector-01","name":"Local Lab Collector","poll_seconds":15}`. Save returned `key` once. PATCH existing router-01/router-02/linux-01 to set `collector_id`, `profile`, `credential_ref`, as documented in Backend docs/UPGRADE.md. Keep IDs so old history remains.
3. Stop static collector using the same compose files as before. Make local credential file and environment:

```bash
cp config/credentials.example.json config/credentials.local.json
cp .env.local .env.managed.local
chmod 600 config/credentials.local.json .env.managed.local
```

In `.env.managed.local`, set `CLOUD_API_URL=http://backend:9000/api/v1`, `COLLECTOR_ID=collector-01`, `COLLECTOR_KEY=<one-time-managed-key>`. Keep other settings as needed. `config/credentials.local.json` maps refs to actual SNMP communities on this machine. Example only uses `public` for the isolated lab; do not reuse outside it. The config/.gitignore excludes the local credentials file. No secrets sent to Backend (only Collector API key over HTTP local or HTTPS remote).

```bash
docker compose --env-file .env.managed.local -f compose.yaml -f compose.linux.yaml -f compose.managed.yaml up -d --build collector linux1 router1 router2
docker compose --env-file .env.managed.local -f compose.yaml -f compose.linux.yaml -f compose.managed.yaml logs -f collector
```

For two-router lab omit `-f compose.linux.yaml` and `linux1`. For external Linux host use `-f compose.external.yaml -f compose.managed.yaml` with the correct host routes and API URL.

Managed mode fetches `/collectors/config` every cycle, sends `/collectors/heartbeat`, polls assigned enabled devices, uploads with `x-collector-id`, `x-collector-key`, and `config_version`. Poll interval comes from Backend (POLL_SECONDS local is startup/failure fallback). No static fallback if config fetch fails, preventing collection of revoked assignments. Missing credential skips affected device; log explains missing reference without disclosing secret. Zero devices is valid; heartbeat continues. Rate tracker resets if assignment/config revision changes. Heartbeat occurs per successful sync (not a separate independent thread); long polling cycles may delay heartbeat. Local credentials are re-read each successful nonempty config sync.

Cloud: use separate `.env.managed.production` with registered Cloud collector ID/key and HTTPS URL after Backend cloud schema upgrade. Local database configurations are not automatically copied to Cloud. Never commit `.env*` or real credential files. Switching back to static mode for managed-assigned devices will not work unless those assignments are separately reverted; do not overwrite production history to roll back.

## Validation

19/19 Node tests passed in the source-generation environment (mock SNMP/HTTP plus original HTTP server retry test). End-to-end integration with NestJS/PostgreSQL and Docker not run there. Test on local before Cloud.
