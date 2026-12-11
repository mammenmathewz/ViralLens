# ViralLens — Chat With Your Documents

ViralLens is a private PDF workspace. Upload documents, ask questions about them, and open the cited pages in the source PDFs.

## Structure

- `web/` — Next.js App Router frontend (TypeScript, Tailwind CSS)
- `api/` — Express API (TypeScript)
- `packages/database/` — shared Prisma client and PostgreSQL schema
- `docker-compose.yml` — PostgreSQL with pgvector only; Ollama and the app processes run outside Compose

## Prerequisites

- Node.js 24 LTS and npm
- Docker with the Compose plugin (for the local database)
- Local Ollama with the downloaded embedding model for ingestion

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

## Browser workspace

Open the frontend after running `npm run dev`. Signup and login live at `/signup` and `/login`. The workspace at `/workspace` restores the session through `/api/auth/me`. Each conversation has a reloadable `/workspace/<id>` URL.

- The App Router shell holds the conversation sidebar, message thread and document library. On narrow screens the side panels open as keyboard-accessible dialogs. Appearance follows the operating system.
- The web launcher reads the root environment file. Set `NEXT_PUBLIC_API_BASE_URL` to the browser-reachable API origin. By default it uses localhost and `API_PORT`. Set the API's `FRONTEND_URL` to the exact browser origin. Use matching hostnames and same-site deployment for the HTTP-only cookie. Restart development or rebuild production after changing public settings. Browser limits derive from `MAX_UPLOAD_SIZE_MB` and `RETRIEVAL_MAX_QUERY_LENGTH`.
- TanStack Query keeps owner-scoped data in memory. Requests include credentials, and logout clears private queries. Other open tabs recheck the session after account changes.
- Drop a PDF or use the file picker. Uploads show an indeterminate state and support cancellation. The library polls every two seconds during ingestion or deletion. Failed ingestion exposes retry. Filename conflicts offer explicit replacement or a separate upload. Replacement and permanent deletion hide affected history during reconciliation.
- All-documents mode omits `documentIds`. Selected mode requires 1–64 READY documents. Removal or replacement clears obsolete IDs. Select the replacement once it becomes READY.
- The composer sends authenticated POST requests and decodes UTF-8 SSE frames incrementally. Stage events update the processing indicator. The committed answer appears on receipt. Citation buttons use backend-provided positions and page ranges. Markdown disables raw HTML, remote images and external navigation. A credentialed PDF fetch supplies a temporary Blob URL for the native viewer, with an open-in-new-tab option. Page positioning depends on the browser PDF viewer. The UI does not highlight text inside the PDF.
- Stop cancels the request. History is fetched again after completion or interruption and reconciled by message ID. If the server committed before delivery, read the refreshed history before explicitly resending. Each follow-up needs enough context to stand alone.

### Frontend verification

Run `npm test -w @virallens/web` for deterministic client tests. For the opt-in browser journey, start the app and local Ollama, build the API workspace, then run `npm run test:browser -w @virallens/web`. The runner uses an installed Edge browser by default. Set `BROWSER_CHANNEL` to use another installed Chromium channel, and `WEB_E2E_URL` for a different frontend URL. It creates synthetic accounts in the running API and operates on its own PDFs and conversations. The provider-outage check starts a second loopback API process configured with an unreachable Ollama address.

For disposable data, run `npm run test:browser:isolated -w @virallens/web` with the frontend running. The test creates a random PostgreSQL database, applies the existing migrations, starts an API on a free loopback port and directs that browser context's API traffic to it. It removes the database and temporary storage when finished. The database role needs permission to create databases and enable pgvector.

The deterministic frontend suite passed all eight tests. The full backend regression suite passed 64 tests with local PostgreSQL and Ollama. In the current six-case quality evaluation, hybrid retrieval met four expectations and adaptive retrieval met three. Adaptive retrieval returned an answer to the unsupported question. Both modes missed the expected outcomes for the missing table cell and the document-instruction fixture. The earlier Phase 5 evaluation is preserved below.

