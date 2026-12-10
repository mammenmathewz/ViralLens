# ViralLens — Chat With Your Documents

ViralLens includes a Next.js landing page, an Express authentication API and a shared Prisma/PostgreSQL package.

## Structure

- `web/` — Next.js App Router frontend (TypeScript, Tailwind CSS)
- `api/` — Express API (TypeScript)
- `packages/database/` — shared Prisma client and PostgreSQL schema
- `docker-compose.yml` — PostgreSQL with pgvector only; Ollama and the app processes run outside Compose

## Prerequisites

- Node.js 20.9+ and npm
- Docker with the Compose plugin (for the local database)
- Optional: Ollama installed on the host if you plan to add local model features

## Setup

Copy `.env.example` to `.env` and adjust values as needed. Install dependencies and start the database:

```sh
npm install
npm run db:up
npm run db:generate
npm run db:migrate
npm run dev
```

The migrations enable pgvector and create the application tables. Use `npm run db:migrate:dev` when developing schema changes. `npm run db:down` stops PostgreSQL and preserves its data volume.

The frontend is at http://localhost:3000 and the API health endpoint is http://localhost:4000/health. Set `WEB_PORT` or `API_PORT` to change the respective development server port. `npm run build` builds all workspaces and `npm run typecheck` checks their TypeScript.

## Database configuration

The local Compose database uses `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_PORT`; defaults are `virallens`, `virallens`, `change-me`, and host port `5433`. `DATABASE_URL` must point at the database. To use an existing PostgreSQL database, set `DATABASE_URL` in `.env` to its connection string; Compose is optional in that case. pgvector is enabled by the schema/migration setup.

## Ollama

`OLLAMA_BASE_URL=http://localhost:11434` is appropriate while the API runs on the host. The model variables are placeholders: install and select models yourself. If the API is containerized later, `localhost` will refer to that container; use a host-reachable address such as `http://host.docker.internal:11434` where supported, or the appropriate network hostname.

## Current limitations

The UI is a landing page. Document processing and chat are future phases. Compose starts PostgreSQL only.

## Authentication

Set `DATABASE_URL` and a private `JWT_SECRET` of at least 32 bytes in the root `.env` before starting the API. Generate the secret with a password manager. `API_PORT` defaults to 4000. `JWT_EXPIRES_IN` accepts a positive integer followed by s, m, h or d and defaults to 1d. Set `FRONTEND_URL` to the exact browser origin without a trailing slash (default http://localhost:3000).

| Route | Request | Result |
| --- | --- | --- |
| POST /api/auth/signup | JSON name, email, password | 201, public user and session cookie |
| POST /api/auth/login | JSON email, password | 200, public user and session cookie |
| GET /api/auth/me | Session cookie | Current public user |
| POST /api/auth/logout | Optional session cookie | Clears cookie |

Use `credentials: "include"` for browser requests. All state-changing requests require an exact matching Origin header, including command-line clients. Deploy frontend and API on the same site with HTTPS in production. Cookies are host-only, HTTP-only, SameSite=Lax and Secure in production. HS256 tokens carry the user ID as subject, with issuer, audience and expiration verified on each protected request. Logout clears the browser cookie. A copied token stays valid until expiry.

Passwords use bcrypt at cost 12 with a 72-byte input limit. Signup and login have per-IP, per-process limits of 10 and 20 attempts per 15 minutes. The API assumes direct connections. Review proxy configuration before deploying behind a reverse proxy.

Run `npm test -w @virallens/api` for HTTP authentication tests with isolated in-memory users. The health endpoint remains available at `GET /health`.

## Documents

All routes below require the session cookie. Send the configured frontend Origin on writes. Uploads use multipart form data with one `application/pdf` file named `file` and an optional display `name`.

| Route | Result |
| --- | --- |
| POST /api/documents | 201 with new document metadata and a pending ingestion job in the database |
| GET /api/documents | Owner's documents, newest first. Accepts page, limit (1–100), status and search |
| GET /api/documents/:id | Metadata and processing status |
| GET /api/documents/:id/file | Private PDF download, available before indexing |
| PUT /api/documents/:id/replace | New document ID and pending job |
| DELETE /api/documents/:id | 204 after permanent file and database cleanup |

`STORAGE_PROVIDER=local` uses `STORAGE_TEMP_PATH=./storage/temporary` for multipart uploads and `STORAGE_LOCAL_PATH=./storage/documents` for private originals. Relative paths resolve from the repository root. Dedicate these directories to one API instance and one database on persistent storage. Restrict filesystem access to the service account and include both database and originals in coordinated backups. `MAX_UPLOAD_SIZE_MB` defaults to 25 MiB. The API checks the PDF signature and streams a SHA-256 hash. Full PDF parsing is deferred.

An identical checksum within one account returns 409 with the existing document metadata. A matching filename with different content returns 409 with the conflicting documents. Repeat POST with multipart field `allowDuplicateFilename=true` to keep both. Use PUT with a specific old ID to replace it. Filenames and checksums alone cannot establish whether different files are revisions of the same logical document.

The API writes the validated file to a fresh, exclusive UUID path before starting a database transaction. A lock on the owner's user row serializes document mutations. The transaction checks conflicts, creates the new document and job, and, for replacement, marks the old document DELETING and cancels its job and lease. After commit the API removes the old PDF, then deletes conversations linked by a source or citation and deletes the document in a second transaction. Foreign keys cascade to dependent records. Future chat routes must block affected conversations while deletion is pending. An already authorized download may finish.

Storage and PostgreSQL commit independently. Ordinary conflicts discard the staged file. On startup, before listening, the API clears UUID temporary files, removes UUID originals without a matching database key and retries DELETING records. After a cleanup failure, list documents to find the accepted replacement and retry DELETE on the old ID. The API does not roll back to the outdated file. Recovery covers interrupted processes. Disk loss or independently restored files and database may require backup recovery. Never share the storage directories across live instances or point an existing storage root at a different database.

### Document integration tests

In PowerShell, set `$env:RUN_DOCUMENT_DB_TESTS='1'` and run `npm test -w @virallens/api`. The suite uses temporary directories and creates a random disposable database on a PostgreSQL server with pgvector. It applies the committed migration SQL there and removes that database afterward. Set `TEST_POSTGRES_ADMIN_URL` to select a separate server, or it uses the connection settings from `DATABASE_URL`. The role needs database creation and extension installation privileges. Without the opt-in, the document integration suite is skipped.
