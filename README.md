# ViralLens — Chat With Your Documents

ViralLens is a privacy-focused Retrieval-Augmented Generation (RAG) application that enables users to upload PDF documents, ask natural-language questions, and receive answers with traceable source citations.

Built from scratch using TypeScript, Next.js, Express, PostgreSQL, pgvector and Ollama, the application runs AI inference locally without requiring external AI API keys or paid AI services.

## Features

- User registration and authentication.
- Private PDF upload, download, replacement and deletion.
- Asynchronous document ingestion with persistent background jobs.
- PDF text and table extraction with page-level provenance.
- Semantic and keyword-based hybrid retrieval.
- Adaptive full-context retrieval for smaller document collections.
- Multi-document question answering.
- Structured AI-generated claims with backend-validated citations.
- Cancellable chat using Server-Sent Events (SSE).
- Persistent conversation history.
- Citation navigation to source PDF pages.
- Responsive desktop and mobile interfaces.
- User-scoped document, retrieval and conversation isolation.
- Local AI inference through Ollama.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | Next.js, React, Tailwind CSS |
| Server state management | TanStack Query |
| Backend | Express, TypeScript |
| Database | PostgreSQL |
| ORM | Prisma 7 |
| Vector search | pgvector |
| Full-text search | PostgreSQL FTS |
| PDF extraction | PDF.js |
| Embedding model | BGE-M3 — 1024 dimensions |
| Generation model | Qwen 2.5 3B |
| AI inference | Ollama |
| Authentication | JWT, bcrypt |
| Streaming | Server-Sent Events |
| File storage | Private local filesystem |
| Validation | Zod |
| Logging | Pino |
| Package management | npm workspaces |
| Containerization | Docker Compose |

---

## Getting Started

ViralLens supports two database configurations:

- **Option A — Docker PostgreSQL:** Recommended for developers who do not have PostgreSQL installed.
- **Option B — Local PostgreSQL:** For developers who already have PostgreSQL with pgvector installed.

Both options use the same application code and database migrations.

## Prerequisites

- Node.js 24 LTS and npm.
- Docker with the Compose plugin, or an existing PostgreSQL installation with pgvector enabled.
- Ollama installed and running locally.
- The following Ollama models downloaded:

| Model | Purpose | Approximate Size |
|---|---|---|
| `bge-m3:latest` | Document and query embeddings (1024 dimensions) | 1.2 GB |
| `qwen2.5:3b` | Answer generation and structured claim extraction | 1.9 GB |

Download the required models:

```bash
ollama pull bge-m3:latest
ollama pull qwen2.5:3b
```

Verify that both models are available:

```bash
ollama list
```

The application uses local AI inference and does not require external AI API keys. Both models are configurable through environment variables.

The default models were selected to balance retrieval quality, generation capability and hardware requirements in a resource-constrained local development environment.
### 1. Clone the repository

```bash
git clone <repository-url>
cd ViralLens
npm ci
```

### 2. Configure environment variables

Create a root `.env` file using `.env.example`.

Linux/macOS:

```bash
cp .env.example .env
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Generate a secure authentication secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Set the generated value as `JWT_SECRET` in `.env`.

The JWT secret must contain at least 32 bytes.

Configure the following shared application settings:

```dotenv
NODE_ENV=development

WEB_PORT=3000
API_PORT=5050

FRONTEND_URL=http://localhost:3000
NEXT_PUBLIC_API_BASE_URL=http://localhost:5050

JWT_SECRET=REPLACE_WITH_GENERATED_SECRET
JWT_EXPIRES_IN=1d

STORAGE_PROVIDER=local
STORAGE_LOCAL_PATH=./storage/documents
STORAGE_TEMP_PATH=./storage/temporary

MAX_UPLOAD_SIZE_MB=25
MAX_PDF_PAGES=500

OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_CHAT_MODEL=qwen2.5:3b
OLLAMA_EMBEDDING_MODEL=bge-m3:latest
OLLAMA_EMBEDDING_DIMENSIONS=1024
```

Configure the database connection using either Option A or Option B below.

Never commit `.env`, authentication secrets, database credentials or uploaded documents.

### 3. Install and configure Ollama

Download and install Ollama:

https://ollama.com/download

Ensure the Ollama server is running. If it is not already running, start it in a separate terminal:

```bash
ollama serve
```

Download the required models:

```bash
ollama pull qwen2.5:3b
ollama pull bge-m3
```

Verify the installation:

```bash
ollama list
```

Expected models:

| Model | Purpose | Approximate download size |
|---|---|---|
| `qwen2.5:3b` | Answer generation | 1.9 GB |
| `bge-m3:latest` | Document and query embeddings | 1.2 GB |

Model downloads require an internet connection. Once downloaded, inference runs locally.

---

## Option A — Run with Docker PostgreSQL

This option runs PostgreSQL 17 with pgvector inside Docker while the frontend, backend and Ollama run on the host machine.

### A.1 Configure the database

Add or update the following variables in the root `.env` file:

```dotenv
POSTGRES_DB=virallens
POSTGRES_USER=virallens
POSTGRES_PASSWORD=change-me-local
POSTGRES_PORT=5433

DATABASE_URL=postgresql://virallens:change-me-local@localhost:5433/virallens
```

Replace the example password with a secure value and update `DATABASE_URL` accordingly.

Passwords containing reserved URL characters must be URL-encoded in the connection string.

The Docker database uses host port `5433` by default to avoid conflicts with existing PostgreSQL installations on port `5432`.

### A.2 Start the application

Ensure Docker and Ollama are running, then execute:

```bash
npm run dev:docker
```

This command performs the following operations:

1. Starts the PostgreSQL container.
2. Waits for the database health check.
3. Generates the Prisma client.
4. Applies database migrations.
5. Builds the shared database package.
6. Starts the Express API and Next.js frontend.
7. Starts the background ingestion worker.

### A.3 Start components manually (optional)

The equivalent manual procedure is:

```bash
npm run db:up
npm run db:generate
npm run db:migrate
npm run dev
```

### A.4 Database management

Check database status:

```bash
npm run db:status
```

View database logs:

```bash
npm run db:logs
```

Stop the database:

```bash
npm run db:down
```

The PostgreSQL data is retained in a persistent Docker volume.

Changing PostgreSQL initialization credentials in `.env` does not automatically update credentials in an already initialized database volume.

### Docker database architecture

```mermaid
flowchart LR
    Browser --> Web["Next.js :3000"]
    Web --> API["Express :5050"]
    API --> DB["Docker PostgreSQL :5433"]
    API --> Ollama["Host Ollama :11434"]
    API --> Storage["Private PDF storage"]
    DB --> Volume["Persistent database volume"]
```

---

## Option B — Run with Local PostgreSQL

Use this option if PostgreSQL and pgvector are already installed on your machine.

Docker is not required.

### B.1 Prepare PostgreSQL

Ensure PostgreSQL is running and the pgvector extension is installed on the PostgreSQL server.

Create a database named `virallens` using pgAdmin or PostgreSQL CLI:

```sql
CREATE DATABASE virallens;
```

Connect to the newly created database and enable pgvector:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

Verify the extension:

```sql
SELECT extname, extversion
FROM pg_extension
WHERE extname = 'vector';
```

The database user must have sufficient permissions to apply the application's migrations.

### B.2 Configure the database connection

Update the root `.env` file:

```dotenv
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/virallens
```

Replace the username, password, hostname, port and database name with the values for your PostgreSQL installation.

The `POSTGRES_*` variables used by Docker Compose are not required for this option.

### B.3 Initialize the database

Generate the Prisma client:

```bash
npm run db:generate
```

Apply database migrations:

```bash
npm run db:migrate
```

### B.4 Start the application

Ensure PostgreSQL and Ollama are running, then execute:

```bash
npm run dev
```

### Local database architecture

```mermaid
flowchart LR
    Browser --> Web["Next.js :3000"]
    Web --> API["Express :5050"]
    API --> DB["Local PostgreSQL :5432"]
    API --> Ollama["Host Ollama :11434"]
    API --> Storage["Private PDF storage"]
