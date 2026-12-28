# Running Nox Metro on a server

`npm run release` builds the web app and writes a self-contained folder, `build/`, with the bundled server, the web app, the dataset and the database migrations. It needs Node 22.13 or later and nothing else: no `node_modules`, no compiler. Both ways below run that folder.

The server needs about 130 MB of memory, 160 MB during the first import and while it answers many requests, and 150 MB of disk space with three releases. The first start imports all networks, which takes a few seconds on a laptop and up to a minute on a small server.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST`, `PORT` | `127.0.0.1`, `8787` | Address to listen on. Keep it on the loopback address behind a proxy. |
| `NOX_DB` | `var/nox-metro.sqlite` | The database: accounts, drafts, editor versions, imported dataset versions |
| `NOX_DATA` | `data` | Dataset the database is filled from at start-up |
| `NOX_BACKUPS` | `var/backups` | Folder for `db:backup` |
| `NOX_PUBLIC_URL` | what the browser asked for | Public address, used in share previews |
| `NOX_TRUST_PROXY` | off | `1` behind a proxy that terminates HTTPS. Needed for secure cookies and for limits per visitor. |
| `NOX_LOG` | off | `1` writes a line per request |
| `NOX_ADMIN_USER`, `NOX_ADMIN_PASSWORD` | none | Creates the first account when there is none. Prefer `admin:create`, which asks for the password. |

## With Docker

```bash
NOX_PUBLIC_URL=https://metro.example.com NOX_TRUST_PROXY=1 NOX_COMMIT=$(git rev-parse --short HEAD) docker compose up -d --build
```

```bash
docker compose exec nox-metro node server/admin.js
```

The container runs without root and without extra privileges, its file system is read-only, and it listens on the loopback address of the host. The database is in the volume `nox-metro-data`. Docker marks the container as unhealthy when `/api/health` stops answering.

To go back to an older version, tag images (`NOX_TAG=2026-12-25 docker compose build`) and start the older tag with `NOX_TAG=<older> docker compose up -d`.

## With systemd, without root

`deploy/deploy.sh` keeps everything in `~/nox-metro` of the login user:

```
~/nox-metro/node/          its own Node, checked against the published checksum
~/nox-metro/releases/<id>/ the last three releases
~/nox-metro/current        link to the one that runs
~/nox-metro/shared/        nox-metro.sqlite and env (settings from the table above)
~/nox-metro/backups/       one copy per day, seven days, and one before each deployment
```

```bash
npm run release
```

```bash
sh deploy/deploy.sh my-server
```

The script refuses to start when the port is taken or when the disk is almost full. It copies the database, switches to the new release and waits until `/api/health` says that it is well. If that does not happen within two minutes, it goes back to the release before and exits with an error. `loginctl enable-linger` has to be on for the user, so that the service runs without a login.

`deploy/nginx.conf.example` is a site for nginx. Check it with `nginx -t` before a reload.

## Health

`GET /api/health` answers `200` with the number of published networks, the version and the commit, or `503` when the database holds nothing to show. `node server/health.js` asks the same and sets the exit code.

## Backups and recovery

```bash
npm run db:backup -- --keep 14
```

This copies the running database into one file. It holds accounts, so the file is readable for its owner only. Copy it to another machine from time to time: a backup on the same disk does not help when the disk fails.

To restore, stop the server and run

```bash
npm run db:restore -- var/backups/<file>.sqlite --yes
```

The command checks the file first, refuses to replace a database that is in use and keeps the replaced one next to it. In a release folder the same commands are `node server/backup.js` and `node server/restore.js`.

The published dataset is not lost with the database: it is in the repository, and an empty database is filled from it. What only the database has are accounts, drafts and versions made in the editor.

## Going back

```bash
sh deploy/deploy.sh my-server rollback
```

switches to the release before the current one. Migrations only add to the database, so an older release can read it. If a deployment changed data that you want back, restore the copy made before it.

## Limits

One address may make 600 requests for maps, 180 searches and 300 editor requests per minute, and 8 failed sign-ins in five minutes. Beyond that the server answers `429`. The counts are in memory and start again with the server.
