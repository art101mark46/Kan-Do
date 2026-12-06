# Kan-Do

Kan-Do is a self-hosted Kanban board for organizing projects, tasks and attachments. It uses a React frontend, an Express API and either SQLite or PostgreSQL.

## Shopping list boards

Choose **Shopping list** when creating a board. Add an item name and a whole-number quantity. Quantity starts at `1`. Existing quantities written as text remain visible. Checking an item moves it to the collapsible **Checked off** group. Uncheck an item to return it to the main list. Use the pencil to edit its name or quantity, or delete it to move it to the current session’s Trash. These actions are also available in the checked-off group.

People with permission to edit tasks can add and check off items. The board owner or an administrator can convert the shopping list to Kanban. Each item becomes a card in the **Items** column, with its quantity and checked status preserved.

Use **+** and **−** to adjust whole-number quantities, with a minimum of 1. When an unchecked item with the same name is already on the list, choose whether to add to its quantity or create a separate entry.

Shopping list changes require a connection to Kan-Do. Existing Kanban boards keep their current layout.

## Home Assistant

The [Home Assistant integration](integrations/home_assistant/README.md) can mirror one shopping list as a to-do entity with optional editing access. Install it from Home Assistant Marketplace and pair a board using the token generated in Kan-Do. Add the **Kan-Do Shopping** card to a Home Assistant dashboard to shop from Kan-Do and native to-do lists.

## Container images

The [container workflow](https://github.com/art101mark46/Kan-Do/actions/workflows/container.yml) builds and smoke-tests the Linux amd64 image with SQLite and PostgreSQL. Successful builds on `main` publish to GitHub Container Registry as `ghcr.io/art101mark46/kan-do:sha-<12-character-commit>`. Version tags such as `v0.1.0` also publish an image with the same version tag. When the highest numbered release tag passes the build and smoke tests, it also updates `ghcr.io/art101mark46/kan-do:stable`. Prerelease tags such as `v0.2.0-rc.1` leave `stable` on the last promoted release. The workflow summary lists the exact image references.

For Unraid, enter that image reference in the container template's **Repository** field. Use a versioned or commit tag to pin a build. Once the first stable release is published, use `ghcr.io/art101mark46/kan-do:stable` to follow releases through **Check for Updates**. Remove `--pull=never` when switching to registry-driven updates, and verify Unraid can pull from GHCR before changing the live container. For an existing PostgreSQL installation, keep its database settings, network, port and upload mapping. Back up the database and uploads before upgrading. For a SQLite trial, use a separate container and a dedicated data volume.

The commands below also work with a locally built image. To use a published image, omit the build step and replace `kan-do` at the end of the run command with the published image reference.

## Try it with SQLite

SQLite is built into the Node.js runtime and runs in the same container as Kan-Do. Choose SQLite for a trial or a single-instance installation. Build the image and create a local `.env` file with the following settings. Replace the placeholders with a generated signing secret and a unique password before starting.

```dotenv
DB_TYPE=sqlite
JWT_SECRET=<generate with openssl rand -hex 32>
BOOTSTRAP_ADMIN_PASSWORD=<unique password, at least 12 characters and at most 72 UTF-8 bytes>
```

```sh
docker build -t kan-do .
docker run --name kan-do --env-file .env -p 127.0.0.1:5000:5000 \
  -v kan-do-data:/app/server/data \
  -v kan-do-uploads:/app/server/uploads kan-do
```

Open `http://localhost:5000` and sign in as `admin`. Keep both volumes when replacing the container. The default database path is `./data/kan-do.sqlite`, relative to the server's working directory. Set `SQLITE_PATH` to override it. In Docker, keep the file and its SQLite journal on the same local volume. For a filesystem backup, stop Kan-Do before copying the data and uploads volumes.

## Run with PostgreSQL

PostgreSQL is the default when `DB_TYPE` is unset. You can also select it explicitly with `DB_TYPE=postgres`. Create a PostgreSQL database and an application user with permission to create tables and alter its own schema. Put these environment variables in a local file named `.env`.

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

Use Node.js 24. Install the locked dependencies and export the environment variables for your chosen database before starting the server. Use a separate PostgreSQL database when developing in PostgreSQL mode.

```sh
npm ci
npm ci --prefix server
npm run build
npm start --prefix server
```

For Vite hot reload, run `npm run dev` in a second terminal. The default dev server proxies API calls to port 5000. `GET /api/health` checks database availability.

## Database selection and existing data

Database selection is a server setting. Every user of an installation uses the same database. Changing `DB_TYPE` opens the selected database independently. Existing boards, users and attachment records stay in their original database. This release includes no SQLite-to-PostgreSQL migration. Keep the original database and uploads volume if you plan to switch back.

## Upgrading from the original build

- Back up the database and uploads and try the upgrade against copies first. The server refuses to start with the old seed admin password until a replacement is supplied. Rotate any other accounts still using old defaults. Existing sessions require a new sign-in.
- Uploads use the authenticated API. Existing task attachments with an unambiguous board association are registered on first startup. A file remains scoped to its upload board. Re-upload it in the destination board if you move a task across boards and want the destination’s members to see the file.
- Removing an attachment removes its reference from the task. The server retains file bytes in the uploads volume so a shared reference cannot be deleted by another board’s editor. Unreferenced uploads require operator cleanup.
- Offline data lives in the browser. Use separate browser profiles for separate Kan-Do accounts on a shared device.
