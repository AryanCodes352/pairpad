# Pairpad architecture

## Boundaries

```text
React + Monaco               React + Monaco
      |                            |
      +------ TLS edge or Vite ----+
                   |
       Express + WebSocket server
       |           |             |
   HTTP API    room events    file Y.Doc
       |           |             |
       +-----------+-------------+
                   |
                 Prisma
                   |
       PGlite or PostgreSQL
```

The frontend and backend import validation, language mappings and wire types from `@pairpad/shared`. Vite bundles the shared code for browsers. The compiled API relies on Node's native TypeScript stripping for that workspace. Keep it installed when running the built backend. Monaco, its worker, syntax definitions and fonts are bundled locally. The editor route loads separately from the landing page.

## Hosting boundary

Production uses one non-root Node process on Render. Express serves Vite's compiled index at the root and room paths. Only the hashed assets receive long-lived caching. The same server handles the JSON API and both WebSocket channels. Render terminates HTTPS and WSS. The backend trusts one proxy hop for rate limiting and checks the original Host and forwarded HTTPS scheme. `PUBLIC_ORIGIN` or the Render service URL pins the external origin. The local development proxy preserves Host and supports loopback HTTP and WS.

The production document policy restricts connections to the site and its WSS endpoint. Monaco needs inline styles and local workers. The code runner gets a separate policy that permits local modules and WebAssembly compilation and blocks connections. HSTS, framing denial, MIME protection and no-referrer headers apply to public app responses. The process liveness route `/healthz` returns no sensitive state and skips database access. The landing page checks database readiness on load and when the tab becomes visible.

## Accounts

- `POST /api/auth/guest` creates a named guest only when the browser has no current session. Guest sessions preserve the one-click flow. `POST /api/auth/register` upgrades that same user ID or creates a new registered account. A separate login never inherits the guest's privileges.
- Usernames are case insensitive. Node's asynchronous scrypt uses a fresh 16-byte salt, N=65536, r=8 and p=2. Verification compares fixed-length derived keys with timingSafeEqual. The unknown-user path also performs the derivation. Authentication attempts are throttled in memory.
- Login and registration issue fresh 32-byte random tokens. The database stores SHA-256 digests and absolute seven-day expirations. Cookies are host-only, HttpOnly and SameSite=Strict. Local HTTP is restricted to loopback. Production uses the Secure `__Host-pairpad_session` cookie with path `/`. Only local HTTP uses the unprefixed development cookie.
- `GET /api/auth/me` returns the public profile and up to 50 memberships. `POST /api/auth/logout` removes the session, clears the cookie and disconnects its sockets. Expired sockets lose write access immediately and are closed on the next maintenance tick.
- Mutating HTTP calls require a matching origin and the `X-Pairpad: 1` header. WebSocket connections require the same origin and a session cookie. No credentials appear in URLs or browser storage. The browser stores the theme and the selected file ID locally.

