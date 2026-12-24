# Free deployment guide

The repository is prepared for a portfolio demo. Applying a Render Blueprint creates a public service. **Stop before applying it until publishing is approved.** No Render Postgres database, paid disk, worker, custom domain, subscription or external runner is required.

## Before publishing

1. Review the files to be committed. Exclude credentials, test traces, private room content, local storage and database backups. When publication is approved, push the reviewed source to a Git provider supported by Render. A private GitHub repository works.
2. Create a [Neon Free](https://neon.com/pricing) project for Pairpad. Choose a region close to the Render service. Use an empty dedicated database and a role with schema migration privileges. The local PGlite database stays local.
3. In Neon's **Connect** dialog, select that database, branch and role. Copy the pooled URL for `DATABASE_URL` and the unpooled URL for `DIRECT_URL`. Store both in a password manager until entering them in Render. Never post them in chat, issues, screenshots or CI logs.
4. Use a [Render Free web service](https://render.com/docs/free) in a workspace without a payment method. Grant access only to the chosen repository. Check the estimated price is **$0**. Stop if either provider requires billing, an upgrade or a paid add-on. Do not enable preview environments, paid autoscaling, or keep-alive monitors.

## Configuration

The [Blueprint](../render.yaml) defines one Docker web service. The [Dockerfile](../Dockerfile) uses Node 24, builds without credentials and runs as the unprivileged `node` user. Only the frontend build is served. The [.dockerignore](../.dockerignore) allowlist excludes local databases, test reports and secrets. Never declare database credentials as Docker build arguments.

| Variable              | Where it comes from                                     | Purpose                                                                                          |
| --------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `NODE_ENV`            | Image and Blueprint                                     | `production` requires a public HTTPS origin and both TLS database URLs                           |
| `PORT`                | Render                                                  | One listener on `0.0.0.0` for HTTP and WebSocket upgrades behind Render's TLS proxy              |
| `RENDER_EXTERNAL_URL` | [Render](https://render.com/docs/environment-variables) | Canonical public HTTPS URL with the assigned hostname                                            |
| `PUBLIC_ORIGIN`       | Optional override                                       | Exact canonical HTTPS origin without path, query or credentials. Use only for a different host   |
| `DATABASE_URL`        | Private runtime value                                   | Pooled Neon endpoint with `-pooler` in the first hostname label. Four client connections maximum |
| `DIRECT_URL`          | Private migration value                                 | Direct endpoint for the same branch and database, without `-pooler`                              |

Both URLs must include `sslmode=require` or `sslmode=verify-full`. Keep the percent-encoded credentials from Neon. Optional `channel_binding` and `connect_timeout` parameters are accepted. The server enforces certificate checks with `verify-full` for node-postgres and `require` plus `sslaccept=strict` for the Prisma migration engine. See [Neon's TLS guidance](https://neon.com/docs/connect/connect-securely). Never disable verification. Never give a client-side `VITE_` variable access to a secret.

For development, [the example environment file](../.env.example) documents `PORT`, `WEB_PORT` and `PGLITE_DIR`. Defaults are 3001, 5173 and `.data/pairpad`. For separate local PostgreSQL, set `DATABASE_URL` in the root `.env` and run `npm run db:migrate` before `npm run dev`. Use `DIRECT_URL` if the local migration endpoint differs. Production never falls back to PGlite.

## Local production check

Use a non-root account, Node 24, OpenSSL 3 and PostgreSQL 17 tools with TLS support. Put `initdb`, `postgres` and `pg_ctl` on PATH or set `PG_BIN` to their absolute directory. Install Playwright Chromium if you do not have Chrome at the default Windows location.

```sh
npm ci
npm run build
npm run test:production
```

Set `PAIRPAD_CALL_SOAK=1` for the ten-minute call check. It runs two independent Chromium sessions through the production TLS proxy and checks signaling heartbeats, both peers' inbound audio and decoded video, and the other camera's frame pattern. It uses synthetic test devices and the same temporary PostgreSQL database as the production test.

For a device check, use a disposable HTTPS test copy and two distinct test accounts. Connect a computer on Wi-Fi and a phone on mobile data. Enable the computer's camera and verify that the phone displays it without interacting with the media controls or requesting device permission. Repeat with the phone publishing. Leave and reopen the room on the phone while the computer is sharing and verify that the feed returns. Briefly disable mobile data and send a chat message from the computer. Restore data and check that the phone receives both the feed and the missed message. Record device and browser versions, network types and any status message. Keep credentials, invitations and camera images out of the record.

## Browser runtime assets

The frontend build fetches public, checksum-pinned runtime assets without an account. Assets are served from the same origin at `/runtimes/`. They are used only when a run requests that language. The build inputs and hashes are in [runtimes.mjs](../apps/frontend/scripts/runtimes.mjs).

- Clang/LLD and the WASI sysroot come from [YoWASP](https://github.com/YoWASP/clang), distributed with LLVM's [Apache 2.0 license with LLVM exceptions](https://llvm.org/LICENSE.txt). The installed browser WASI shim is separately licensed under [Apache 2.0 or MIT](https://github.com/bjorn3/browser_wasi_shim).
- [CPython 3.13.11](https://github.com/python/cpython/tree/v3.13.11) uses the [PSF license](https://github.com/python/cpython/blob/v3.13.11/LICENSE). The pinned archive comes from the [CPython WASI build project](https://github.com/brettcannon/cpython-wasi-build/releases/tag/v3.13.11).
- Java uses [teavm-javac](https://github.com/konsoletyper/teavm-javac) and its Apache-licensed [browser distribution](https://github.com/petrpravda/teavm-compilation-example/tree/c1a40116a32f6da23f6d0470da0026996fea41dc/public/vendor/teavm-javac). Its bundled javac derives from OpenJDK under the [GPLv2 with Classpath Exception](https://openjdk.org/legal/gplv2+ce.html).

The first uncached C++ run downloads about 104 MB of compiler and sysroot assets. Python downloads about 14 MB. Browser caches can reuse those assets, but Render counts delivery toward the workspace bandwidth allowance.

## Production smoke test

The test creates an isolated cluster and one-day TLS certificate under the system temp directory. It supplies its own random password, loopback ports and connection URLs. It boots the compiled service with production settings behind a local TLS proxy. Only the disposable browser profiles accept the self-signed HTTPS certificate. It verifies migrations on fresh and repeated startup, rejected origins, secure cookies, WSS collaboration, the TypeScript runner, chat and recovery after both tabs leave and the server restarts. Set `PAIRPAD_SCREENSHOTS=1` to refresh the README images with synthetic accounts.

With a Docker engine, build from the repository root and check the runtime user and production startup guard.

```sh
docker build -t pairpad:local .
docker run --rm --entrypoint id pairpad:local
docker run --rm pairpad:local
```

The last command must exit without listening because it has no origin or database secrets. For a full local container rehearsal use a throwaway TLS database reachable from Docker and an HTTPS reverse proxy. Supply runtime variables from a private, ignored env file and bind the published container port only to loopback. For example, `docker run --rm --env-file .env.container -p 127.0.0.1:10000:10000 pairpad:local`. Set `PUBLIC_ORIGIN` to the HTTPS proxy origin. Preserve Host, replace forwarded protocol with `https`, append the real client IP to the forwarding chain and proxy WebSocket upgrades. Never expose the plain HTTP listener directly to the internet.

## Publish only after approval

1. In Render select **New → Blueprint**, choose the reviewed branch and use the repository root [render.yaml](../render.yaml). Select a unique service name if needed. Confirm one **Free** web service, no other resources and automatic deploys off.
2. Enter both URLs in the [private prompts](https://render.com/docs/blueprint-spec#prompting-for-secret-values) marked `sync: false`. Review the deployment diff and costs before applying. Applying starts the **first** deploy even with automatic deploys off. Review subsequent Blueprint changes separately.
3. Render terminates TLS and redirects HTTP to HTTPS. The frontend derives [WSS](https://render.com/docs/websocket) from the same host. Use the exact assigned HTTPS URL for all links. Pairpad trusts one ingress hop and rejects application traffic with the wrong host or scheme. Only the infrastructure liveness route is exempt.
4. Check startup reports migration success and a listening server. Open `/healthz` for process liveness and `/api/health` for a database-backed 200. Routine liveness checks avoid database queries.
5. In two separate browser profiles, create an owner and invite an editor. Confirm both socket channels use WSS, edits travel both ways, chat works and a viewer cannot edit. Run TypeScript locally. Save a version, close both tabs, restart the service and reopen the plain room URL in each original profile. Check files, history, chat and roles. Verify sign-out invalidates the session.

## Migrations and recovery

Render's [pre-deploy command](https://render.com/docs/deploys#pre-deploy-command) requires paid compute. Pairpad runs the locked Prisma CLI's `migrate deploy` before binding its port on each production start. It applies the three checked-in migrations to a fresh database and skips completed migrations on restart. The runtime then connects via the pool and checks the schema. A failed migration or database connection prevents startup. Only sanitized status and error codes go to service logs.

- Back up before schema changes and test recovery on an isolated database. Use `pg_dump` and `pg_restore` with protected credentials and encrypted backup storage outside the repository. Never place a connection URL directly on a shared command line.
- Schedule updates when rooms are idle. Deploy backward-compatible migrations and keep one instance. Old and new processes can overlap during a rollout and do not share in-memory documents.
- On failure check the URL pair, TLS, database permissions, provider status and Prisma migration records. Never reset a live database or edit an applied migration. Resolve failed migrations only after inspecting database state and testing a repair on a copy. Redeploy a known good compatible commit or ship a forward fix. Reverting the app does not undo SQL.
- If a credential leaks, rotate it in Neon immediately, replace both Render values in the service settings and redeploy. Review access and remove exposed artifacts. Render does not refresh existing `sync: false` values when a Blueprint changes.

## Free-tier limitations

[Render Free](https://render.com/docs/free) can sleep after 15 minutes without inbound traffic. Waking can delay the first request. Its filesystem is ephemeral and the workspace shares an allowance of 750 free instance hours each month. Bandwidth and build usage also have limits. Render recommends free instances for evaluation and hobby use. [Neon Free](https://neon.com/pricing) limits compute, storage and egress. Check both dashboards before publishing and monitor usage, especially full version snapshots. Stop demos before reaching quotas. Continuous uptime and unlimited storage are outside this setup.