Headless Edge exercised the empty workspace, signup and login, duplicate upload, ingestion through READY, all four SSE stages, duplicate-submit prevention, an unsupported-question abstention, cancellation and history reload. It opened the authenticated PDF Blob with a page 2 fragment, read the original 74.25 EUR cap, and verified the replacement's 82.50 EUR cap. It checked history removal, cross-account isolation while the source still existed, ingestion retry, expired cookies, and a 390-pixel mobile drawer. The browser-network fault test blocked API requests; the Ollama-outage test used a real API configured with an unreachable loopback provider. The PDF check verifies bytes and page navigation intent; exact viewer scroll position was not measured.

## Database configuration

The local Compose database uses `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_PORT`; defaults are `virallens`, `virallens`, `change-me`, and host port `5433`. `DATABASE_URL` must point at the database. To use an existing PostgreSQL database, set `DATABASE_URL` in `.env` to its connection string; Compose is optional in that case. pgvector is enabled by the schema/migration setup.

## Ollama

`OLLAMA_BASE_URL` defaults to `http://localhost:11434` for a host API. The embedding client accepts loopback and `host.docker.internal` for a container reaching host Ollama. Run `ollama pull bge-m3:latest` if needed. Use locally downloaded models. Cloud-tagged models and HTTP redirects are rejected.

## Current limitations

The browser workspace supports PDF management and grounded chat. The API and local Ollama run on the host. Compose starts PostgreSQL only.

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

`STORAGE_PROVIDER=local` uses `STORAGE_TEMP_PATH=./storage/temporary` for multipart uploads and `STORAGE_LOCAL_PATH=./storage/documents` for private originals. Relative paths resolve from the repository root. Dedicate these directories to one API instance and one database on persistent storage. Restrict filesystem access to the service account and include both database and originals in coordinated backups. `MAX_UPLOAD_SIZE_MB` defaults to 25 MiB. The API checks the PDF signature and streams a SHA-256 hash. The ingestion worker parses the PDF after upload.

An identical checksum within one account returns 409 with the existing document metadata. A matching filename with different content returns 409 with the conflicting documents. Repeat POST with multipart field `allowDuplicateFilename=true` to keep both. Use PUT with a specific old ID to replace it. Filenames and checksums alone cannot establish whether different files are revisions of the same logical document.

The API writes the validated file to a fresh, exclusive UUID path before starting a database transaction. A lock on the owner's user row serializes document mutations. The transaction checks conflicts, creates the new document and job, and, for replacement, marks the old document DELETING and cancels its job and lease. After commit the API removes the old PDF, then deletes conversations linked by a source or citation and deletes the document in a second transaction. Foreign keys cascade to dependent records. Conversation and chat routes block affected conversations while deletion is pending. An already authorized download may finish.

Storage and PostgreSQL commit independently. Ordinary conflicts discard the staged file. On startup, before listening, the API clears UUID temporary files, removes UUID originals without a matching database key and retries DELETING records. After a cleanup failure, list documents to find the accepted replacement and retry DELETE on the old ID. The API does not roll back to the outdated file. Recovery covers interrupted processes. Disk loss or independently restored files and database may require backup recovery. Never share the storage directories across live instances or point an existing storage root at a different database.

### Ingestion

After storage reconciliation the API polls PostgreSQL for due PENDING jobs and expired PROCESSING leases. Worker slots use `SKIP LOCKED`, taking the owner lock first to coordinate with replacement and deletion. Each claim gets a fresh token and increments the attempt count. Heartbeats renew only an unexpired claim on an eligible document. Shutdown stops polling and cancels processing before Prisma disconnects. Interrupted jobs become eligible after lease expiry.

PDF.js extracts native text page by page in a terminable Node worker thread. Nearby baselines form rows. Horizontal gaps identify candidate cells. Consecutive rows with matching column starts become tables. Other rows retain line and paragraph breaks, with uncertain separated cells marked in chunk metadata. The first aligned row supplies the repeated header when it fits. Columnar prose can resemble tables. Rotations, merged cells and multi-column reading order may be inaccurate. Tables spanning pages are processed separately. Image-only PDFs fail with an OCR-required notice. For partially scanned or empty pages, document details list page numbers without extractable text.

Chunks follow block and page boundaries with zero-based indexes and one-based inclusive page references. Oversized text splits at sentence boundaries, words and finally Unicode code points. Whole trailing words overlap when space permits. Token counts are conservative UTF-8 byte estimates, so ordinary English chunks are generally smaller than 500 actual tokens. Ollama receives batches through `POST /api/embed` with truncation disabled. Each input requires one finite, nonzero 1024-dimensional vector.

