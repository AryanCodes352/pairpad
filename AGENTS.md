# Working on Pairpad

## Scope

- Work from the repository root using npm workspaces. Keep one root lockfile. Install package-specific dependencies with `npm install <package> -w @pairpad/frontend` or the equivalent backend command.
- Preserve the zero-cost local path. Do not introduce required paid APIs, cloud accounts or subscriptions.
- Maintain the single-instance Render Free and Neon Free target. Never publish, apply the Blueprint, change cloud accounts or enable billing without explicit approval. Keep code execution browser-only.
- Run untrusted code in a dedicated browser worker through QuickJS, WASI or TeaVM. Never evaluate submitted code in a host JavaScript realm. Keep runtime downloads pinned, preserve worker CSP, restrict guest imports and host capabilities, and enforce deadlines, output limits and worker termination. Test development, preview and production serving.
- Keep invitation tokens out of logs and persistence. Redeem atomically, enforce room, recipient, role and expiry, and require owner checks on invitation creation, revocation, member removal and restoration.
- Preserve a checkpoint before restoring. Rotate file IDs to reject stale Yjs writes. Verify multi-browser recovery, history after restart and room isolation.
- Never commit credentials, room contents, local database files, generated Prisma clients, builds or browser traces. Document configuration in `.env.example` using placeholders.

## Code conventions

- Use strict TypeScript, ESM, named domain types and focused modules. Use `.js` extensions on relative imports in the Node backend. Keep the shared package browser-safe and compatible with Node type stripping.
- Keep routes and sync responsibilities separate. Validate invitations in the shared package and enforce them again on the server. Never fetch an arbitrary pasted invitation URL.
- Use Tailwind and the local shadcn/ui primitives. Preserve keyboard navigation, visible focus, readable contrast and mobile layouts. Each visible action must work. Clearly distinguish illustrations from interactive controls.
- Load Monaco only on the room route. Dispose models, bindings, providers, observers and timers on unmount. Guard against duplicate initialization in React Strict Mode.
- Seed documents exactly once on the server. Persist binary Yjs state and keep awareness temporary. Avoid parallel writes for one room. Test independent browser contexts with BroadcastChannel disabled.
- Keep membership, file metadata and chat outside user-controlled Yjs documents. Check the room and file on the server even on cache hits. Reject viewer writes for both Yjs sync step 2 and updates. Invalidate active grants on role changes and logout.
- Preserve legacy snapshots and reject automatic owner claims. Keep the operator recovery command offline. Require a fresh permission check after reconnecting.
- Keep credentials out of logs and browser storage. Use random test credentials and throwaway databases. Keep cookies HttpOnly and SameSite=Strict. Production requires Secure host-only cookies, one trusted TLS proxy, exact origins for HTTP and WSS and verified PostgreSQL TLS. Preserve the original Host header in the Vite proxy.

## Database and verification

- Update the Prisma schema and add a new ordered SQL migration for each database change. Preserve existing migrations. Run `npm run db:generate` and exercise both storage paths when available.
- Use isolated test data and never point the browser suite at a developer's database. Keep destructive database operations out of normal startup.
- Run `npm run format:check`, `npm run lint`, `npm run build`, `npm test` and `npm run test:e2e` before handing off a change. The build includes strict type checks.
- For production changes run `npm run test:production` after building with PostgreSQL tools and OpenSSL available. See [deployment operations](docs/DEPLOYMENT.md). Keep both database URLs out of builds. Use the direct URL for deployment migrations and the pooled URL for runtime queries. Preserve the secret-free Prisma generation path.
- Add regression tests for behavior changes. Check responsive layouts and real create/join flows after UI changes. Document failed or skipped checks accurately.
- Keep README and architecture notes current when commands, data flow, configuration or limitations change.