Design references include the OWASP guides on [password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [WebSocket security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).

## Room access and API

`GET /api/health` probes the database and returns 200 or 503. The following routes live under `/api/rooms`.

| Route                               | Authorization and behavior                                                                 |
| ----------------------------------- | ------------------------------------------------------------------------------------------ |
| POST /                              | A session creates a room, its sole owner and a seeded TypeScript file atomically           |
| GET /:id                            | Membership check. Unrelated sessions receive 404                                           |
| POST /:id/join                      | Rejoins as an existing member or redeems a scoped single-use token                         |
| GET, POST /:id/invites              | Owner lists pending invitations or creates a new one                                       |
| DELETE /:id/invites/:invite         | Owner revokes an unused link                                                               |
| DELETE /:id/members/:userId         | Owner removes a non-owner and disconnects that user's sockets                              |
| GET /:id/versions                   | Members page through snapshots, newest first                                               |
| GET /:id/versions/:version          | Members inspect a room-scoped snapshot                                                     |
| POST /:id/versions                  | Editors and owners create a named checkpoint                                               |
| POST /:id/versions/:version/restore | Owner replaces files and records a backup and restore event                                |
| GET /:id/workspace                  | Members read file metadata, the member list and the latest 100 messages                    |
| PATCH /:id/members/:userId          | Only the owner may switch a non-owner between editor and viewer                            |
| PUT /:id/files/starter/:language    | Owner or editor opens or creates a starter file without changing other files               |
| POST /:id/files                     | Owner or editor creates an empty file                                                      |
| PATCH /:id/files/:fileId            | Owner or editor updates the filename and language                                          |
| DELETE /:id/files/:fileId           | Owner or editor deletes a file and closes its live channels. At least one file must remain |
| POST /:id/messages                  | Owner or editor sends 1–1000 characters. The server derives author and timestamp           |

The server generates room codes using Node's cryptographic random source. Room codes identify rooms. Only existing members can use a bare code or URL. A new member must redeem an invitation. Names have a per-room case-insensitive uniqueness check and a database uniqueness constraint. File IDs are stable across renames. Every file route and socket verifies the room association.

One process serializes membership checks, session transitions, metadata writes and socket admission. This orders competing operations including simultaneous last-file deletions. File data frames use a live grant attached to the connection. Demotion invalidates affected grants and closes open file sockets before notifying members. Logout removes both types of grants. The client rebuilds its binding after a role change. Owner assignment for old rooms requires direct database operator access, with a partial unique index protecting the single-owner invariant.

## Private invitation lifecycle

An owner chooses editor or viewer access, a lifetime of 1, 24 or 168 hours, and optionally a registered username. Node generates 32 random bytes encoded with base64url. Only a SHA-256 digest and metadata are stored. The creation response returns the raw token once. The browser places it in the invitation fragment, strips the fragment on arrival and sends the token in the same-origin join request body. No token goes into the API URL, WebSocket path or local storage. Protect the clipboard and the copied invitation itself.

A redemption transaction checks room scope, account binding and expiry, deletes the matching invitation and creates the membership. Only one competing transaction can consume a token. Rejoining an existing membership cannot upgrade its role. Revoking a pending invitation does not affect an existing member. Removing a member invalidates room and file sockets. Other outstanding bearer links should be revoked separately.

## Realtime protocol

- `/sync/:roomId` is a server-to-browser event channel. It reports connected browser counts and signals metadata changes. Messages and file changes are committed first. A notification triggers an authorized refresh. Receivers discard superseded responses. No client-authored message or role data enters this channel.
- `/sync/:roomId/:fileId` carries binary Yjs sync and awareness frames. A separate Y.Doc per file prevents updates from modifying other files, permissions or chat. The server checks the room and file before any live cache lookup.
- A viewer can request a state difference using sync step 1. The server rejects both sync step 2 and incremental updates from viewers. It does not ask viewers to supply a state difference or relay their presence. Read-only Monaco settings complement the server checks.
- Editors use `y-monaco` to bind the active model to `Y.Text('code')`. Undo tracks local binding transactions. Awareness carries ephemeral selections and cursors. Guest cursor labels derive from numeric Yjs client IDs and are not proof of identity. Access decisions use the session and membership only.
- Room events reconnect with capped backoff. An authenticated presence message triggers a fresh workspace snapshot, including chat written during an outage. Application pulses detect a silent connection and periodically reconcile a missed notification. Refreshes triggered during a fetch are coalesced and checked again afterward. The Yjs provider keeps the document in memory and exchanges missing edits independently. After session rotation the editor resumes only once the room confirms the same user. An expired session, account change or revoked membership clears the workspace. BroadcastChannel delivery is disabled so all peers use the server.

## Browser execution boundary

The browser loads a separate module worker on explicit Run or console submission. The worker strips TypeScript syntax with Sucrase and evaluates a single global script inside [QuickJS WebAssembly](https://github.com/justjake/quickjs-emscripten). The guest receives only console callbacks that return no host objects. There is no module loader, browser global, Node capability or host network API in the guest. The worker response adds a Content Security Policy with `connect-src 'none'` and no child workers. Its script sources allow bundled local modules and WebAssembly. The API has no execution endpoint.

Each file run starts a fresh VM. Console expressions reuse the active local VM. Only the local browser sees output and command history. Rendering uses React text nodes. The worker caps input, console lines, characters, stack and VM heap. A QuickJS interrupt handler enforces the evaluation deadline. The window also [terminates the worker](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate) on timeout or manual stop. Once the limit trips, later commands get a fresh worker. The heap limit covers QuickJS guest allocations rather than the entire browser process, compiler or WebAssembly runtime. This isolation has automated regression coverage and has not received an independent security audit.

C++ runs Clang/LLD through YoWASP and executes the resulting WASI binary with an in-browser WASI shim. Python runs CPython against a virtual filesystem containing its standard library and the submitted script. C++ receives no preopened directories. Java uses javac and TeaVM to generate WebAssembly GC, checks the emitted imports before instantiation, and disables TeaVM filesystem and JavaScript interop. Each toolchain run uses a disposable worker. It has separate deadlines for loading, compilation and execution. The worker can download only same-origin assets under its CSP, and the guest gets no browser fetch or network capability. QuickJS retains its distinct network-denying worker policy.

Sources and licenses are listed in [the runtime manifest](../apps/frontend/scripts/runtimes.mjs) and [deployment notes](DEPLOYMENT.md#browser-runtime-assets). The browser runner bounds stdio and source sizes. C++ has a 64 MiB Wasm linear memory ceiling. The worker watchdog covers all guest languages, but does not impose a hard process-wide memory quota on browser engines or Java's managed Wasm GC heap.

## Room calls

Each authorized room tab connects to `/call/:roomId` for signaling. No peer connection is created between two passive tabs. When a member shares a device, the server pairs that publisher with each other authorized member's browser. Signaling routes SDP and trickled ICE only between the publisher and viewer of that pair. Pair IDs and negotiation revisions reject stale signals. Candidates queue until the matching remote description is available. Leaving or losing access closes affected pairs. A rejoining viewer gets new pairs for active publishers. The publisher owns offers and bounded ICE restarts.

A call-specific application heartbeat uses a 15-second interval and a 75-second grace period. After a signaling outage the browser retries with backoff and keeps its local devices active during recovery. The server lets the same authenticated account and in-memory call instance replace its half-open socket. A terminal access or connection failure releases local capture. Video and audio attach to separate elements so a new track or blocked sound does not interrupt the remote picture. Camera and microphone permissions are available only to the same-origin room document.

Set `PAIRPAD_DIAGNOSTICS=1` on the server and `localStorage.setItem('pairpad-diagnostics', '1')` in the browser console to record lifecycle events. Logs include event names, pair IDs, revisions, state changes and close codes. They omit room and user identifiers, chat, SDP, candidate addresses, tokens and media.

The browsers use [free Cloudflare STUN](https://developers.cloudflare.com/realtime/turn/faq/) for address discovery and send audio and video directly over encrypted WebRTC. IP addresses may be visible to the other participant. There is no media relay or managed calling service.

Each pair uses send-only audio and video transceivers at the publisher and receive-only transceivers at the viewer. A member who also shares media opens independent outgoing connections. Passive viewing never requests capture permission. Tracks can be replaced on an active broadcast without touching incoming connections. Pair-scoped media flags show which devices the publisher is sharing. Each publisher sends a separate stream to each viewer, so publisher upload and encoding load grow with room size. Media still travels directly between browsers, with no relay or server-side media processing.

## Version history

Each version contains the full list of filenames, languages and source strings. The server captures active Y.Text values ahead of pending database writes and reads other documents from stored binary snapshots. Initial, named, pre-deletion, pre-restore, restored and periodic versions are durable. A changed workspace schedules a checkpoint 15 seconds after its first pending edit. Shutdown drains scheduled checkpoints. Clients page through 30 entries at a time. Current members can read history created before they joined.

Restore is serialized with admission and permissions. The server stops the old file streams, saves the current state and replaces files in a transaction. Restored text is seeded into fresh Yjs documents with new IDs so stale clients cannot reintroduce the previous CRDT history. Room channels refresh file metadata for every participant. Chat, invites and permissions remain independent. Closing a tab before synchronization or restoring while a peer is offline can lose unsent changes.

## Persistence and operations

Prisma models users, sessions, memberships, rooms, files and messages. Each dirty file writes its binary CRDT snapshot on a 500 ms maintenance tick. Only one write per file is active. Changes during a write stay dirty for the next tick. Failed saves are retried. Idle clean documents are evicted. Graceful shutdown flushes pending changes. **Live** reports synchronization and does not confirm a durable database commit.

Embedded PGlite applies checked-in SQL in transactions tracked by `local_migrations`. External PostgreSQL uses Prisma Migrate. The Phase 2 migration copies Phase 1 snapshots into file rows before dropping the old column. The [usage guide](USAGE.md) describes ownership recovery.

At production startup the service validates both endpoints, applies migrations via the direct URL and checks the database through a small pool before accepting connections. PostgreSQL TLS is required. The ephemeral filesystem holds no workspace data. The [deployment guide](DEPLOYMENT.md) covers account setup, checks and recovery.

The current design assumes one API process, a trusted reverse proxy in production and small workspaces. The global metadata queue, full metadata refreshes, in-memory throttling and per-file snapshots would need review before scaling. The server caps concurrent sockets at 128. Incoming file messages are limited to 1 MiB each, 300 messages and 4 MiB per second per connection. Total document growth, room retention and membership size still need quotas. Full snapshots increase storage requirements. Password recovery and server-side code execution are unavailable. Schedule releases when rooms are idle because overlapping processes do not share live state.