| Configuration | Default |
| --- | --- |
| INGESTION_WORKER_ENABLED / INGESTION_WORKER_CONCURRENCY | true / 1 (maximum 4) |
| INGESTION_POLL_INTERVAL_MS | 2000 |
| INGESTION_LEASE_DURATION_MS / INGESTION_HEARTBEAT_INTERVAL_MS | 120000 / 30000 |
| CHUNK_TARGET_TOKENS / CHUNK_OVERLAP_TOKENS | 500 / 75 estimated tokens |
| MAX_PDF_PAGES | 500 |
| OLLAMA_EMBEDDING_MODEL / OLLAMA_EMBEDDING_DIMENSIONS | bge-m3:latest / 1024 |
| OLLAMA_EMBEDDING_BATCH_SIZE / OLLAMA_REQUEST_TIMEOUT_MS | 8 / 120000 |

Each extraction is bounded to 60 seconds, 64 MiB of PDF bytes, 256 MiB of worker old-generation heap, 200,000 text items, 25,000 positioned items per page, two million extracted characters and 2,048 chunks per document. The heap limit does not cap native process memory. The final transaction inserts parameterized pgvector rows in groups of 32, records the page count and model, and updates READY and COMPLETED together. It rechecks the token, lifecycle and database-clock lease after insertion. An in-flight read or Ollama request may finish before cancellation arrives. Fencing prevents its results from restoring a deleted or replaced document.

Transient failures return the job to PENDING with exponential backoff from one second to one minute. Invalid PDFs, input limits and invalid vectors fail immediately. Exhausted attempts, including an expired final lease, leave the document FAILED. Inspect `GET /api/documents/:id` for status, `pageCount`, `embeddingModel` and a sanitized `ingestionNotice`. An authenticated owner can send `POST /api/documents/:id/retry` with the configured Origin to reset a FAILED job and reuse its original file.

### Verifying ingestion

`npm test -w @virallens/api` runs synthetic PDF, chunking, embedding-contract and authentication tests. With `RUN_DOCUMENT_DB_TESTS=1`, the disposable PostgreSQL tests exercise locks, leases, retries, deletion, transaction rollback and cosine distance using deterministic vectors. To include a real local Ollama check, run the following in PowerShell. This starts the HTTP app and worker against the disposable database, signs up, uploads a synthetic table PDF, polls for READY, checks the chunks and vectors, and deletes the document.

```powershell
$env:RUN_DOCUMENT_DB_TESTS='1'
$env:RUN_LIVE_OLLAMA='1'
npm test -w @virallens/api
```

### Internal retrieval and evidence selection

Call `RetrievalService.retrieve({userId, question, documentIds?}, signal?, requestId?)` from trusted backend code. Supply the user ID from the authenticated request context. Omitting the selection searches eligible owned documents. An explicit selection accepts 1–64 UUID entries and deduplicates them. An invalid selection fails as a whole. Foreign and missing IDs share the same 404. Owned documents that are unavailable or indexed with another model return 409.

The service embeds the normalized question once with the ingestion model. Two parameterized PostgreSQL queries rank chunks by exact pgvector cosine distance and lexical relevance. Both join on document ID and owner and restrict the owner, READY status, active model and optional selection before ordering and limiting candidates. Full-text search uses the PostgreSQL `simple` configuration. Unicode words, identifiers and decimal values become plain terms. The query combines them with OR after removing frequent English question words, so missing a word does not eliminate a candidate. This strategy has limited support for morphology, synonyms, languages without whitespace, and questions involving negation. No full-text or approximate vector index exists in the current migrations. Computing both rankings on demand suits assignment-sized collections and will need profiling as they grow.

Reciprocal Rank Fusion adds `1 / (k + rank)` for each list containing a chunk, using one-based ranks and the chunk UUID to break ties. Each candidate keeps its original ranks and scores. Eligibility requires either a match for all retained lexical terms or cosine similarity at least `RETRIEVAL_MIN_SIMILARITY` (default 0.55 for local BGE-M3). Fused scores order eligible evidence. The cutoff was tuned on the small fixture below: two irrelevant queries peaked at 0.248 and 0.300, the largest off-target score in the initial positives was 0.529, and a useful holiday paraphrase scored 0.567. All-term matches can still be incidental, and a lower-scoring paraphrase can be answerable. Recalibrate on held-out examples from the deployment domain.

