# Kan-Do

Kan-Do is a self-hosted Kanban board for organizing projects, tasks and attachments. It uses a React frontend, an Express API and PostgreSQL.

## Run with Docker

Build the image from this repository. Create a PostgreSQL database and an application user with permission to create tables and alter its own schema. Put these environment variables in a local file named `.env`.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL reachable from the container. Alternatively, set `DB_HOST`, `DB_PORT` (defaults to 5432), `DB_USER`, `DB_PASSWORD` and `DB_NAME`. |
| `JWT_SECRET` | A random secret. Generate one with `openssl rand -hex 32`. Keep it stable across restarts. |
| `BOOTSTRAP_ADMIN_PASSWORD` | A unique initial password for the `admin` account. Use at least 12 characters and at most 72 UTF-8 bytes. Required for an empty database or when replacing the old seed password. |
| `CORS_ORIGIN` | Optional exact frontend origin for a separate frontend host. Leave unset for same-origin operation. |

```sh
docker build -t kan-do .
docker run --name kan-do --env-file .env -p 127.0.0.1:5000:5000 \
  -v kan-do-uploads:/app/server/uploads kan-do
```

If PostgreSQL runs in another container, attach Kan-Do to the same Docker network and use the PostgreSQL container’s DNS name. Open `http://localhost:5000` and sign in as `admin`. Remove the bootstrap password from the runtime environment after the first successful start. Back up both the PostgreSQL database and upload volume. For remote access, serve Kan-Do over HTTPS through a reverse proxy. The application applies its per-IP login limit to the directly connected address, so clients behind a shared proxy share that limit.

## Development

Use Node.js 24 and a separate PostgreSQL database. Install the locked dependencies and run the server with the same environment variables.

```sh
npm ci
npm ci --prefix server
npm run build
npm start --prefix server
```

For Vite hot reload, run `npm run dev` in a second terminal. The default dev server proxies API calls to port 5000. `GET /api/health` checks database availability.

## Upgrading from the original build

- Back up the database and uploads and try the upgrade against copies first. The server refuses to start with the old seed admin password until a replacement is supplied. Rotate any other accounts still using old defaults. Existing sessions require a new sign-in.
- Uploads use the authenticated API. Existing task attachments with an unambiguous board association are registered on first startup. A file remains scoped to its upload board. Re-upload it in the destination board if you move a task across boards and want the destination’s members to see the file.
- Removing an attachment removes its reference from the task. The server retains file bytes in the uploads volume so a shared reference cannot be deleted by another board’s editor. Unreferenced uploads require operator cleanup.
- Offline data lives in the browser. Use separate browser profiles for separate Kan-Do accounts on a shared device.
