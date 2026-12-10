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