| Setting | Default |
| --- | --- |
| RETRIEVAL_VECTOR_TOP_K / RETRIEVAL_KEYWORD_TOP_K | 20 / 20 candidates |
| RETRIEVAL_FINAL_TOP_K / RETRIEVAL_RRF_K | 6 evidence chunks / 60 |
| RETRIEVAL_MAX_CONTEXT_TOKENS | 3000 estimated tokens |
| RETRIEVAL_MAX_QUERY_LENGTH | 2000 UTF-16 code units before normalization |

Immediately before building the result, the service rereads candidate chunk IDs under the original SQL scope and discards missing or changed content. Evidence includes complete chunk text, original page range, type, document name and IDs, retrieval signals, and a request-local label such as S1. The context builder skips repeats, same-page contained excerpts and whole chunks that exceed the remaining budget. It counts UTF-8 bytes for the exact JSON-lines context, including source labels, names, escaping and line separators. This keeps rows and headers intact and yields a conservative token estimate. Treat source text and display names as untrusted input. Future answer generation must delimit those fields and revalidate source eligibility under the owner lifecycle lock before committing or releasing an answer. A deletion can happen immediately after retrieval's final read.

An empty eligible set yields `NO_EVIDENCE`. Embedding and database failures surface as errors. `EVIDENCE_FOUND` only means that usable candidates were selected. Logs record timing and counts; questions, vectors and constructed context are excluded.

### Retrieval evaluation

Use the PowerShell test command above with both opt-in variables. The suite creates a disposable database, uploads synthetic PDFs through the authenticated API, waits for local BGE-M3 ingestion, and runs retrieval directly. Fixtures and expected document/page pairs are in `api/tests/retrieval-fixtures.ts`. The corpus includes a leave policy, a two-page travel table, fault codes, a garden document and a separate user's private document.

| Method | Expected page in top 6 (7 supported questions) | Mean reciprocal rank at 6 | Empty result (2 unsupported questions) |
| --- | ---: | ---: | ---: |
| Raw semantic ranking | 7/7 | 0.929 | 0/2 |
| Raw lexical ranking | 4/7 | 0.571 | 2/2 |
| Hybrid selected evidence | 6/7 | 0.857 | 2/2 |

The authenticated owner's four PDFs yielded five chunks, so raw semantic top-6 recall includes every eligible chunk. Two holiday paraphrases had no lexical matches and yielded the correct policy page through semantic matching. The hybrid policy abstained on “Is there an annual rollover allowance for PTO?” even though the leave policy supported it. The numeric query returned “Regional | 74.25 EUR” from page 2. The unsupported physics question and a question targeting the other user's vault both returned no evidence. These results describe the calibration fixture; they are not a held-out benchmark.

### Internal grounded answers

Construct `new AnswerService()` and call `generate({userId, question, documentIds?}, signal?)` from trusted backend code. Derive the user ID from authenticated context. Retrieval validates the selection and supplies ranked excerpts. Empty retrieval returns a standard abstention immediately. With evidence, the service calls the local Ollama chat provider once. There is no repair loop.

| Outcome | Returned data |
| --- | --- |
| ANSWERED | Answer with inline labels, citations in first-reference order, and the chunk/document IDs of every supplied source for transactional revalidation |
| INSUFFICIENT_EVIDENCE | Standard abstention text and an empty citation list, from empty retrieval or a valid model abstention |
| FAILED | Safe failure category, generic text, and an empty citation list. Examples include timeout, unavailable model, malformed output, exhausted budget, and stale evidence |

Invalid questions and invalid or unauthorized selections retain Phase 4 application error semantics. For generation, set `OLLAMA_CHAT_MODEL=qwen2.5:3b` and install that model locally. `OLLAMA_REQUEST_TIMEOUT_MS` also applies to generation. The provider uses local `/api/chat`, non-streaming schema-constrained JSON, and the following defaults:

| Setting | Default | Purpose |
| --- | ---: | --- |
| ANSWER_CONTEXT_WINDOW | 8192 | Ollama context size |
| ANSWER_MAX_OUTPUT_TOKENS | 512 | Reserved output space and Ollama generation limit |
| ANSWER_TEMPERATURE | 0 | Low-variance decoding |

