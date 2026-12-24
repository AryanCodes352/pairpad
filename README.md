# Pairpad

A private pair-programming workspace with live multi-file editing, room chat, recoverable versions and a browser console for JavaScript, TypeScript, C++, Java and Python. Two developers can start a session without creating accounts or installing an editor.

**React · TypeScript · Monaco · Yjs · WebSockets · Express · Prisma · PostgreSQL · WebAssembly**

[Live demo](https://pairpad-cpiz.onrender.com/) · [Run locally](#run-locally) · [Architecture](docs/ARCHITECTURE.md) · [Permissions and usage](docs/USAGE.md) · [Free deployment guide](docs/DEPLOYMENT.md)

![Two browsers collaborating on a TypeScript solution in Pairpad, with live chat and console output](docs/screenshots/workspace.png)

## Engineering highlights

- **Concurrent edits** — Each file has its own Yjs document. Reconnecting browsers exchange missing changes while keeping unsent edits in the open tab.
- **Server-enforced permissions** — Owners grant editor or viewer access through expiring single-use invitations. The API and WebSocket server check membership. Revoking access closes live connections.
- **Recovery** — Automatic and named versions capture all files. Restoring saves a backup and rotates file IDs so stale clients cannot replay edits into restored documents.
- **Browser execution** — QuickJS runs JavaScript and TypeScript. WebAssembly toolchains run C++, Python and Java in disposable workers. The console supports standard input, diagnostics, output limits and cancellation.
- **Room media** — An authorized room member sees shared video automatically. Camera and microphone capture require separate actions. Pairpad relays signaling over authenticated WebSockets and media travels directly between browsers.
- **Production configuration** — One Docker service serves the UI, API and sockets. Neon stores durable state. The local version works offline after installation with embedded PostgreSQL.

## Architecture

```mermaid
flowchart LR
  A[React + Monaco] -->|HTTPS and WSS| B[Render TLS proxy]
  C[Second browser] -->|HTTPS and WSS| B
  A -->|Local execution| Q[QuickJS in a worker]
  B --> D[Express + Yjs]
  D -->|Prisma over TLS| E[(Neon PostgreSQL)]
```

The server owns permissions, file metadata, chat and snapshots. Browsers merge text updates through Yjs. One Node process coordinates live documents, so the deployment uses a single instance. [Read the design and trade-offs](docs/ARCHITECTURE.md).

## Run locally

Use Node.js 24 and npm 11 at the repository root. No cloud account or environment file is needed. The first development start or build downloads checksum-verified compiler assets.

```sh
npm ci
npm run dev
```

Open [Pairpad](http://127.0.0.1:5173/) and check [database readiness](http://127.0.0.1:3001/api/health). Default data lives in `.data/pairpad`. Stop both servers with Ctrl+C.

1. Select **Create Room** and choose **Invite → Editor → Create invitation**.
2. Open the invitation in a separate browser profile. Type in both windows, send a message and run the TypeScript starter.
3. Save a version, edit the file and restore as owner. Reload to check persistence.

Register from the account menu to retain a guest room before the seven-day session expires. A bare room code only works for an existing member. [See roles, invitation safety and legacy recovery](docs/USAGE.md).

![Pairpad landing page with Create Room and Join Room actions](docs/screenshots/landing.png)

## Verification

The room media release passed **60 automated tests** across 39 unit and integration tests, 20 Playwright tests and one production integration test. The passive viewing checks cover three separate accounts, multiple viewers, both directions, and rejoining without requesting camera or microphone access. Physical-device testing also passed.

| Command                                   | What it checks                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm run format:check` and `npm run lint` | Formatting and ESLint                                                                                        |
| `npm run build`                           | Strict type checking across workspaces and both production builds                                            |
| `npm test`                                | API, authentication, permissions, WebSockets, storage and production configuration                           |
| `npm run test:e2e`                        | Playwright collaboration, restoration, WebRTC calls and execution in all five languages                      |
| `npm run test:production`                 | Built server behind local TLS, real PostgreSQL migrations, WSS, secure cookies and persistence after restart |

Playwright uses system Chrome on Windows when available. Otherwise run `npx playwright install chromium` once or set `PLAYWRIGHT_CHANNEL`. Run browser suites separately. The production test additionally requires [PostgreSQL tools and OpenSSL](docs/DEPLOYMENT.md#local-production-check).

## Deployment status and scope

The demo uses **Render Free** with **Neon Free PostgreSQL**. The first visit after idle time can take about a minute. The remote Docker workflow and local production suite cover the deployment path. The C++ toolchain loads on its first use and can consume about 104 MB on an uncached browser.

This is a single-instance portfolio demo with free-tier usage limits. Version retention and total room storage are unbounded. Use sample data, keep secrets out of rooms and maintain independent backups. Password reset and guest recovery are unavailable.

See [deployment and rollback](docs/DEPLOYMENT.md), [configuration placeholders](.env.example) and [development conventions](AGENTS.md). The monorepo contains the [React client](apps/frontend), [Node service and migrations](apps/backend) and [shared validation and types](packages/shared).