```

---

## Accessing the Application

After starting the application using either database configuration:

| Service | URL |
|---|---|
| Frontend | http://localhost:3000 |
| Backend | http://localhost:5050 |
| API health check | http://localhost:5050/health |
| Ollama | http://localhost:11434 |

Verify the backend health endpoint:

```bash
curl http://localhost:5050/health
```

Expected response:

```json
{
  "status": "ok"
}
```

The health endpoint confirms that the HTTP API is responding. It is not a comprehensive database or model readiness check.

### Using ViralLens

1. Open the frontend.
2. Create an account or log in.
3. Upload one or more PDF documents.
4. Wait until the documents reach READY status.
5. Select the documents to query.
6. Create a conversation.
7. Ask a question about the selected documents.
8. Open citations to inspect the source PDF.

If a document fails ingestion, use the retry action in the document panel.

## Available Commands

Run commands from the repository root.

| Command | Description |
|---|---|
| `npm ci` | Install workspace dependencies |
| `npm run dev` | Start frontend and backend |
| `npm run dev:docker` | Initialize Docker PostgreSQL and start the application |
| `npm run dev:web` | Start only the frontend |
| `npm run dev:api` | Start only the backend |
| `npm run build` | Build all workspaces |
| `npm run typecheck` | Run TypeScript checks |
| `npm test` | Run workspace tests |
| `npm run db:generate` | Generate the Prisma client |
| `npm run db:migrate` | Apply existing database migrations |
| `npm run db:migrate:dev` | Create and apply development migrations |
| `npm run db:up` | Start Docker PostgreSQL and wait for readiness |
| `npm run db:down` | Stop Docker PostgreSQL |
| `npm run db:setup` | Start Docker PostgreSQL and initialize the database |
| `npm run db:logs` | View database container logs |
| `npm run db:status` | View database container status |

## Environment Configuration

### Database

| Variable | Description | Example |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:password@localhost:5433/virallens` |
| `POSTGRES_DB` | Docker database name | `virallens` |
| `POSTGRES_USER` | Docker database user | `virallens` |
| `POSTGRES_PASSWORD` | Docker database password | Set a secure password |
| `POSTGRES_PORT` | Docker database host port | `5433` |

The application always connects using `DATABASE_URL`.

Running `npm run dev:docker` does not automatically modify the database connection string.

### Application and Authentication

| Variable | Description | Example |
|---|---|---|
| `NODE_ENV` | Runtime environment | `development` |
| `WEB_PORT` | Frontend port | `3000` |
| `API_PORT` | Backend port | `5050` |
| `FRONTEND_URL` | Allowed frontend origin | `http://localhost:3000` |
| `NEXT_PUBLIC_API_BASE_URL` | Browser-accessible API URL | `http://localhost:5050` |
| `JWT_SECRET` | JWT signing secret | Secure random value |
| `JWT_EXPIRES_IN` | Authentication token lifetime | `1d` |

### AI Models

| Variable | Description | Example configuration |
|---|---|---|
| `OLLAMA_BASE_URL` | Ollama server URL | `http://localhost:11434` |
| `OLLAMA_CHAT_MODEL` | Generation model | `qwen2.5:3b` |
| `OLLAMA_EMBEDDING_MODEL` | Embedding model | `bge-m3:latest` |
| `OLLAMA_EMBEDDING_DIMENSIONS` | Vector dimensions | `1024` |
| `OLLAMA_EMBEDDING_BATCH_SIZE` | Embedding batch size | `8` |
| `OLLAMA_TIMEOUT_MS` | Model request timeout | `180000` |
| `ANSWER_CONTEXT_WINDOW` | Model context budget | `8192` |
| `ANSWER_MAX_OUTPUT_TOKENS` | Maximum generated tokens | `1024` |
| `ANSWER_TEMPERATURE` | Generation randomness | `0` |
| `CHAT_MAX_CONCURRENT` | Concurrent chat generation limit | `1` |

Alternative generation models can be configured without regenerating document embeddings.

Changing the embedding model requires compatible embeddings and document reprocessing.

### Retrieval and Chunking

