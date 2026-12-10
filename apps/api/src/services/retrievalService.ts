import type { AppDatabase } from '../db';
import { decodeEmbedding } from '../db';
import type { AiProvider, RetrievedEvidence } from './geminiService';

interface ChunkRow {
  chunk_id: string;
  document_id: string;
  document_version_id: string;
  document_title: string;
  version_number: number;
  page_start: number;
  page_end: number;
  section_title: string | null;
  is_table: number;
  content: string;
  embedding: Uint8Array | Buffer | null;
}

export function cosineSimilarityNormalized(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export function buildSafeFtsQuery(question: string): string | null {
  const stopWords = new Set([
    'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
    'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had',
    'her', 'was', 'one', 'our', 'out', 'has', 'have', 'been', 'from', 'that',
    'this', 'with', 'they', 'will', 'would', 'there', 'their', 'about',
    'does', 'into', 'than', 'them', 'then', 'some', 'could', 'other', 'tell',
    'does', 'say', 'many', 'much', 'any', 'did',
  ]);

  const tokens = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  const unique = Array.from(new Set(tokens)).slice(0, 12);
  if (unique.length === 0) return null;
  return unique.map((t) => `"${t}"`).join(' OR ');
}

function hasTableIntent(question: string): boolean {
  return /\b(table|row|column|fee|rate|price|pricing|cost|tier|limit|schedule|total|amount|percent|salary|hours|days|quota|budget|comparison)\b|[%$€£]/i.test(
    question,
  );
}

export class RetrievalService {
  constructor(
    private readonly db: AppDatabase,
    private readonly ai: AiProvider,
  ) {}

  async retrieve(params: {
    userId: string;
    question: string;
    documentIds?: string[] | null;
    limit?: number;
  }): Promise<{
    evidence: RetrievedEvidence[];
    hasAnyActiveDocs: boolean;
    topVectorScore: number;
    ftsHitCount: number;
  }> {
    const limit = params.limit ?? 8;
    const docFilterIds = params.documentIds && params.documentIds.length > 0 ? params.documentIds : null;

    // 1. Fetch active chunks strictly scoped to userId + active document_versions
    const placeholders = docFilterIds ? docFilterIds.map(() => '?').join(',') : '';
    const scopeSql = docFilterIds ? `AND d.id IN (${placeholders})` : '';
    const scopeArgs: string[] = docFilterIds ? [params.userId, ...docFilterIds] : [params.userId];

    const activeChunks = this.db
      .prepare(
        `SELECT
           c.id AS chunk_id,
           c.document_id,
           c.document_version_id,
           d.title AS document_title,
           dv.version_number,
           c.page_start,
           c.page_end,
           c.section_title,
           c.is_table,
           c.content,
           c.embedding
         FROM chunks c
         JOIN document_versions dv ON dv.id = c.document_version_id
         JOIN documents d ON d.id = c.document_id
         WHERE c.user_id = ?
           AND dv.user_id = ?
           AND d.user_id = ?
           AND dv.status = 'active'
           ${scopeSql}`,
      )
      .all(params.userId, params.userId, ...scopeArgs) as unknown as ChunkRow[];

    if (activeChunks.length === 0) {
      return { evidence: [], hasAnyActiveDocs: false, topVectorScore: 0, ftsHitCount: 0 };
    }

    const chunkMap = new Map<string, ChunkRow>();
    for (const row of activeChunks) {
      chunkMap.set(row.chunk_id, row);
    }

    // 2. Vector similarity ranking (if query embedding is available)
    const vectorRanked: Array<{ chunkId: string; sim: number }> = [];
    let queryEmbedding: number[] = [];
    if (this.ai.isConfigured()) {
      try {
        queryEmbedding = await this.ai.embedQuery(params.question);
      } catch {
        queryEmbedding = [];
      }
    }

    if (queryEmbedding.length > 0) {
      for (const row of activeChunks) {
        const vec = decodeEmbedding(row.embedding);
        if (!vec || vec.length !== queryEmbedding.length) continue;
        const sim = cosineSimilarityNormalized(queryEmbedding, vec);
        if (sim >= 0.28) {
          vectorRanked.push({ chunkId: row.chunk_id, sim });
        }
      }
      vectorRanked.sort((a, b) => b.sim - a.sim);
    }
    const topVectorRanked = vectorRanked.slice(0, 20);
    const topVectorScore = topVectorRanked[0]?.sim ?? 0;

    // 3. FTS5 BM25 keyword ranking (also strictly scoped to user_id + active chunks)
    const ftsQuery = buildSafeFtsQuery(params.question);
    const ftsRanked: Array<{ chunkId: string; bm25: number }> = [];
    if (ftsQuery) {
      try {
        const ftsRows = this.db
          .prepare(
            `SELECT f.chunk_id, bm25(chunks_fts) AS rank
             FROM chunks_fts f
             JOIN document_versions dv ON dv.id = f.document_version_id
             WHERE chunks_fts MATCH ?
               AND f.user_id = ?
               AND dv.status = 'active'
             ORDER BY rank ASC
             LIMIT 25`,
          )
          .all(ftsQuery, params.userId) as Array<{ chunk_id: string; rank: number }>;

        for (const r of ftsRows) {
          if (chunkMap.has(r.chunk_id)) {
            ftsRanked.push({ chunkId: r.chunk_id, bm25: r.rank });
          }
        }
      } catch {
        // Ignore FTS edge query errors gracefully
      }
    }

    // 4. Reciprocal Rank Fusion (RRF)
    const rrfScores = new Map<string, number>();
    const vecSimMap = new Map<string, number>();
    const RRF_K = 60;

    topVectorRanked.forEach((item, idx) => {
      vecSimMap.set(item.chunkId, item.sim);
      rrfScores.set(item.chunkId, (rrfScores.get(item.chunkId) ?? 0) + 1 / (RRF_K + idx + 1));
    });

    ftsRanked.forEach((item, idx) => {
      rrfScores.set(item.chunkId, (rrfScores.get(item.chunkId) ?? 0) + 1 / (RRF_K + idx + 1));
    });

    const tableIntent = hasTableIntent(params.question);
    if (tableIntent) {
      for (const [chunkId, score] of rrfScores.entries()) {
        const row = chunkMap.get(chunkId);
        if (row && row.is_table === 1) {
          rrfScores.set(chunkId, score + 0.0025);
        }
      }
    }

    // Retrieval gate: if neither dense vector nor FTS5 found anything meaningful, abstain immediately
    if (rrfScores.size === 0 || (ftsRanked.length === 0 && topVectorScore < 0.34)) {
      return {
        evidence: [],
        hasAnyActiveDocs: true,
        topVectorScore,
        ftsHitCount: ftsRanked.length,
      };
    }

    const sortedIds = Array.from(rrfScores.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id);

    // Diversity cap across documents when searching multiple documents
    const docCounts = new Map<string, number>();
    const selectedIds: string[] = [];
    const maxPerDoc = docFilterIds && docFilterIds.length === 1 ? limit : 4;

    for (const id of sortedIds) {
      const row = chunkMap.get(id);
      if (!row) continue;
      const count = docCounts.get(row.document_id) ?? 0;
      if (count >= maxPerDoc) continue;
      docCounts.set(row.document_id, count + 1);
      selectedIds.push(id);
      if (selectedIds.length >= limit) break;
    }

    // Backfill if diversity cap left slots empty
    if (selectedIds.length < limit) {
      for (const id of sortedIds) {
        if (!selectedIds.includes(id)) {
          selectedIds.push(id);
          if (selectedIds.length >= limit) break;
        }
      }
    }

    const evidence: RetrievedEvidence[] = selectedIds.map((id, idx) => {
      const row = chunkMap.get(id)!;
      const vecSim = vecSimMap.get(id);
      const rrf = rrfScores.get(id) ?? 0;
      return {
        evidenceIndex: idx + 1,
        chunkId: row.chunk_id,
        documentId: row.document_id,
        documentVersionId: row.document_version_id,
        documentTitle: row.document_title,
        versionNumber: row.version_number,
        pageStart: row.page_start,
        pageEnd: row.page_end,
        sectionTitle: row.section_title,
        isTable: row.is_table === 1,
        content: row.content,
        score: Number((vecSim ?? rrf * 30).toFixed(3)),
      };
    });

    return {
      evidence,
      hasAnyActiveDocs: true,
      topVectorScore,
      ftsHitCount: ftsRanked.length,
    };
  }
}