The model receives a system instruction followed by a JSON question and individually labeled, untrusted excerpts. Prompt budgeting includes both messages, serialized sources and schema, 128 estimated tokens for chat formatting, and reserved output. The UTF-8 byte estimator is deliberately conservative. Oversized source blocks are skipped whole. Failure to fit any source yields CONTEXT_LIMIT. The service also checks the completed response size conservatively, so valid long or multilingual responses can be rejected. The caller may cancel requests. Timeout, truncated output, missing models, network failure and malformed envelopes are handled explicitly.

Qwen supplies only status and inline-cited prose. The service rejects malformed or unknown bracket labels, uncited nonempty lines, inconsistent abstentions and unexpected metadata. Each numeral in a line must occur with the same digits and precision in the cited material. IDs, document names and page ranges come from database-backed evidence. These checks do not establish entailment: a valid citation can accompany an incorrect paraphrase, unit or table row. A correct conversion from a spelled-out number to digits can also fail validation. Source boundaries and instructions reduce prompt-injection exposure without proving immunity.

Before returning an answer the service rereads every supplied chunk under the authenticated owner, selection, READY state and active embedding model, including uncited context. A missing or changed source discards the whole draft. Chat repeats these checks under the document mutation lock in the message/source/citation persistence transaction. A document may change immediately after Phase 5's last read.

Run `npm test -w @virallens/api` for deterministic generation and provider tests. Enable `RUN_DOCUMENT_DB_TESTS=1` for PostgreSQL lifecycle tests and also `RUN_LIVE_OLLAMA=1` for local Qwen/BGE evaluation on synthetic PDFs. Evaluation records outcome, citation count and whether the expected synthetic fact or abstention was observed. Application logs contain timing, model, counts and status only.

For numeric claims backed by a table, the validator matches the first-column row key against whole words in the question and checks the literal number in that row. This can reject valid paraphrases or aggregate questions. It cannot distinguish every column or verify a unit conversion.

In the six-case local Qwen evaluation, four outcomes met the fixture expectations. The direct policy answer included the five-day allowance, the table answer included 74.25 EUR, and both the unsupported question and missing travel class produced abstentions. The policy paraphrase returned a citation but omitted the expected five-day detail. The injection fixture produced an abstention and did not emit the injected keyword, though the source contained an answer. This is a small behavioral check using synthetic documents.

### Document integration tests

In PowerShell, set `$env:RUN_DOCUMENT_DB_TESTS='1'` and run `npm test -w @virallens/api`. The suite uses temporary directories and creates a random disposable database on a PostgreSQL server with pgvector. It applies the committed migration SQL there and removes that database afterward. Set `TEST_POSTGRES_ADMIN_URL` to select a separate server, or it uses the connection settings from `DATABASE_URL`. The role needs database creation and extension installation privileges. Without the opt-in, the document integration suite is skipped.

## Conversations and chat

All six endpoints require the authentication cookie. State-changing requests also require the configured frontend `Origin`. The server derives ownership from the session. Another user's conversation and an unknown conversation both return 404.

| Method | Path under `/api/conversations` | Request and result |
| --- | --- | --- |
| POST | collection root | Optional `{"title":"Travel questions"}`. Returns 201 with `data.conversation`. Default title is `New conversation`. |
| GET | collection root | Returns `data.conversations`, newest update first, with an ID tie-breaker. |
| GET | `/:conversationId` | Returns `data.conversation` and a page of chronological `data.messages`. |
| GET | `/:conversationId/messages` | Same history view, including assistant status and ordered citations. |
| POST | `/:conversationId/messages` | JSON `{"question":"What is the regional daily travel cap?"}`. Optional `documentIds` scopes the search to 1–64 selected document UUIDs. An empty or invalid selection is rejected. Returns SSE. |
| DELETE | `/:conversationId` | Permanently deletes the conversation and dependent messages, citations and sources. Returns 204. |

List and history reads accept `page` and `limit`, defaulting to 1 and 30, with at most 100 records per page. Titles are limited to 160 characters and retain their original value. History is for display. Each new question uses current document evidence independently, so restate the subject of a follow-up such as “What about the second one?”

### Reading the stream