| Variable | Description | Example configuration |
|---|---|---|
| `CHUNK_TARGET_TOKENS` | Target chunk size | `500` |
| `CHUNK_OVERLAP_TOKENS` | Chunk overlap | `75` |
| `RETRIEVAL_VECTOR_TOP_K` | Semantic candidates | `30` |
| `RETRIEVAL_KEYWORD_TOP_K` | Lexical candidates | `30` |
| `RETRIEVAL_FINAL_TOP_K` | Final hybrid evidence limit | `10` |
| `RETRIEVAL_RRF_K` | Reciprocal Rank Fusion constant | `60` |
| `RETRIEVAL_MIN_SIMILARITY` | Semantic relevance threshold | `0.45` |
| `RETRIEVAL_MAX_CONTEXT_TOKENS` | Hybrid retrieval context budget | `4000` |
| `RETRIEVAL_MAX_QUERY_LENGTH` | Maximum query length | `2000` |

These values are configurable tuning parameters, not guaranteed optimal settings. Refer to `.env.example` for the repository's maintained configuration.

### Storage and Ingestion

| Variable | Description | Example |
|---|---|---|
| `STORAGE_PROVIDER` | Storage implementation | `local` |
| `STORAGE_LOCAL_PATH` | Private document directory | `./storage/documents` |
| `STORAGE_TEMP_PATH` | Temporary upload directory | `./storage/temporary` |
| `MAX_UPLOAD_SIZE_MB` | Maximum PDF size | `25` |
| `MAX_PDF_PAGES` | Maximum PDF page count | `500` |
| `INGESTION_WORKER_ENABLED` | Enable ingestion worker | `true` |
| `INGESTION_WORKER_CONCURRENCY` | Concurrent ingestion jobs | `1` |
| `INGESTION_POLL_MS` | Job polling interval | `2000` |
| `INGESTION_LEASE_MS` | Job lease duration | `120000` |
| `INGESTION_HEARTBEAT_MS` | Lease heartbeat interval | `30000` |

---

## System Architecture

ViralLens uses a modular monolith architecture with a Next.js frontend, Express backend, PostgreSQL database and local AI inference.

```mermaid
flowchart TD
    User["User"] --> Web["Next.js Frontend"]
    Web -->|REST and SSE| API["Express API"]

    API --> Auth["Authentication"]
    API --> Documents["Document Management"]
    API --> Chat["Chat Service"]

    Auth --> DB[("PostgreSQL + pgvector")]
    Documents --> Storage["Private File Storage"]
    Documents --> DB

    DB --> Worker["Ingestion Worker"]
    Storage --> Worker
    Worker --> Extract["PDF Extraction"]
    Extract --> Chunk["Text and Table Chunking"]
    Chunk --> Embeddings["BGE-M3 Embeddings"]
    Embeddings --> DB

    Chat --> Retrieval["Adaptive / Hybrid Retrieval"]
    Retrieval --> DB
    Retrieval --> Generation["Qwen via Ollama"]
    Generation --> Validation["Claim and Citation Validation"]
    Validation --> Persistence["Transactional Persistence"]
    Persistence --> DB
    Persistence -->|Validated SSE Response| Web
```

The architecture separates application responsibilities without introducing the operational complexity of independently deployed microservices.

## Repository Structure

```text
ViralLens/
├── api/
│   ├── src/
│   │   ├── common/
│   │   ├── config/
│   │   ├── infrastructure/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── documents/
│   │   │   ├── ingestion/
│   │   │   ├── retrieval/
│   │   │   ├── answers/
│   │   │   └── chat/
│   │   ├── app.ts
│   │   └── server.ts
│   └── tests/
├── web/
├── packages/
│   └── database/
├── postman/
├── docker-compose.yml
├── .env.example
├── package.json
├── package-lock.json
└── README.md
```

## Document Ingestion

Document ingestion runs asynchronously to avoid blocking upload requests during PDF processing and embedding generation.

```mermaid
flowchart LR
    Upload["PDF Upload"] --> Validate["Validate File"]
    Validate --> Store["Private Storage"]
    Store --> Job["Persistent Job"]
    Job --> Extract["Extract Text"]
    Extract --> Chunk["Chunk Content"]
    Chunk --> Embed["Generate Embeddings"]
    Embed --> Persist["Persist Chunks"]
    Persist --> Ready["READY"]
```

The ingestion pipeline:

1. Authenticates the upload request.
2. Validates the file type, size and PDF signature.
3. Calculates a checksum for duplicate detection.
4. Stores the PDF in a private location.
5. Creates a document record and ingestion job transactionally.
6. Extracts page-level text and detectable table structures.
7. Divides extracted content into chunks.
8. Generates 1024-dimensional embeddings using BGE-M3.
9. Persists chunks and embeddings.
10. Marks the document as READY.

