# AI Development Setup (`CLAUDE.md`)

This document captures the engineering guidelines, rules, prompts, and real-world bug catches used while building **DocLedger** with AI assistance.

## Project Rules & Architectural Invariants

1. **TypeScript Strictness**: TypeScript throughout (`packages/shared`, `apps/api`, `apps/web`) with `strict: true`. Shared DTOs and Zod schemas live in `@virallens/shared`.
2. **Current Gemini SDK Only**: Use `@google/genai` (never deprecated `@google/generative-ai`) with `gemini-3.8-flash` for generation/briefing and `gemini-embedding-001` (`outputDimensionality: 768`, `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`). Never use deprecated `gemini-1.5-*` or `gemini-2.0-*` models.
3. **Tenant Isolation Invariant**: Every query on `documents`, `document_versions`, `chunks`, `chunks_fts`, `chat_threads`, and `chat_messages` MUST include `user_id = ?`. Never expose cross-tenant existence (`404` on unowned IDs).
4. **Active-Version-Only Retrieval**: Retrieval MUST filter `dv.status = 'active'`. On new version upload, prior active versions flip to `'superseded'` and their `chunks_fts` entries are deleted inside the same SQLite transaction.
5. **Hard Deletion Invariant**: `DELETE /api/documents/:id` must remove physical files under `data/uploads/`, delete all DB rows (`chunks_fts`, `chunks`, `document_versions`, `documents`), and redact excerpts from `chat_messages.citations_json`.
6. **Zero Unverified Citations**: `RagService` must strip any citation whose `evidenceIndex` is not in the retrieved evidence set, and force `groundingStatus = 'abstained'` if a non-abstained answer has zero verified citations.
7. **Automated Verification**: Every core trust claim (PDF table extraction, multi-tenant isolation, hard deletion, versioning, abstention) must have automated tests in `apps/api/src/__tests__/`.

---

## Core Prompts Used

### 1. System Prompt for Grounded Q&A (`apps/api/src/services/geminiService.ts`)
- Enforces `temperature: 0.0` and structured JSON schema (`groundingStatus`, `answer`, `abstentionReason`, `citations[]`).
- Instructs the model: *"A wrong answer is worse than no answer. Answer ONLY using facts explicitly stated in `[EVIDENCE N]` blocks. Every factual claim MUST include `[N]` and a verbatim quote. If missing, return `groundingStatus: "abstained"`."*

### 2. Document Briefing Prompt (`apps/api/src/services/geminiService.ts`)
- Generates structured JSON (`docType`, `summary`, `keyTopics`, `keyEntities`, `suggestedQuestions`) from the parsed excerpt so users immediately understand documents written by others.

---

## One Place the AI Was Wrong — and How We Caught It

### Incident: `next/font/google` Breaking Production Builds in Sandboxed / Offline Environments
- **What happened**: During the Next.js layout scaffolding (`apps/web/src/app/layout.tsx`), the initial implementation imported `Inter` and `JetBrains_Mono` from `next/font/google`.
- **How we caught it**: Running `npm run build` in an environment without outbound access to `fonts.googleapis.com` caused Next.js webpack compilation to fail after 3 retries (`Error: getaddrinfo ENOTFOUND fonts.googleapis.com`).
- **Why it mattered**: A take-home deliverable built for "one command that starts everything" (including Docker builds or offline evaluation) must not fail builds because of a third-party font CDN lookup.
- **Fix**: Replaced `next/font/google` with a clean system font stack in `apps/web/src/app/globals.css` and `layout.tsx`, then re-ran `npm run build` and verified all static/app routes compiled offline cleanly.

### Additional Catches During Verification
- **`pdfjs-dist` v5 Option Type Drift**: `isEvalSupported` was passed to `pdfjs.getDocument(...)` from older v3/v4 memory, caught immediately by `tsc --noEmit` (`TS2353`) and removed for v5 compatibility.
- **Standalone FTS5 vs External Content Table**: Avoided SQLite `content=chunks` external-content FTS5 tables because `rowid` sync triggers frequently corrupt when deleting UUID-keyed rows; opted for standalone `chunks_fts` managed inside `withTransaction(...)` and verified with `isolation-and-deletion.test.ts` and `versioning.test.ts`.