Import the collection in `postman/ViralLens.postman_collection.json`, log in with the cookie jar enabled and send **Create conversation**. The collection saves the returned ID. Send either **Ask** request and inspect events until `done` or `error`. For curl, use the cookie jar from login and a conversation ID returned by the API. This example uses a POSIX shell.

```sh
curl -N -b cookies.txt \
  -H 'Origin: http://localhost:3000' \
  -H 'Content-Type: application/json' \
  -H 'Accept: text/event-stream' \
  --data '{"question":"What is the regional daily travel cap?"}' \
  "http://localhost:4000/api/conversations/$CONVERSATION_ID/messages"
```

A browser can use `fetch` with `method: "POST"`, `credentials: "include"`, and a streaming response reader. Each SSE frame has an event name and a JSON data line followed by a blank line. A colon-prefixed heartbeat comment may arrive during a long operation. Configure proxies to pass the stream through without buffering.

| Event | Data and timing |
| --- | --- |
| `status` | `{"stage":"retrieving"}`, then `generating` and `validating` if evidence reached the model, then `persisting` for a validated answer or abstention. |
| `answer` | Committed assistant `messageId`, `content` with numbered inline citations, and `answerStatus`. The complete answer arrives in one frame. |
| `citations` | Ordered `citations`, with position, document ID/name, chunk ID, page range and excerpt. An abstention has an empty array. |
| `done` | `conversationId` and assistant `messageId`. The server ends the stream. |
| `error` | Safe `code` and `message`. Terminal. A scope change discards the draft and asks the client to refresh before retrying. |

The API validates authentication, origin, payload, ownership and explicit document selection before opening the stream. Preflight errors use the normal HTTP JSON error envelope. After opening the stream, clients must inspect the terminal event. A 200 status alone does not indicate success. The stream reports processing progress and withholds raw model tokens and draft text throughout generation.

### Persistence and lifecycle

Generation runs outside PostgreSQL transactions. After validation, the chat service takes the same owner-row lock used for document replacement and deletion. In one transaction it checks the conversation, the original selection, and every supplied chunk's ID, document, owner, READY state and active embedding model. It then inserts the question, assistant response, source dependencies and citations and updates the conversation timestamp. Any failed write rolls back the pair. Provider failures produce a safe error with no persisted turn.

A `MessageSource` links the assistant message to each distinct document supplied to the model, including uncited evidence and evidence supplied before a model abstention. A `Citation` links a referenced chunk in first-reference order. The backend converts source labels to numbered references and resolves document and page metadata from the eligible database rows. The excerpt shown live and in history is the first 240 Unicode code points of the chunk; it can differ from a sentence quoted in the answer.

Lists and history hide a whole conversation while any consulted or cited document is ineligible. History reads use a consistent database snapshot. Document cleanup removes affected conversations through both dependency relationships. An in-flight answer cannot recreate a removed conversation. Commit establishes the consistency point. A document can be deleted between commit and network delivery, and deletion cannot erase content already received by a client.

`CHAT_MAX_CONCURRENT` defaults to 2 active chat streams per API instance (range 1–16). Capacity exhaustion returns HTTP 429. Concurrent turns generate independently and appear in commit order, with each question immediately preceding its answer. A slow connection waits for drain; a disconnect cancels outstanding work where possible. If the connection closes after commit, the answer can still appear in history. Read history before retrying an ambiguous request. Automatic retry deduplication and stream replay are outside this protocol.

### Chat verification

Run `npm run typecheck`, `npm run build` and `npm test -w @virallens/api`. Set `RUN_DOCUMENT_DB_TESTS=1` to exercise transactional rollback, lifecycle races, cascades, history isolation and HTTP streaming in a disposable database. Also set `RUN_LIVE_OLLAMA=1` to exercise local embedding, PDF ingestion and Qwen generation through the authenticated chat endpoint. The SSE transport has a deterministic backpressure and disconnect test.

The Phase 6 run passed workspace typechecking and the production build. The default suite passed 36 tests with one opt-in suite skipped. With both integration flags enabled, 62 tests passed with zero failures or skips. The live endpoint returned the regional 74.25 EUR cap with a citation to page 2 and persisted an abstention for the unsupported physics question. A second user received 404. Deleting the PDF removed the conversation and its source and citation records.