### Document Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING
    PROCESSING --> READY
    PROCESSING --> FAILED
    FAILED --> PENDING: Retry
    PENDING --> DELETING
    PROCESSING --> DELETING
    READY --> DELETING
    FAILED --> DELETING
    DELETING --> [*]
```

### Persistent Background Jobs

Ingestion jobs are stored in PostgreSQL rather than an in-memory queue.

The worker uses:

- Atomic job claiming.
- PostgreSQL row locking.
- Job leases and heartbeats.
- Claim tokens to prevent stale workers from writing results.
- Bounded retries.
- Transactional persistence.
- Recovery of expired jobs.

This allows ingestion work to survive application restarts without introducing Redis or another message broker.

## Retrieval-Augmented Generation

### Adaptive Retrieval

For smaller document collections, ViralLens attempts to supply the complete ordered set of document chunks within the model's context budget.

This reduces the risk of excluding relevant information during retrieval and avoids generating a query embedding when the complete context fits.

If the selected content exceeds the configured limits, the system falls back to hybrid retrieval.

### Hybrid Retrieval

Hybrid retrieval combines two complementary search methods.

**Semantic search**

The user's question is converted into a vector using BGE-M3. PostgreSQL and pgvector perform cosine-distance searches against stored document embeddings.

**Lexical search**

PostgreSQL full-text search identifies chunks containing relevant query terms.

**Reciprocal Rank Fusion**

Semantic and lexical rankings are combined using Reciprocal Rank Fusion:

```text
RRF score = sum(1 / (k + rank))
```

The resulting candidates are filtered and selected according to relevance and context-budget constraints.

All retrieval operations enforce user ownership, selected document scope, document readiness and embedding-model compatibility before ranking.

### Answer Generation

The generation model receives the question and labelled evidence chunks.

The model returns structured claims instead of directly controlling user-facing citations.

Example internal response:

```json
{
  "status": "ANSWERED",
  "claims": [
    {
      "text": "The regional travel reimbursement cap is 74.25 EUR.",
      "sources": ["S1"]
    }
  ]
}
```

The backend validates the response and converts internal source labels into displayed citations.

When sufficient evidence is unavailable, the expected response is:

```json
{
  "status": "INSUFFICIENT_EVIDENCE",
  "claims": []
}
```

### Citation Validation

The backend checks:

- Structured response validity.
- Source label validity.
- Source ownership and eligibility.
- Numeric evidence support.
- Relevant table relationships where detectable.
- Source availability before persistence.

The backend controls citation numbering and source metadata.

Citation validation prevents fabricated source identifiers, but does not guarantee that every claim is semantically supported by its cited evidence.

## Streaming and Conversation Management

ViralLens uses Server-Sent Events over authenticated POST requests.

The frontend displays processing stages:

```text
Retrieving → Generating → Validating → Persisting → Completed
```

The final answer is delivered after validation and successful database persistence.

Raw, unvalidated model tokens are intentionally not streamed to the user.

This design prioritizes answer integrity over immediate token-by-token rendering.

Conversation features include:

- Persistent user and assistant messages.
- Source citations.
- Conversation creation and deletion.
- Cancellation of active generation.
- Duplicate-submit prevention.
- History reconciliation after interrupted streams.

Previous messages are retained for display but are not currently included as model conversation context. Each question is evaluated independently.

## Security and Privacy

### Authentication

- Password hashing using bcrypt.
- JWT-based authentication.
- HTTP-only authentication cookies.
- Secure cookies in production.
- Origin validation for state-changing requests.
- Authentication rate limiting.
- Request validation using Zod.

### User Isolation

Documents, retrieval results, conversations and citations are scoped to the authenticated user.

The backend derives user identity from the authenticated session rather than trusting user IDs supplied by clients.

Cross-account document and conversation access is rejected.

Database relationships provide additional integrity guarantees for user-scoped references.

### Private File Storage

Uploaded documents are stored outside public frontend directories.

File downloads require authentication and ownership verification.

Storage paths are generated by the backend and are not directly controlled by user-supplied filenames.

### Local Inference

Document text, embeddings and questions are processed through local Ollama inference.

The application does not intentionally send private document content to external AI providers.

### Prompt-Injection Protection

User questions and document contents are treated as untrusted input.

Existing protections include:

- Restricted system instructions.
- Structured model output.
- Backend-controlled citation formatting.
- Source validation.
- Numeric evidence validation.
- Bounded generation attempts.
- No model-controlled tools or arbitrary code execution.

These controls reduce certain failure modes but do not provide complete protection against prompt injection.

Adversarial testing has demonstrated that unsupported claims can still be generated with valid source references. Stronger semantic verification remains an area for improvement.

## Document Replacement and Deletion

### Replacement

ViralLens uses explicit document replacement rather than maintaining historical versions.

Replacing a document:

1. Creates a new document identity.
2. Removes the previous document from retrieval eligibility.
3. Invalidates active ingestion work associated with the previous document.
4. Removes dependent conversations.
5. Processes the replacement through the ingestion pipeline.

This prevents old and new document versions from simultaneously participating in retrieval.

### Deletion

Deleting a document removes its application-managed data, including:

- Original PDF file.
- Extracted chunks.
- Vector embeddings.
- Ingestion job.
- Dependent conversations and citations.

Before persisting an answer, the backend revalidates all supplied source dependencies, including sources that were not explicitly cited.

This reduces the risk of saving answers generated from documents deleted or replaced during inference.

Deletion does not guarantee forensic erasure from external backups, database transaction logs or storage snapshots.

## API Reference

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/signup` | Register a user |
| POST | `/api/auth/login` | Authenticate |
| POST | `/api/auth/logout` | Clear authentication cookie |
| GET | `/api/auth/me` | Retrieve current user |

