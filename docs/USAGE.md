# Using Pairpad

Start from the [local setup guide](../README.md#run-locally).

1. Select **Create Room**. The creator owns the new room. You can start as a guest or register from **Sign in → Create account**.
2. **Keep your rooms** by opening the account icon and creating an account from your guest session. Use a public username and a unique password of 15–256 characters. Guest access expires after seven days. Clearing cookies or signing into a different account can permanently lose guest ownership. Register first.
3. Open **Invite** as the owner. Choose viewer or editor, set a lifetime (1 hour, 24 hours or 7 days) and optionally specify a registered username. Select **Create invitation** and copy the link. The token is displayed only once. A username-bound recipient must sign in before opening the link. Otherwise, the first nonmember who uses it can claim the invitation, including a guest.
4. In another browser profile on the same computer, open the invitation or paste it into **Join Room**. Existing members can return using the plain URL or code. The owner can revoke unused links in **Invite** and change roles or remove a member in **People**.
5. Open **Files** to create, rename, switch or delete files. Select a language from the toolbar. A recognized filename extension suggests a mode. Each file keeps its own text and shared language. Use Ctrl/Cmd+Z to undo local edits.
6. Open **Chat** to send a message. The workspace shows the latest 100 messages. Use the account menu to revisit recent rooms.

| Permission                                              | Owner | Editor | Viewer |
| ------------------------------------------------------- | ----- | ------ | ------ |
| Read files and chat                                     | Yes   | Yes    | Yes    |
| Edit code, manage files, select language, send messages | Yes   | Yes    | No     |
| Read versions and run JS/TS locally                     | Yes   | Yes    | Yes    |
| Save a named version                                    | Yes   | Yes    | No     |
| Restore, invite, revoke, remove or change roles         | Yes   | No     | No     |

Removing a member immediately closes their room and editor connections. Revoke any other unused invitations that they might know. Retained members can see all versions and recent chat, including history from before they joined.

## Version history

Select the clock icon beside **Files**. Save a named checkpoint or pick a version to preview each file. Pairpad records the initial workspace, automatic snapshots during editing, and backups before deleting files or restoring a version. **Restore version** requires owner confirmation and replaces all workspace files, names and languages. Other participants receive the restored state automatically. Their roles and chat remain unchanged. Confirm everyone is connected first. Changes that never reached the server cannot be included in the backup.

## Run code in your browser

- **Run** executes the open JavaScript or TypeScript file in a fresh QuickJS WebAssembly VM. The first run loads the bundled runtime. Code and results are never sent to a server for execution. Ordinary collaborative edits still synchronize with the room.
- Open **Console**, enter an expression, then press Enter. Definitions persist in that local console. Use the arrow keys for previous commands, the trash icon to clear output, **Reset console** to discard the VM or **Stop** to interrupt a run. Switching files or language clears the session.
- Each evaluation has a 1.5 second VM deadline, an independent 2 second worker watchdog once initialized, a 16 MiB VM heap budget and 512 KiB stack budget. Maximum input is 131,072 UTF-16 code units. Output is capped at 100 lines or 8,192 code units plus control messages.
- The VM has no network, DOM, filesystem, Node APIs or module loader. Scripts run one file at a time. TypeScript syntax is stripped without type-checking. There are no host timers or package imports. C++, Java and Python support collaborative editing and explicitly show **execution unavailable**.

## Upgrading earlier databases

Back up the database with the API stopped. Embedded mode applies migrations during startup. Existing Phase 2 memberships remain valid. Previously shared room codes can no longer grant new memberships. The first workspace load creates a baseline version for an older room.

Phase 1 rooms have no ownership record. Register an account, verify its username and stop the API before running the following local command with the same database configuration.

```sh
npm run legacy:owner -- ROOM_CODE USERNAME
npm run dev
```

This command requires database access and rejects guests and rooms with an existing owner. It is unavailable over HTTP.
