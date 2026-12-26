# One board across Paseo hosts

Use one private service per board. Every connected host can read and change all cards, including archived cards, imported text, notes and references. Choose only hosts you trust. A phone connected to an existing host needs no separate configuration.

## Prepare the service

1. In a source checkout of Agent Board, run `npm ci`, `npm run typecheck`, `npm test` and `npm run build:service`. Copy `dist/board-service.cjs` to a private directory on the service machine. Run it from that directory with Node 24. Keep the database and credentials outside the plugin checkout.
2. Pause edits. Back up each host’s `$PASEO_HOME/plugin-settings/agent-board/board.json` and verify the copies. The default home is `~/.paseo`. Choose one current v15 backup to import. Other boards remain local. Read each daemon’s stable ID from `$PASEO_HOME/server-id`.
3. Set the service directory to mode 0700. Create `clients.json` there with mode 0600. Use a JSON array with one entry per host, each containing `serverId`, a friendly `hostLabel` and a unique `token` of 32 random bytes encoded as 64 lowercase hexadecimal characters. Generate tokens in a private setup script and keep them out of shell history.
4. Run `node board-service.cjs import /path/to/source-backup.json SOURCE_SERVER_ID`. The import tags existing runs with the source host. It refuses to replace an existing board. Compare the reported counts with the backup before starting the service.

Run `node board-service.cjs serve` with that working directory under a process supervisor. It listens on 127.0.0.1 port 48261 unless PORT is set. Publish it only over a private HTTPS connection such as Tailscale Serve. Check existing Serve routes before using `tailscale serve --bg 48261`. An unauthenticated GET to `/v1/board` must return 401. Back up the SQLite database with SQLite’s backup API or while the service is stopped.

## Connect each host

Install the plugin revision with shared storage support. Place that host’s single client entry in `$PASEO_HOME/agent-board-private/sync.json`, adding an `origin` field with the private HTTPS origin, without a trailing slash or path. On the service machine use `http://127.0.0.1:48261`. Use directory mode 0700 and file mode 0600. Reload Agent Board on each host.

The board checks for changes every 2.5 seconds while active. Verify the displayed host and card counts, then move a test card and check another host. Running, Needs you and Review use local agent data. Read-only snapshots are cached privately as `last-board.json`. The board rejects offline writes and launches. Review conflicting notes before choosing which version to keep.

## Rollback

Pause edits and back up the shared database first. Rename each sync configuration to a private backup name, then reload the plugin. Verify each original local board with its pre-cutover counts. Shared edits remain in the service database and do not copy back automatically. To reconnect, restore the configuration and reload. Keep the database and original backups until you have checked the result on all hosts.