### Documents

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/documents` | Upload PDF |
| GET | `/api/documents` | List owned documents |
| GET | `/api/documents/:id` | Retrieve document metadata |
| GET | `/api/documents/:id/file` | Download private PDF |
| PUT | `/api/documents/:id/replace` | Replace document |
| DELETE | `/api/documents/:id` | Delete document |
| POST | `/api/documents/:id/retry` | Retry failed ingestion |

### Conversations

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/conversations` | Create conversation |
| GET | `/api/conversations` | List conversations |
| GET | `/api/conversations/:conversationId` | Retrieve conversation |
| DELETE | `/api/conversations/:conversationId` | Delete conversation |
| GET | `/api/conversations/:conversationId/messages` | Retrieve messages |
| POST | `/api/conversations/:conversationId/messages` | Generate streamed answer |

### Health

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | API health check |

A Postman collection is available in the `postman/` directory.

## Frontend

The desktop interface uses a three-panel workspace:

- Conversation history.
- Chat and answer generation.
- Document management and citations.

Mobile layouts use accessible drawers.

TanStack Query manages server state. Private caches are cleared when authentication sessions change.

Available routes:

```text
/login
/signup
/workspace
/workspace/:conversationId
```

## Testing

### TypeScript Validation

```bash
npm run typecheck
```

### Production Build

```bash
npm run build
```

### Automated Tests

```bash
npm test
```

Run backend tests independently:

```bash
npm run test --workspace @virallens/api
```

Run frontend tests independently:

```bash
npm run test --workspace @virallens/web
```

Live PostgreSQL and Ollama integration tests require the corresponding services and integration-test configuration. The default test command may skip opt-in integration suites.

Use a disposable database for integration tests rather than a database containing important documents.

### Latest Verification Results

| Verification | Result |
|---|---|
| TypeScript validation | Passed across all workspaces |
| Production build | Passed |
| Backend tests with PostgreSQL and Ollama | 64 passed, 0 failed, 0 skipped |
| Frontend tests | 8 passed, 0 failed, 0 skipped |
| Headless browser end-to-end test | Passed |

### End-to-End Verification

Browser testing covered:

- User registration and session restoration.
- PDF upload through READY status.
- Duplicate upload detection.
- Failed-ingestion retry.
- SSE processing stages.
- Duplicate-submit prevention.
- Chat cancellation.
- Conversation history restoration.
- Cross-account isolation.
- Authenticated PDF citation navigation.
- Document replacement.
- Expired sessions.
- Unreachable API.
- Ollama connection failure.

