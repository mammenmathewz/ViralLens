# ViralLens — Chat With Your Documents

Initial monorepo scaffold for the ViralLens take-home assignment. It currently contains a minimal Next.js page, an Express health endpoint, and a Prisma/PostgreSQL package. Document ingestion, chat, authentication, and retrieval-augmented generation (RAG) are future work.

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

The initial migration enables the PostgreSQL `vector` extension; the application schema has no tables yet. Use `npm run db:migrate:dev` when developing schema changes. `npm run db:down` stops the database without deleting its named volume. `docker compose down -v` would delete that data and is not part of the normal workflow.

The frontend is at http://localhost:3000 and the API health endpoint is http://localhost:4000/health. Set `WEB_PORT` or `API_PORT` to change the respective development server port. `npm run build` builds all workspaces and `npm run typecheck` checks their TypeScript.

## Database configuration

The local Compose database uses `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_PORT`; defaults are `virallens`, `virallens`, `change-me`, and host port `5433`. `DATABASE_URL` must point at the database. To use an existing PostgreSQL database, set `DATABASE_URL` in `.env` to its connection string; Compose is optional in that case. pgvector is enabled by the schema/migration setup.

## Ollama

`OLLAMA_BASE_URL=http://localhost:11434` is appropriate while the API runs on the host. The model variables are placeholders: install and select models yourself. If the API is containerized later, `localhost` will refer to that container; use a host-reachable address such as `http://host.docker.internal:11434` where supported, or the appropriate network hostname.

## Current limitations

This is setup only. The UI is a landing page, the API exposes only `/health`, and the database schema intentionally has no document or chat entities. No authentication, file upload, parsing, embeddings, chat, or RAG behavior is implemented. Compose starts only PostgreSQL; it does not start the frontend, API, or Ollama.
