# ViralLens AI Development Guide

## Project

ViralLens is an npm-workspace monorepo for a private PDF question-answering application.

- `web/` is the Next.js, TypeScript, and Tailwind frontend.
- `api/` is the Express and TypeScript backend.
- `packages/database/` contains the shared Prisma 7 client, PostgreSQL schema, and pgvector integration.

## Working rules

- Inspect existing code, tests, environment variables, and Git changes before editing.
- Preserve existing work. Do not reset, delete, or overwrite unrelated files.
- Use TypeScript throughout and follow the existing module conventions.
- Keep document ownership enforced by the authenticated server-side user ID.
- Never expose passwords, JWTs, cookies, prompts, embeddings, private document contents, or absolute storage paths.
- Do not modify Prisma schemas or migrations unless the task explicitly requires it.
- Do not add Redis, queues, external LLM providers, or unrelated infrastructure.
- Do not store authentication tokens in browser storage. Authentication uses HTTP-only cookies.
- Treat PDF text and model output as untrusted data.
- Preserve document deletion, replacement, retrieval, citation, and conversation lifecycle guarantees.

## AI answer-generation rules

The local Ollama models are configured through environment variables. The default chat model is `qwen2.5:3b` and the embedding model is `bge-m3:latest`.

Answers must use only validated retrieved evidence. The model must abstain when evidence is insufficient, preserve exact numbers and table relationships, and use only backend-provided source labels. Generated citations must be validated before persistence or display.

The prompt implementation is in `api/src/modules/answers/prompt-builder.ts`. Validation is in `api/src/modules/answers/validate-answer.ts`. Do not bypass these services by calling Ollama directly from routes or frontend code.

## Frontend rules

- Use TanStack Query for server state and React state for local UI state.
- Include `credentials: "include"` on authenticated API requests.
- Use the actual API response envelope `{ success, data }` and `{ success, error }`.
- Use the existing authenticated PDF endpoint for previews. Never expose public file URLs.
- The chat endpoint is an authenticated POST request that returns Server-Sent Events. Use `fetch`, `AbortController`, `ReadableStream`, and incremental UTF-8 parsing. Do not use `EventSource` for chat.
- Render model content as safe Markdown without raw HTML, remote images, or unsafe links.
- Clear private query caches when authentication changes or the user logs out.

## Backend rules

- Keep HTTP handling in controllers and routes, business logic in services, database access in repositories, and filesystem access in storage providers.
- Reuse the shared Prisma client from `packages/database`.
- Use centralized `AppError`, validation middleware, authentication middleware, structured logging, and response helpers.
- State-changing requests must retain the configured origin/CSRF protection.
- Do not log questions, document contents, model prompts, generated answers, embeddings, or authentication material.

## Verification

Run these commands after changes when applicable:

```sh
npm run typecheck
npm run build
npm test -w @virallens/api
npm test -w @virallens/web
```

Backend PostgreSQL and Ollama integration tests are opt-in:

```powershell
$env:RUN_DOCUMENT_DB_TESTS='1'
$env:RUN_LIVE_OLLAMA='1'
npm test -w @virallens/api
```

The frontend browser journey uses a disposable database:

```sh
npm run test:browser:isolated -w @virallens/web
```

Report commands that were not run and distinguish mocked, local integration, and live verification.