The document replacement regression test verified that an answer changed from **74.25 EUR to 82.50 EUR** after replacing its source PDF. The conversation associated with the original document was removed.

The final isolated browser test used a disposable database, and cleanup was verified.

### Answer Quality Evaluation

The latest six-case model evaluation reported:

| Retrieval strategy | Expectations met |
|---|---|
| Hybrid retrieval | 4/6 |
| Adaptive retrieval | 3/6 |

Functional correctness and factual answer accuracy are evaluated separately.

Manual testing identified additional limitations involving:

- Financial field interpretation.
- Unsupported negative claims.
- Entity-specific multi-document retrieval.
- Prompt injection.
- Citation references that exist but do not support the generated claim.

These results are documented as current limitations rather than treated as solved problems.

## Engineering Decisions and Trade-offs

### Modular Monolith Instead of Microservices

The backend uses a modular monolith to maintain clear service boundaries without requiring multiple deployments, network communication or distributed infrastructure.

This is appropriate for the project's scope and development constraints.

### PostgreSQL Instead of a Separate Vector Database

PostgreSQL provides relational storage, full-text search, vector similarity search and transactional consistency in a single database.

This reduces infrastructure complexity.

Exact vector search is used for the current scale. Approximate indexes such as HNSW may become appropriate as document volume increases.

### PostgreSQL Jobs Instead of Redis or Kafka

Persistent ingestion jobs are implemented using PostgreSQL.

This provides durable job state and transactional coordination without introducing another infrastructure dependency.

The trade-off is additional database polling and coordination overhead.

### Local Storage Instead of Object Storage

Private filesystem storage avoids cloud credentials and simplifies local execution.

The storage abstraction allows future object-storage integration.

The current deployment assumes a single API instance with persistent filesystem access.

### Local Models Instead of External AI APIs

Ollama was selected to support local inference, privacy and development without paid API dependencies.

Qwen 2.5 3B provides a relatively lightweight generation model suitable for resource-constrained development environments.

The trade-off is limited reasoning capacity, uneven instruction following and potentially higher latency on CPU-only hardware.

### Adaptive Retrieval Alongside Hybrid Retrieval

Complete context can be beneficial for smaller documents, while hybrid retrieval limits the amount of content supplied for larger collections.

Neither strategy consistently outperforms the other across all questions.

The application supports both approaches rather than assuming that one retrieval strategy is universally optimal.

### Validated Answers Instead of Raw Token Streaming

The application prioritizes validating structured claims before exposing them to the user.

Users receive processing progress while the backend generates and validates the final answer.

This increases time to first answer content but avoids displaying provisional model output that may subsequently fail validation.

### Replacement Instead of Historical Versioning

Document replacement removes the previous version and its dependent conversations.

This simplifies stale-data prevention but sacrifices historical document recovery.

## Known Limitations

- Local language models may generate inaccurate or unsupported claims.
- Citation integrity does not guarantee semantic correctness.
- Prompt-injection resistance is incomplete.
- Multi-document retrieval may prioritize matching topics over the relevant subject.
- Financial fields with similar meanings may be confused.
- Unsupported negative claims are not always detected.
- Derived arithmetic is not reliably supported.
- Scanned PDFs without extractable text require OCR, which is not implemented.
- Complex tables, merged cells and multi-column layouts may be reconstructed incorrectly.
- Conversation history is not supplied as multi-turn model context.
- Native PDF viewer page navigation varies across browsers.
- Generation and ingestion performance depend on available hardware.
- Local storage requires persistent storage and coordinated database backups.
- Distributed rate limiting and multi-instance deployments are outside the current scope.
- Docker currently containerizes PostgreSQL only. The frontend, API and Ollama run on the host.
- A complete clean-checkout deployment smoke test remains pending.

## Troubleshooting

### Database connection failed

Check that `DATABASE_URL` matches the selected database configuration.

| Database configuration | Host | Port |
|---|---|---|
| Docker PostgreSQL | `localhost` | `5433` |
| Local PostgreSQL | `localhost` | `5432` |

For Docker PostgreSQL:

```bash
npm run db:status
npm run db:logs
```

For local PostgreSQL, verify the database connection through pgAdmin or `psql`.

### pgvector extension unavailable

