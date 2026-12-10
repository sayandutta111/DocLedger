# DocLedger — Chat With Your Documents

A private, grounded, version-aware Retrieval-Augmented Generation (RAG) workspace built from scratch with **TypeScript**, **Next.js + Tailwind CSS**, **Express**, **SQLite (FTS5 + Float32 vector hybrid search)**, and the **Google Gemini API (`@google/genai`)**.

Designed around the six real-world trust problems surfaced by early users:
1. **Never guess ("A wrong answer is worse than no answer")**: Strict evidence-only generation using structured JSON output, verified citation IDs, and an explicit abstention gate (`grounded` / `partial` / `abstained`) plus a Source Inspector showing surrounding context.
2. **Strict privacy ("Nobody else should ever see my documents")**: `scrypt`-hashed credentials, `HttpOnly` JWT sessions, per-user disk storage (`data/uploads/<userId>/...`), and `WHERE user_id = ?` isolation across every table, FTS5 index, vector scan, and chat thread.
3. **Version safety ("No answers from old versions")**: Re-uploading a file (same filename or explicit **New ver** action) atomically supersedes the previous active version inside a SQLite transaction and purges superseded chunks from `chunks_fts` and retrieval.
4. **Table-heavy PDFs**: Geometric coordinate (`x, y`) PDF table reconstruction using `pdfjs-dist` that aligns sparse/empty cells into Markdown tables, plus header-repeating table chunking for PDF, DOCX, CSV, TSV, MD, and TXT.
5. **Unfamiliar documents ("Written by other people")**: Automatic Document Briefing generated on upload (document type, executive summary, key topics, key entities/metrics, and 3 clickable starter questions) plus a full parsed chunk/table inspector.
6. **True hard deletion ("When I delete something, I expect it to be gone")**: Deleting a document removes the physical file(s) on disk, deletes `documents`, `document_versions`, `chunks` (including embeddings), and `chunks_fts` rows, and redacts cached excerpts from historical `chat_messages.citations_json`.

---

## Quick Start (One Command)

### Prerequisites
- **Node.js `>= 22.13.0`** (uses Node's built-in `node:sqlite` with FTS5 — zero native C++ build tools or external database server required; tested on Node 24)
- A **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey)

### 1. Configure environment
```bash
cp .env.example .env
```
Open `.env` (or `.env.local`, which overrides `.env` and is also gitignored) and set your `GEMINI_API_KEY` (and change `JWT_SECRET` for any non-local deployment).

### 2. Install and run everything with one command
```bash
npm install
npm run dev
```
This starts both services concurrently:
- **Frontend (Next.js)**: http://localhost:3000
- **Backend (Express API)**: http://localhost:4000

### Production build & run
```bash
npm run build
npm run start
```

### Optional Docker Compose
```bash
docker compose up --build
```

### Run automated tests
```bash
npm test
```

---

## How It Works

```
Upload (PDF/DOCX/CSV/MD/TXT)
  │
  ├─► Geometric / Structural Parser (pdfjs-dist x/y clustering, mammoth HTML tables, RFC4180 CSV)
  │      └─► Reconstructs Markdown tables (preserving sparse columns) & section headings
  ├─► Structure-Preserving Chunker
  │      └─► Never splits tables mid-row; repeats Markdown headers on oversized table splits
  ├─► Gemini Embeddings (`gemini-embedding-001`, 768-d, RETRIEVAL_DOCUMENT) + Document Briefing (`gemini-3.8-flash`)
  └─► Atomic SQLite Transaction
         ├─► Supersedes prior active version(s) + deletes their `chunks_fts` rows
         └─► Persists `document_versions` (active), `chunks` + Float32 blobs, and `chunks_fts`

User Question
  │
  ├─► Scoped strictly to `user_id = ? AND status = 'active'` (+ optional `documentIds`)
  ├─► Hybrid Retrieval
  │      ├─► Dense Vector Cosine Similarity (`RETRIEVAL_QUERY`)
  │      ├─► SQLite FTS5 BM25 Keyword Match (sanitized safe token query)
  │      └─► Reciprocal Rank Fusion (RRF) + table-intent boost
  ├─► Retrieval Confidence Gate (abstains immediately if no relevant chunks match)
  └─► Grounded Generation (`gemini-3.8-flash`, temperature 0.0, JSON schema)
         ├─► Post-check strips invalid citation indices; forces `abstained` if 0 verified citations
         └─► UI renders Markdown tables, clickable `[N]` citations, and Source Inspector Drawer
```

