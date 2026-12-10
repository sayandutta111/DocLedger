import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ChunkInspectionDTO,
  DocumentBriefDTO,
  DocumentDTO,
  DocumentVersionSummaryDTO,
  CitationDTO,
} from '@virallens/shared';
import type { AppDatabase } from '../db';
import { encodeEmbedding, withTransaction } from '../db';
import { chunkParsedDocument } from './chunkerService';
import type { AiProvider } from './geminiService';
import { parseUploadedDocument } from './parserService';

export class NotFoundError extends Error {
  public readonly statusCode = 404;
  constructor(message: string) {
    super(message);
  }
}

export class BadRequestError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) {
    super(message);
  }
}

interface DocumentRow {
  id: string;
  user_id: string;
  title: string;
  normalized_key: string;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  status: 'active' | 'superseded' | 'failed';
  original_filename: string;
  mime_type: string;
  byte_size: number;
  sha256: string;
  storage_path: string;
  page_count: number;
  table_count: number;
  chunk_count: number;
  brief_json: string | null;
  created_at: string;
}

function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'document.txt';
}

export function normalizeDocumentKey(filename: string): string {
  return path.basename(filename).trim().toLowerCase();
}

function toVersionDTO(row: VersionRow): DocumentVersionSummaryDTO {
  let brief: DocumentBriefDTO | null = null;
  if (row.brief_json) {
    try {
      brief = JSON.parse(row.brief_json) as DocumentBriefDTO;
    } catch {
      brief = null;
    }
  }
  return {
    id: row.id,
    versionNumber: row.version_number,
    status: row.status,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    sha256: row.sha256,
    pageCount: row.page_count,
    tableCount: row.table_count,
    chunkCount: row.chunk_count,
    brief,
    createdAt: row.created_at,
  };
}

export class DocumentService {
  constructor(
    private readonly db: AppDatabase,
    private readonly uploadsDir: string,
    private readonly ai: AiProvider,
  ) {}

