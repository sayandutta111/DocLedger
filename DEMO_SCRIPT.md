# 2-Minute Demo Video Script

## Part 1: Product Walkthrough (~75 seconds)
1. **Sign up & Privacy**: Register a new account at `http://localhost:3000/register` and highlight that every upload, vector, and chat thread is isolated to your account.
2. **Table-heavy PDF + Unfamiliar Document**: Drag & drop a multi-page PDF containing tables (and/or a CSV/DOCX).
   - Point out the extracted table count badge (`tbl`) and click **Brief** to show the auto-generated summary, topics, entities, and clickable starter questions.
   - Click **Inspect** to show the reconstructed Markdown tables in the right-hand Source Inspector.
3. **Grounded Answer + Citation Verification**: Ask a specific question referencing a number inside a table.
   - Show the **Verified Grounded** badge, rendered table in the answer, inline `[1]` citation pill, and click `[1]` to open the **Source Inspector** showing the exact passage plus preceding/following context.
4. **Abstention Gate**: Ask a question not present in the uploaded documents (e.g., *"What is our office Wi-Fi password?"*) and show the **Abstained — Insufficient Evidence** badge refusing to hallucinate.
5. **Versioning**: Upload a modified version of the same file (via **New ver** or re-uploading the same filename), open **Version History** (`v2 active`, `v1 superseded`), and ask the same question again to prove the answer updates and never leaks `v1`.
6. **Hard Deletion**: Click the trash icon, confirm **Permanently Delete**, and show the deletion receipt (`files, versions, chunks & vectors purged`) plus redacted citation in past chat history.

## Part 2: The One Decision I'd Defend Hardest (~45 seconds)
> **Replacing free-form LLM streaming with a Two-Stage Grounding & Verification Gate (Retrieval Threshold + Structured JSON Citation Check).**
>
> Early users told us *"a wrong answer is worse than no answer."* Most RAG demos stream raw prose tokens directly to the UI — which means if the model hallucinates a number or invents `[3]`, the user sees it before anything can stop it. Instead, we enforce: (1) hybrid vector + FTS5 RRF retrieval with a confidence floor that abstains before even calling the LLM on weak matches, and (2) structured JSON output where `RagService` verifies every `evidenceIndex` against the retrieved chunk map and forces `abstained` if zero citations verify. We trade ~1 second of token-by-token streaming UX for auditable, decision-grade reliability.