---

## Key Decisions & Trade-Offs

| Decision | Choice Made | Why & Trade-off |
|---|---|---|
| **Database & Vector Store** | Built-in `node:sqlite` + FTS5 + Float32 `BLOB` embeddings | Zero-setup single-command local launch (`npm run dev`), transactional atomicity between metadata, FTS5, and vectors. Trade-off: per-user linear vector scan in Node works fast up to ~20k–50k chunks per user, but would need Qdrant/pgvector for multi-million-chunk tenants. |
| **Standalone `chunks_fts` vs `content=chunks`** | Standalone FTS5 virtual table keyed by `chunk_id` | External-content FTS5 tables rely on integer `rowid` synchronization and break easily on UUID deletes/updates. Explicit transactional inserts/deletes on `chunks_fts` make version supersession and hard deletion deterministic and testable. |
| **PDF Table Extraction** | `pdfjs-dist` x/y coordinate clustering into Markdown tables | Much faster and cheaper than sending every PDF page as an image to a VLM, and avoids `pdf-parse`'s column scrambling. Trade-off: scanned image-only PDFs without embedded text layers cannot be read (flagged clearly on upload). |
| **Structured JSON Output vs Raw Token Streaming** | Structured JSON (`responseJsonSchema`) with verified `evidenceIndex` + verbatim quotes | Guarantees machine-verifiable citation indices before displaying an answer; eliminates dangling `[99]` hallucinations. Trade-off: waits for full answer verification (~1–2s) rather than streaming unverified tokens mid-sentence. |
| **Frontend Proxy** | Next.js `rewrites` `/api/*` → Express | Keeps auth cookies first-party (`SameSite=Lax`) on `localhost:3000` with zero CORS/cookie friction during local or Docker evaluation. |

---

## What We Chose Not to Build in v1 (and Why)

- **OCR for Scanned PDFs**: Running Tesseract or multimodal per-page Gemini vision extraction on 100-page scans slows ingestion 10–30x and complicates cost predictability; v1 detects empty-text PDFs and tells the user clearly.
- **Team/Workspace Sharing & RBAC**: Early users emphasized strict privacy ("nobody else should ever see them"). Multi-user sharing adds ACL complexity; v1 enforces hard single-tenant isolation.
- **Background Job Queue (Redis/BullMQ)**: Synchronous upload processing avoids extra infrastructure so reviewers can run the whole stack with one command. For >50MB batch uploads, moving ingestion to a worker queue is the natural v2 step.
- **`.xlsx` Multi-sheet Binary Parsing**: CSV/TSV, PDF tables, and DOCX tables cover the core formats; adding `xlsx` sheet-by-sheet Markdown conversion is straightforward if needed.

---

## Biggest Product Risks

1. **Prompt Injection Inside Untrusted Documents**: Since half of users' documents were written by other people, malicious text inside a document could try to hijack system instructions. Mitigated by strict `systemInstruction` separation, `temperature: 0.0`, JSON schema enforcement, and post-generation citation validation — though adversarial document content remains an ongoing security boundary.
2. **Accurate Quote, Missing Nuance**: A model can quote an exception clause accurately while missing a superseding proviso two paragraphs later. Mitigated in the UI via the **Source Inspector Drawer**, which always displays the preceding and following chunks around every cited passage.
3. **Complex PDF Layouts**: Multi-page merged-cell financial tables or rotated landscape pages can still split columns imperfectly. Mitigated by allowing users to click **Inspect** on any document to verify exact extracted tables.
4. **Vector Scan Latency at Scale**: In-process cosine similarity over SQLite BLOBs scales cleanly for personal workspaces (hundreds of documents) but would need HNSW/pgvector indexing for enterprise-scale libraries.