  listDocuments(userId: string): DocumentDTO[] {
    const docs = this.db
      .prepare('SELECT * FROM documents WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as DocumentRow[];

    const result: DocumentDTO[] = [];
    for (const doc of docs) {
      const active = this.db
        .prepare(
          `SELECT * FROM document_versions
           WHERE document_id = ? AND user_id = ? AND status = 'active'
           ORDER BY version_number DESC LIMIT 1`,
        )
        .get(doc.id, userId) as unknown as VersionRow | undefined;

      if (!active) continue;

      const countRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM document_versions WHERE document_id = ? AND user_id = ?')
        .get(doc.id, userId) as { cnt: number };

      result.push({
        id: doc.id,
        title: doc.title,
        normalizedKey: doc.normalized_key,
        activeVersion: toVersionDTO(active),
        versionCount: countRow.cnt,
        createdAt: doc.created_at,
        updatedAt: doc.updated_at,
      });
    }
    return result;
  }

  getDocumentVersions(userId: string, documentId: string): {
    document: { id: string; title: string; createdAt: string; updatedAt: string };
    versions: DocumentVersionSummaryDTO[];
  } {
    const doc = this.db
      .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as unknown as DocumentRow | undefined;

    if (!doc) {
      throw new NotFoundError('Document not found.');
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM document_versions
         WHERE document_id = ? AND user_id = ?
         ORDER BY version_number DESC`,
      )
      .all(documentId, userId) as unknown as VersionRow[];

    return {
      document: {
        id: doc.id,
        title: doc.title,
        createdAt: doc.created_at,
        updatedAt: doc.updated_at,
      },
      versions: rows.map(toVersionDTO),
    };
  }

  getDocumentPreview(userId: string, documentId: string): {
    document: DocumentDTO;
    chunks: Array<{
      id: string;
      chunkIndex: number;
      pageStart: number;
      pageEnd: number;
      sectionTitle: string | null;
      isTable: boolean;
      content: string;
    }>;
  } {
    const docs = this.listDocuments(userId);
    const doc = docs.find((d) => d.id === documentId);
    if (!doc) {
      throw new NotFoundError('Document not found.');
    }

    const chunkRows = this.db
      .prepare(
        `SELECT id, chunk_index, page_start, page_end, section_title, is_table, content
         FROM chunks
         WHERE document_version_id = ? AND user_id = ?
         ORDER BY chunk_index ASC`,
      )
      .all(doc.activeVersion.id, userId) as Array<{
      id: string;
      chunk_index: number;
      page_start: number;
      page_end: number;
      section_title: string | null;
      is_table: number;
      content: string;
    }>;

    return {
      document: doc,
      chunks: chunkRows.map((c) => ({
        id: c.id,
        chunkIndex: c.chunk_index,
        pageStart: c.page_start,
        pageEnd: c.page_end,
        sectionTitle: c.section_title,
        isTable: c.is_table === 1,
        content: c.content,
      })),
    };
  }

  getChunkInspection(userId: string, chunkId: string): ChunkInspectionDTO {
    const row = this.db
      .prepare(
        `SELECT
           c.id,
           c.document_id,
           c.document_version_id,
           c.chunk_index,
           c.page_start,
           c.page_end,
           c.section_title,
           c.is_table,
           c.content,
           d.title AS document_title,
           dv.version_number
         FROM chunks c
         JOIN documents d ON d.id = c.document_id
         JOIN document_versions dv ON dv.id = c.document_version_id
         WHERE c.id = ? AND c.user_id = ? AND d.user_id = ? AND dv.user_id = ?`,
      )
      .get(chunkId, userId, userId, userId) as
      | {
          id: string;
          document_id: string;
          document_version_id: string;
          chunk_index: number;
          page_start: number;
          page_end: number;
          section_title: string | null;
          is_table: number;
          content: string;
          document_title: string;
          version_number: number;
        }
      | undefined;

    if (!row) {
      throw new NotFoundError('Cited passage not found.');
    }

    const prevRow = this.db
      .prepare(
        `SELECT content FROM chunks
         WHERE document_version_id = ? AND user_id = ? AND chunk_index = ?`,
      )
      .get(row.document_version_id, userId, row.chunk_index - 1) as { content: string } | undefined;

    const nextRow = this.db
      .prepare(
        `SELECT content FROM chunks
         WHERE document_version_id = ? AND user_id = ? AND chunk_index = ?`,
      )
      .get(row.document_version_id, userId, row.chunk_index + 1) as { content: string } | undefined;

    return {
      id: row.id,
      documentId: row.document_id,
      documentTitle: row.document_title,
      versionNumber: row.version_number,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      sectionTitle: row.section_title,
      isTable: row.is_table === 1,
      content: row.content,
      prevChunkContent: prevRow?.content ?? null,
      nextChunkContent: nextRow?.content ?? null,
    };
  }

  async uploadDocument(params: {
    userId: string;
    buffer: Buffer;
    originalFilename: string;
    mimeType: string;
    targetDocumentId?: string;
  }): Promise<{
    document: DocumentDTO;
    isNewVersion: boolean;
    isDuplicateContent: boolean;
    embeddingsGenerated: boolean;
  }> {
    if (!params.buffer || params.buffer.length === 0) {
      throw new BadRequestError('Uploaded file is empty.');
    }

    const originalFilename = path.basename(params.originalFilename).trim() || 'untitled.txt';
    const normalizedKey = normalizeDocumentKey(originalFilename);
    const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

    // Determine whether this updates an existing document (explicit targetDocumentId or matching normalized filename)
    let existingDoc: DocumentRow | undefined;
    if (params.targetDocumentId) {
      existingDoc = this.db
        .prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
        .get(params.targetDocumentId, params.userId) as unknown as DocumentRow | undefined;
      if (!existingDoc) {
        throw new NotFoundError('Target document not found.');
      }
    } else {
      existingDoc = this.db
        .prepare('SELECT * FROM documents WHERE user_id = ? AND normalized_key = ?')
        .get(params.userId, normalizedKey) as unknown as DocumentRow | undefined;
    }

    // Check if content matches active version verbatim
    if (existingDoc) {
      const activeVer = this.db
        .prepare(
          `SELECT * FROM document_versions
           WHERE document_id = ? AND user_id = ? AND status = 'active'
           ORDER BY version_number DESC LIMIT 1`,
        )
        .get(existingDoc.id, params.userId) as unknown as VersionRow | undefined;

      if (activeVer && activeVer.sha256 === sha256) {
        const docs = this.listDocuments(params.userId);
        const dto = docs.find((d) => d.id === existingDoc!.id)!;
        return {
          document: dto,
          isNewVersion: false,
          isDuplicateContent: true,
          embeddingsGenerated: true,
        };
      }
    }

    // Parse & chunk BEFORE touching database or active version
    const parsed = await parseUploadedDocument(params.buffer, originalFilename, params.mimeType);
    const chunkInputs = chunkParsedDocument(parsed);
    if (chunkInputs.length === 0) {
      throw new BadRequestError(
        `No extractable text found in "${originalFilename}". If this is a scanned image-only PDF, OCR is not yet supported.`,
      );
    }

    // Generate embeddings & document intelligence brief
    let embeddings: number[][] = [];
    let embeddingsGenerated = false;
    if (this.ai.isConfigured()) {
      try {
        embeddings = await this.ai.embedDocuments(chunkInputs.map((c) => c.content));
        embeddingsGenerated = embeddings.length === chunkInputs.length;
      } catch {
        embeddings = [];
        embeddingsGenerated = false;
      }
    }

    const brief = await this.ai.generateDocumentBrief(originalFilename, parsed.fullText, {
      pageCount: parsed.pageCount,
      tableCount: parsed.tableCount,
    });

    const now = new Date().toISOString();
    const documentId = existingDoc ? existingDoc.id : crypto.randomUUID();
    const versionId = crypto.randomUUID();

    const safeName = sanitizeFilename(originalFilename);
    const relStoragePath = path.join(params.userId, documentId, `${versionId}-${safeName}`);
    const absStoragePath = path.join(this.uploadsDir, relStoragePath);
    fs.mkdirSync(path.dirname(absStoragePath), { recursive: true });
    fs.writeFileSync(absStoragePath, params.buffer);

    try {
      const nextVersionNum = withTransaction(this.db, () => {
        let verNum = 1;

        if (existingDoc) {
          const maxRow = this.db
            .prepare('SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM document_versions WHERE document_id = ?')
            .get(existingDoc.id) as { max_ver: number };
          verNum = maxRow.max_ver + 1;

          const oldActiveRows = this.db
            .prepare(
              `SELECT id FROM document_versions
               WHERE document_id = ? AND user_id = ? AND status = 'active'`,
            )
            .all(existingDoc.id, params.userId) as Array<{ id: string }>;

          for (const oldVer of oldActiveRows) {
            this.db
              .prepare(`UPDATE document_versions SET status = 'superseded' WHERE id = ?`)
              .run(oldVer.id);
            this.db
              .prepare(`DELETE FROM chunks_fts WHERE document_version_id = ?`)
              .run(oldVer.id);
          }

          this.db
            .prepare(`UPDATE documents SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(originalFilename, now, existingDoc.id, params.userId);
        } else {
          this.db
            .prepare(
              `INSERT INTO documents (id, user_id, title, normalized_key, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(documentId, params.userId, originalFilename, normalizedKey, now, now);
        }

        this.db
          .prepare(
            `INSERT INTO document_versions (
               id, document_id, user_id, version_number, status,
               original_filename, mime_type, byte_size, sha256, storage_path,
               page_count, table_count, chunk_count, brief_json, created_at
             ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            versionId,
            documentId,
            params.userId,
            verNum,
            originalFilename,
            params.mimeType || 'application/octet-stream',
            params.buffer.length,
            sha256,
            relStoragePath,
            parsed.pageCount,
            parsed.tableCount,
            chunkInputs.length,
            JSON.stringify(brief),
            now,
          );

        const insertChunk = this.db.prepare(
          `INSERT INTO chunks (
             id, document_id, document_version_id, user_id, chunk_index,
             page_start, page_end, section_title, is_table, content,
             embedding, embedding_dim, token_estimate
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );

        const insertFts = this.db.prepare(
          `INSERT INTO chunks_fts (
             chunk_id, user_id, document_id, document_version_id, section_title, content
           ) VALUES (?, ?, ?, ?, ?, ?)`,
        );

        for (let i = 0; i < chunkInputs.length; i++) {
          const chunk = chunkInputs[i];
          const chunkId = crypto.randomUUID();
          const vec = embeddingsGenerated ? embeddings[i] : null;
          const embBlob = vec && vec.length > 0 ? encodeEmbedding(vec) : null;
          const embDim = vec ? vec.length : 0;

          insertChunk.run(
            chunkId,
            documentId,
            versionId,
            params.userId,
            chunk.chunkIndex,
            chunk.pageStart,
            chunk.pageEnd,
            chunk.sectionTitle,
            chunk.isTable ? 1 : 0,
            chunk.content,
            embBlob,
            embDim,
            chunk.tokenEstimate,
          );

          insertFts.run(
            chunkId,
            params.userId,
            documentId,
            versionId,
            chunk.sectionTitle ?? '',
            chunk.content,
          );
        }

        return verNum;
      });

      const docDto = this.listDocuments(params.userId).find((d) => d.id === documentId)!;
      return {
        document: docDto,
        isNewVersion: nextVersionNum > 1,
        isDuplicateContent: false,
        embeddingsGenerated,
      };
    } catch (err) {
      if (fs.existsSync(absStoragePath)) {
        fs.rmSync(absStoragePath, { force: true });
      }
      throw err;
    }
  }

  deleteDocument(userId: string, documentId: string): {
    deletedDocumentId: string;
    deletedVersions: number;
    deletedChunks: number;
    deletedFiles: number;
  } {
    const doc = this.db
      .prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?')
      .get(documentId, userId) as { id: string } | undefined;

    if (!doc) {
      throw new NotFoundError('Document not found.');
    }

    const versions = this.db
      .prepare('SELECT id, storage_path FROM document_versions WHERE document_id = ? AND user_id = ?')
      .all(documentId, userId) as Array<{ id: string; storage_path: string }>;

    const chunkCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM chunks WHERE document_id = ? AND user_id = ?')
      .get(documentId, userId) as { cnt: number };

    withTransaction(this.db, () => {
      // 1. Purge FTS index
      this.db.prepare('DELETE FROM chunks_fts WHERE document_id = ? AND user_id = ?').run(documentId, userId);

      // 2. Purge chunks & embeddings
      this.db.prepare('DELETE FROM chunks WHERE document_id = ? AND user_id = ?').run(documentId, userId);

      // 3. Purge versions & parent document
      this.db
        .prepare('DELETE FROM document_versions WHERE document_id = ? AND user_id = ?')
        .run(documentId, userId);
      this.db.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(documentId, userId);

      // 4. Redact excerpts from historical chat citations so deleted text cannot linger in chat history
      const messages = this.db
        .prepare('SELECT id, citations_json FROM chat_messages WHERE user_id = ?')
        .all(userId) as Array<{ id: string; citations_json: string }>;

      const updateMsg = this.db.prepare('UPDATE chat_messages SET citations_json = ? WHERE id = ? AND user_id = ?');
      for (const msg of messages) {
        if (!msg.citations_json.includes(documentId)) continue;
        try {
          const parsed = JSON.parse(msg.citations_json) as CitationDTO[];
          let changed = false;
          const redacted = parsed.map((c) => {
            if (c.documentId !== documentId) return c;
            changed = true;
            return {
              ...c,
              documentId: null,
              documentVersionId: null,
              chunkId: null,
              documentTitle: '[Deleted document]',
              sectionTitle: null,
              excerpt: '[Removed — source document was permanently deleted]',
              deleted: true,
            };
          });
          if (changed) {
            updateMsg.run(JSON.stringify(redacted), msg.id, userId);
          }
        } catch {
          // ignore malformed legacy json
        }
      }

      // 5. Remove deleted documentId from any chat thread filters
      const threads = this.db
        .prepare('SELECT id, document_ids_json FROM chat_threads WHERE user_id = ? AND document_ids_json IS NOT NULL')
        .all(userId) as Array<{ id: string; document_ids_json: string }>;
      const updateThread = this.db.prepare(
        'UPDATE chat_threads SET document_ids_json = ? WHERE id = ? AND user_id = ?',
      );
      for (const t of threads) {
        try {
          const ids = JSON.parse(t.document_ids_json) as string[];
          if (ids.includes(documentId)) {
            const filtered = ids.filter((id) => id !== documentId);
            updateThread.run(filtered.length > 0 ? JSON.stringify(filtered) : null, t.id, userId);
          }
        } catch {
          // ignore
        }
      }
    });

    // 6. Physically unlink raw uploaded files on disk
    let deletedFiles = 0;
    for (const v of versions) {
      const absPath = path.join(this.uploadsDir, v.storage_path);
      if (fs.existsSync(absPath)) {
        fs.rmSync(absPath, { force: true });
        deletedFiles++;
      }
    }
    const docDir = path.join(this.uploadsDir, userId, documentId);
    if (fs.existsSync(docDir)) {
      fs.rmSync(docDir, { recursive: true, force: true });
    }

    return {
      deletedDocumentId: documentId,
      deletedVersions: versions.length,
      deletedChunks: chunkCountRow.cnt,
      deletedFiles,
    };
  }
}
