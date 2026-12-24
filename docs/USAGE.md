# Using Pairpad

Start from the [local setup guide](../README.md#run-locally).

1. Select **Create Room**. The creator owns the new room. You can start as a guest or register from **Sign in → Create account**.
2. **Keep your rooms** by opening the account icon and creating an account from your guest session. Use a public username and a unique password of 15–256 characters. Guest access expires after seven days. Clearing cookies or signing into a different account can permanently lose guest ownership. Register first.
3. Open **Invite** as the owner. Choose viewer or editor, set a lifetime (1 hour, 24 hours or 7 days) and optionally specify a registered username. Select **Create invitation** and copy the link. The token is displayed only once. A username-bound recipient must sign in before opening the link. Otherwise, the first nonmember who uses it can claim the invitation, including a guest.
4. In another browser profile on the same computer, open the invitation or paste it into **Join Room**. Existing members can return using the plain URL or code. The owner can revoke unused links in **Invite** and change roles or remove a member in **People**.
5. Open **Files** to create, rename, switch or delete files. Select a language from the toolbar. The toolbar opens a matching file or creates a language-specific starter. Existing files keep their names, text and language. In the file dialog, a recognized extension suggests a mode. Use Ctrl/Cmd+Z to undo local edits.
6. Open **Chat** to send a message. The workspace shows the latest 100 messages. Use the account menu to revisit recent rooms.

| Permission                                              | Owner | Editor | Viewer |
| ------------------------------------------------------- | ----- | ------ | ------ |
| Read files and chat                                     | Yes   | Yes    | Yes    |
| Edit code, manage files, select language, send messages | Yes   | Yes    | No     |
| Read versions and run code locally                      | Yes   | Yes    | Yes    |
| Save a named version                                    | Yes   | Yes    | No     |
| Restore, invite, revoke, remove or change roles         | Yes   | No     | No     |

Removing a member immediately closes their room and editor connections. Revoke any other unused invitations that they might know. Retained members can see all versions and recent chat, including history from before they joined.

## Room calls

Open **Audio / video call** and choose **Join audio** or **Join audio and video**. Both people must join and grant any required browser permissions. A call supports two members, including viewers. Use **Mute microphone**, **Pause camera**, or **Leave call** during the call. Pausing the camera stops sending video frames from it while keeping the device available to resume. Leaving stops capture and closes the connection. Select **Play peer media** if the browser blocks autoplay.

Calls need HTTPS or localhost. Audio and video travel directly between participants over encrypted WebRTC. Peers may learn one another's IP addresses. Pairpad relays setup messages without recording media or saving call setup data. Some networks require a TURN relay, which this free deployment does not provide.

## Version history

Select the clock icon beside **Files**. Save a named checkpoint or pick a version to preview each file. Pairpad records the initial workspace, automatic snapshots during editing, and backups before deleting files or restoring a version. **Restore version** requires owner confirmation and replaces all workspace files, names and languages. Other participants receive the restored state automatically. Their roles and chat remain unchanged. Confirm everyone is connected first. Changes that never reached the server cannot be included in the backup.

## Run code in your browser

- **Run** executes the active file on your device. Open **Console** and enter optional **Stdin** before starting. Python reads it using `input()`, C++ using `std::cin`, Java using `System.in`, and JavaScript or TypeScript using `readline()`, which returns `null` at EOF.
- Select **Stop** to cancel loading, compilation or execution. The console reports compiler diagnostics, runtime errors and bounded stdout and stderr. Input and output stay in the local browser. Ordinary document edits still sync to other room members.
- JavaScript and TypeScript also support a local expression console. Use the arrow keys for command history and **Reset console** to discard the session. TypeScript runs after syntax stripping and skips type checking.
- C++ uses Clang targeting WASI with C++17 support. Python uses CPython 3.13 with its bundled standard library. Java compiles with javac and targets TeaVM WebAssembly GC, so it requires a browser with Wasm GC support. Use a Java filename matching the public class and define one `main` entry point.
- The runner handles one file at a time. System I/O, package installs, native libraries and network access are unavailable. The first C++ run can take longer because the toolchain is a large download.

## Upgrading earlier databases

Back up the database with the API stopped. Embedded mode applies migrations during startup. Existing Phase 2 memberships remain valid. Previously shared room codes can no longer grant new memberships. The first workspace load creates a baseline version for an older room.

Phase 1 rooms have no ownership record. Register an account, verify its username and stop the API before running the following local command with the same database configuration.

```sh
npm run legacy:owner -- ROOM_CODE USERNAME
npm run dev
```

This command requires database access and rejects guests and rooms with an existing owner. It is unavailable over HTTP.
