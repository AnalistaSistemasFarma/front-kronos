# UI preview

One command shows a front-kronos worktree running, with hot reload, on an HTTPS link that opens on a phone. A saved change is visible in about 3 seconds.

```bash
~/.synerlink-preview/bin/synerlink-preview start /process/chat --dir <worktree>
~/.synerlink-preview/bin/synerlink-preview shot  /process/chat --dir <worktree> --dark
~/.synerlink-preview/bin/synerlink-preview status --dir <worktree>
~/.synerlink-preview/bin/synerlink-preview stop   --dir <worktree>
```

From a project thread use `node /Users/horus/.synerlink-preview/tool/cli.mjs` with the same arguments: the command only writes a request inside the worktree (`.next-preview/`), so it works without network.

- The link expires (2 hours by default, `--minutes` up to 480) and carries a key. The person still signs in with the testing password.
- One preview at a time. `--take` replaces the one of another worktree: ask first.
- `shot` uses a QA account and saves a PNG in `.next-preview/`.
- It refuses to start with less than 4 GB of available memory.

## What it can reach

| Item | How it is stopped |
|---|---|
| Production database | The app never has a database password. `sql-gateway.mjs` opens each session in the testing database and runs `EXECUTE AS USER = 'preview_app' WITH NO REVERT`; SQL Server then refuses any other database, schema changes and changes to `sap_endpoints`. |
| SAP, Microsoft 365, mail, push, production app | `app.sb` (macOS sandbox) blocks all network except the gateway. Their keys are not given to the app either. |
| Files and keys of this Mac | The sandbox only lets the app read and write its own copy (`~/.synerlink-preview/run`). |
| Schedulers and monitors | Off in development, and disabled by variable. |

So photos, attachments, SAP screens and push do not work in a preview. What a person writes in it goes to the **testing** database.

The testing password is read by ssh into the memory of the service each time a preview starts. It is never written on this Mac.

## Parts

- `broker.mjs`: launchd service `com.horus.synerlink-preview`. Copies the worktree, installs packages when the lockfile changes, starts the parts and stops them when they expire.
- `cli.mjs`: the command. `front-proxy.mjs`: checks the key of the link. `session-token.mjs`: session for screenshots.
- `install.sh`: installs or updates the service. Logs: `~/.synerlink-preview/logs/`.
- `prisma/manual/2026-12-25-preview-restricted-user-*.sql`: the restricted user (testing only) and its rollback.

Remove: `launchctl bootout gui/$(id -u)/com.horus.synerlink-preview`, delete its plist and `~/.synerlink-preview`, then run the rollback script.