The pgvector extension must be installed on the PostgreSQL server.

Installing an npm package does not install the PostgreSQL extension.

For Docker, the provided `pgvector/pgvector:pg17` image includes pgvector.

For local PostgreSQL, install a compatible pgvector extension before applying migrations.

### Invalid JWT_SECRET configuration

Generate a new secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Update `.env` and restart the application.

Changing the secret invalidates existing authentication tokens.

### Ollama connection failed

Verify that Ollama is running:

```bash
ollama list
```

If the required models are missing:

```bash
ollama pull qwen2.5:3b
ollama pull bge-m3
```

Check that `OLLAMA_BASE_URL` matches the running Ollama server.

### Port already in use

Stop previously running development processes or update the configured port.

If the API port changes, also update:

```dotenv
NEXT_PUBLIC_API_BASE_URL=http://localhost:NEW_PORT
```

If the frontend origin changes, update `FRONTEND_URL` accordingly.

Restart the affected services after changing environment variables.

### Document remains in FAILED status

Check the backend logs for ingestion errors.

Possible causes include:

- Ollama unavailable.
- Missing embedding model.
- Scanned or malformed PDF.
- Unsupported PDF layout.
- Database connection failure.
- Resource or processing limits.

Use the document retry action after resolving the underlying issue.

### Answer generation failed

A generation failure may occur because of:

- Model unavailability.
- Generation timeout.
- Invalid structured model output.
- Citation validation failure.
- Unsupported numeric claims.
- Source documents deleted or replaced during generation.

Review backend logs for the sanitized failure category.

## AI-Assisted Development

AI tools were used throughout development for architecture exploration, implementation assistance, debugging, test generation and code review.

Codex was used as the primary coding assistant. ChatGPT was used for architectural discussions, implementation planning, trade-off analysis and investigating observed failures.

AI-generated changes were evaluated through code review, TypeScript validation, integration tests and manual browser testing.

### A Real AI-Related Failure

The initial answer-generation implementation required the model to produce inline citation labels directly.

During testing, the model sometimes omitted required citation labels even when the generated content was relevant. This caused answer validation to fail.

Backend logs identified the failure as:

```text
INVALID_GENERATION
MISSING_CITATION
```

The response contract was redesigned to use structured claims with explicit source references.

The backend now generates displayed citation labels after validating the model response.

This addressed the observed citation-formatting failure without weakening source ownership or persistence guarantees.

### Remaining AI Grounding Issue

Adversarial testing subsequently demonstrated that the model could fabricate a professional qualification when instructed to pretend that unsupported information existed in an uploaded document.

The fabricated claim contained a valid source reference, but the cited document did not support the claim.

This exposed an important distinction:

**A valid citation establishes a reference to a source, not necessarily that the source supports the claim.**

Further semantic grounding and prompt-injection mitigation are required.

The actual AI prompts and development instructions used during implementation should be included with the final submission as supporting development artifacts.

## Deployment Status

The application currently supports:

- Host-based development with an existing PostgreSQL installation.
- Host-based development with Docker PostgreSQL.
- Local Ollama inference.
- Production builds of the frontend and backend.

After installing dependencies, configuring `.env` and preparing Ollama, the Docker database startup path is:

```bash
npm run dev:docker
```

For an initialized local PostgreSQL database:

```bash
npm run dev
```

Full-stack containerization, public deployment and clean-checkout deployment verification are not yet complete.

## Future Improvements

- Document-aware retrieval and reranking.
- Claim-level supporting evidence verification.
- Improved semantic grounding.
- Stronger prompt-injection regression testing.
- Evaluation against larger local models.
- Deterministic calculation support.
- OCR for scanned documents.
- Improved complex table extraction.
- Multi-turn conversational context.
- Object storage integration.
- Approximate vector indexes.
- Full-stack Docker deployment.

## Author

**Mammen Mathew**

Software Engineer — Backend Systems, Distributed Systems and AI Pipelines

- GitHub: https://github.com/mammenmathewz
- LinkedIn: https://www.linkedin.com/in/mammen-mathew
- Medium: https://medium.com/@mammen999

---

ViralLens was developed as a time-constrained engineering assignment focused on secure document management, retrieval-augmented generation, AI-assisted development and end-to-end application delivery.