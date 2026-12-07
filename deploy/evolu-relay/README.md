# Private Evolu relay

This directory deploys the official Evolu reference relay. It stores encrypted changes separately from ai-hub's authoritative SQL database. It cannot run agents, authorize ai-hub API calls, or recover data that never reached it. Read [the architecture and recovery guide](../../docs/local-first.md) before rollout.

## Version and source verification

The Compose file pins `docker.io/evoluhq/relay:4.3.7` to Docker Hub index digest `sha256:c32cf491123dbef5bd2b88b99160064a11bf336a660afd21c52cfa9c80a84598`. On 2026-12-07 the [official registry response](https://registry.hub.docker.com/v2/repositories/evoluhq/relay/tags/4.3.7) listed Linux amd64 and arm64 images. The [official Docker workflow](https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/.github/workflows/docker.yaml) publishes this repository to Docker Hub from the released npm package. `@evolu/relay@4.3.7` depends on `@evolu/common@8.30.0`, matching this application's pinned client. [Published package metadata](https://registry.npmjs.org/@evolu/relay/4.3.7)

The [image source](https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/relay/Dockerfile) runs as `node`, stores data at `/app/data`, and includes an HTTP health check. Pinning a registry digest establishes which bytes to fetch. It does not itself verify the publisher's attestation. Before production, verify the pinned digest using the upstream attestation policy:

```sh
gh attestation verify \
  oci://docker.io/evoluhq/relay@sha256:c32cf491123dbef5bd2b88b99160064a11bf336a660afd21c52cfa9c80a84598 \
  --repo evoluhq/evolu \
  --signer-workflow evoluhq/evolu/.github/workflows/docker.yaml \
  --source-ref refs/heads/main
```

For upgrades, check client protocol compatibility, inspect package/source changes, verify the replacement attestation, update the version and digest together, and test restore and reconnect before production. Do not replace the pin with `latest` or `4`.

## Start behind a TLS proxy

Run from the ai-hub repository root:

```sh
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml config
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml up -d --wait
curl --fail http://127.0.0.1:4000/health
```

Only host loopback port 4000 is published. Configure a reverse proxy on that host for `wss://relay.example.com/`. [nginx.conf.example](nginx.conf.example) forwards WebSocket upgrades and uses 180-second read/send idle timeouts. Configure DNS, certificate renewal, and VPN routing separately. A proxy in another container cannot reach the relay through its own `127.0.0.1`; attach it to the Compose network and route to `evolu-relay:4000` instead. Keep the relay's port unpublished on public interfaces.

Require a private VPN for clients, or implement an explicit authenticator at the proxy/host boundary. The example assumes VPN-only ingress. DNS and TLS alone do not make a relay private. An OwnerId allowlist is not user authentication. The stock relay admits reachable clients and cannot enforce ai-hub workspace roles. [Relay access control](https://www.evolu.dev/docs/relay#access-control)

The browser configuration accepts no URL credentials, query, or fragment and sends no application-supplied authorization header. A public authenticator must support the browser WebSocket handshake through an established host session or another deliberately integrated mechanism. Do not put an access token in the relay URL. Prefer a VPN until that integration is implemented.

Set the application's backend environment and restart it:

```sh
AI_HUB_EVOLU_RELAY_URL='wss://relay.example.com/' npm start
```

This supplies a default to the browser. The Synchronizace UI's local per-scope override takes precedence, including an explicit empty URL to disable sync. `transports: []` keeps the public testing relay disabled. Local development may use `ws://localhost:4000/` or another literal loopback address. A page served over HTTPS must use `wss://`.

## Supported settings and monitoring

The reference runtime supports `PORT`, `EVOLU_RELAY_LOG_LEVEL`, and `EVOLU_RELAY_MAX_OWNER_BYTES`. There is no `HOST`, `EVOLU_RELAY_PORT`, or built-in password setting. Unknown or invalid `EVOLU_RELAY_*` values fail startup. See the [runtime source](https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/relay/src/index.ts).

The Compose quota defaults to `1GiB` per owner. Override the Compose interpolation variable with `RELAY_OWNER_QUOTA=2GiB`. This is a deployment choice, not an upstream default. Append-only history, updates, and soft deletion consume quota. Monitor total volume usage independently; the quota does not cap total disk consumption. The application stores old signed snapshots and changed thread chunks indefinitely.

`GET /health` and `HEAD /health` return 200 when the relay can read its database file and 503 otherwise. The image's inherited check probes this endpoint every 30 seconds. A healthy response does not prove a two-device sync completed. Watch disk capacity, container restarts, TLS expiry, and actual client reconnection separately. An unhealthy Docker container does not automatically restart; the restart policy handles process exit. Use `info` logs normally. `debug` exposes OwnerIds and rejected URLs; `trace` can expose write keys and encrypted records. Protect the database and any diagnostic logs. [Upstream operations guide](https://github.com/evoluhq/evolu/blob/4eedb2272841bdeb2d7c3387784ba157d2f33f1c/apps/relay/README.md)

## Backup and restore the relay

The named volume is `<compose-project>_relay-data`. Keep the same Compose project name when restoring. Stop the relay before taking a filesystem archive of the entire volume, so the SQLite database and any journal files form one consistent set. Avoid copying just a live `.db` file. For example, from the repository root:

```sh
umask 077
mkdir -p relay-backups
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml stop evolu-relay
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml run --rm --no-deps \
  --entrypoint tar -T -v "$PWD/relay-backups:/backup" evolu-relay \
  -C /app/data -czf /backup/relay-data.tar.gz .
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml up -d --wait
```

The helper runs under the official image's `node` user, uid 1000. Ensure the bind-mounted backup directory is writable by that uid, or use an operator-managed volume backup system. Keep timestamped archives and copy them off the relay host. Test a restore into a separate project and port before relying on them. Do not run `down -v` on production data.

To restore during a planned outage, stop the relay, retain a copy of the current volume, then extract the archive into an empty replacement volume using the same pinned image:

```sh
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml stop evolu-relay
# Only continue after preserving the current volume and providing an empty target.
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml run --rm --no-deps \
  --entrypoint tar -T -v "$PWD/relay-backups:/backup:ro" evolu-relay \
  -C /app/data -xzf /backup/relay-data.tar.gz
docker compose -p ai-hub-evolu-relay -f deploy/evolu-relay/compose.yaml up -d --wait
curl --fail http://127.0.0.1:4000/health
```

Do not extract over a live or nonempty database. Devices with newer retained history can upload it after reconnecting. An identity JSON alone cannot recover unsynced or missing relay history. The [full backup checklist](../../docs/local-first.md#backup-and-restore) includes the SQL source, signing state, browser data, and identities.

## Local relay fixture and two-browser exercise

Use a different project from production. The fixture retains its volume between stop/start so reconnect tests do not inadvertently become empty-relay recovery tests:

```sh
docker compose -p ai-hub-evolu-relay-fixture -f deploy/evolu-relay/compose.yaml up -d --wait
curl --fail http://127.0.0.1:4000/health
```

If the host reports `all predefined address pools have been fully subnetted`, use the fixture override after checking that its subnet is unused by Docker, the LAN, and any VPN. Override `RELAY_FIXTURE_SUBNET` if needed. Keep both files in subsequent fixture commands:

```sh
docker compose -p ai-hub-evolu-relay-fixture \
  -f deploy/evolu-relay/compose.yaml -f deploy/evolu-relay/compose.fixture.yaml up -d --wait
```

If Docker is unavailable, use Node >=24.20.0 and the official npm runtime:

```sh
RELAY_DEV_DIR=/tmp/ai-hub-evolu-relay-fixture bash deploy/evolu-relay/run-npm.sh
```

The script pins `@evolu/relay@4.3.7`, installs with lifecycle scripts disabled, and reuses the same directory on restart. The published Node dependency supplies its prebuilt SQLite addon. It writes the database under `$RELAY_DEV_DIR/data`. The reference npm runtime has no interface-binding option; restrict the host firewall or use an isolated machine. Do not assume npm binds to loopback. npm transitive versions are locked by the generated fixture `package-lock.json`; retain it when reproducing a fixture run. This fallback is for development, not a supervised production service.

Use ai-hub's existing production-build fixture with synthetic history and provider behavior. It creates isolated backend data and removes it when stopped. Build with a supported Node version, then run:

```sh
npm run build
AI_HUB_INSTALLATION=local AI_HUB_EVOLU_RELAY_URL='ws://127.0.0.1:4000/' \
  node test/e2e/fixtures/start.mjs
```

The fixture serves `http://127.0.0.1:5180`. In each of two independent browser profiles, open `http://127.0.0.1:5180/api/login?token=fixture`. This is the test fixture's synthetic credential. Never use a production token or profile. Both profiles must resolve the same account and workspace. Two tabs in one profile are not two independent device stores.

Perform these checks through the application UI:

1. In profile A open Nastavení > Synchronizace, confirm local persistence, set `ws://127.0.0.1:4000/` explicitly if needed, and refresh server history. Check that the signed revision and expected thread count appear.
2. Display A's private recovery JSON and transfer it directly to B's restore form. Confirm the same OwnerId on both and retain B's original identity in its selector. Keep the JSON out of transcripts, test traces, screenshots, and logs.
3. Change a thread title, pin/settle state, project metadata, and theme on A. Observe convergence on B. Check source SQL/server-only view separately; personal overlays must not rewrite signed source records.
4. Stop the relay with the command below while keeping ai-hub running. Edit the same theme or title differently in A and B. Also edit different fields on each device. Verify edits persist locally while the relay is unreachable.
5. Start the same relay project again. Both devices must reconnect and converge to the same value per conflicting column. Do not assume an offline wall-clock winner. Confirm that independent fields survive. Thread/project organization is one JSON column, so two organization edits can replace each other as a unit.
6. With the relay restored, disconnect B's entire network using browser offline emulation. Read the verified history, edit personal metadata, and enter a draft. No send, approval, interrupt, upload, or agent action may queue for reconnect. Reconnect B and verify metadata convergence; the draft stays local to B.
7. Restart the relay and application without deleting their stores, reopen both profiles, and verify identity, pin, revision high-water, and personal metadata persistence. Test partial sync by interrupting B's first restore; incomplete chunks must never replace a complete verified history view.
8. Use a third fresh profile to test identity restore from A's JSON and relay history. Separately test rejected restore into another account/workspace and the original identity's preservation. A first online login and matching pinned server identity remain required.

```sh
docker compose -p ai-hub-evolu-relay-fixture -f deploy/evolu-relay/compose.yaml stop evolu-relay
docker compose -p ai-hub-evolu-relay-fixture -f deploy/evolu-relay/compose.yaml start evolu-relay
```

For the npm fallback, interrupt the foreground relay and rerun the identical command with the same `RELAY_DEV_DIR`. To test storage refusal or fresh-profile offline loading, use the separate cases in the architecture guide. A connected socket or HTTP health probe is not a two-browser convergence test. Record browser/runtime versions and observed results; this procedure does not claim that those checks have passed.

## Validation recorded on 2026-12-07

Docker Compose configuration validation, `bash -n`, ShellCheck, and local Markdown link checks passed. The pinned image was pulled and started with the fixture subnet override because this host's automatic Docker address pools were exhausted. Compose `up -d --wait` reported healthy, `GET /health` returned HTTP 200 with `{"status":"ok"}`, and the container reported relay version `4.3.7` with `/app/data/evolu-relay.db` present. The published port was confirmed as `127.0.0.1:4000` only.

This deployment pass did not run attestation verification, the npm fallback, a volume backup/restore, production TLS proxy validation, or two-browser application tests. Those are separate verification steps; the running fixture is available for the application test lane.
