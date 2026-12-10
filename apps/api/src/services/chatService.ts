import crypto from 'node:crypto';
import type { ChatMessageDTO, ChatThreadDTO, CitationDTO, GroundingStatus } from '@virallens/shared';
import type { AppDatabase } from '../db';
import { withTransaction } from '../db';
import { NotFoundError } from './documentService';
import type { RagService } from './ragService';

interface ThreadRow {
  id: string;
  user_id: string;
  title: string;
  document_ids_json: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  thread_id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  grounding_status: GroundingStatus | null;
  abstention_reason: string | null;
  citations_json: string;
  created_at: string;
}

function toThreadDTO(row: ThreadRow): ChatThreadDTO {
  let documentIds: string[] | null = null;
  if (row.document_ids_json) {
    try {
      documentIds = JSON.parse(row.document_ids_json) as string[];
    } catch {
      documentIds = null;
    }
  }
  return {
    id: row.id,
    title: row.title,
    documentIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toMessageDTO(row: MessageRow): ChatMessageDTO {
  let citations: CitationDTO[] = [];
  try {
    citations = JSON.parse(row.citations_json) as CitationDTO[];
  } catch {
    citations = [];
  }
  return {
    id: row.id,
    threadId: row.thread_id,
    role: row.role,
    content: row.content,
    groundingStatus: row.grounding_status,
    abstentionReason: row.abstention_reason,
    citations,
    createdAt: row.created_at,
  };
}

export class ChatService {
  constructor(
    private readonly db: AppDatabase,
    private readonly rag: RagService,
  ) {}

  listThreads(userId: string): ChatThreadDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_threads WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId) as unknown as ThreadRow[];
    return rows.map(toThreadDTO);
  }

  getThreadMessages(userId: string, threadId: string): { thread: ChatThreadDTO; messages: ChatMessageDTO[] } {
    const thread = this.db
      .prepare('SELECT * FROM chat_threads WHERE id = ? AND user_id = ?')
      .get(threadId, userId) as unknown as ThreadRow | undefined;

    if (!thread) {
      throw new NotFoundError('Chat thread not found.');
    }

    const rows = this.db
      .prepare('SELECT * FROM chat_messages WHERE thread_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(threadId, userId) as unknown as MessageRow[];

    return {
      thread: toThreadDTO(thread),
      messages: rows.map(toMessageDTO),
    };
  }

  deleteThread(userId: string, threadId: string): void {
    const res = this.db.prepare('DELETE FROM chat_threads WHERE id = ? AND user_id = ?').run(threadId, userId);
    if (res.changes === 0) {
      throw new NotFoundError('Chat thread not found.');
    }
  }

  async askQuestion(params: {
    userId: string;
    threadId?: string;
    question: string;
    documentIds?: string[];
  }): Promise<{
    thread: ChatThreadDTO;
    userMessage: ChatMessageDTO;
    assistantMessage: ChatMessageDTO;
  }> {
    const now = new Date().toISOString();
    let threadRow: ThreadRow | undefined;

    if (params.threadId) {
      threadRow = this.db
        .prepare('SELECT * FROM chat_threads WHERE id = ? AND user_id = ?')
        .get(params.threadId, params.userId) as unknown as ThreadRow | undefined;
      if (!threadRow) {
        throw new NotFoundError('Chat thread not found.');
      }
    }

    const effectiveDocIds =
      params.documentIds !== undefined
        ? params.documentIds.length > 0
          ? params.documentIds
          : null
        : threadRow?.document_ids_json
          ? (JSON.parse(threadRow.document_ids_json) as string[])
          : null;

    // Validate any explicit documentIds belong to this user (never leak cross-tenant doc existence)
    if (effectiveDocIds && effectiveDocIds.length > 0) {
      const placeholders = effectiveDocIds.map(() => '?').join(',');
      const owned = this.db
        .prepare(`SELECT id FROM documents WHERE user_id = ? AND id IN (${placeholders})`)
        .all(params.userId, ...effectiveDocIds) as Array<{ id: string }>;
      if (owned.length !== effectiveDocIds.length) {
        throw new NotFoundError('One or more selected documents were not found.');
      }
    }

    const historyRows = threadRow
      ? (this.db
          .prepare(
            `SELECT role, content FROM chat_messages
             WHERE thread_id = ? AND user_id = ?
             ORDER BY created_at ASC`,
          )
          .all(threadRow.id, params.userId) as Array<{ role: 'user' | 'assistant'; content: string }>)
      : [];

    const ragResult = await this.rag.ask({
      userId: params.userId,
      question: params.question,
      documentIds: effectiveDocIds,
      conversationHistory: historyRows,
    });

    const userMsgTime = now;
    const assistantMsgTime = new Date(Date.now() + 1).toISOString();
    const threadId = threadRow ? threadRow.id : crypto.randomUUID();
    const threadTitle = threadRow
      ? threadRow.title
      : params.question.length > 56
        ? `${params.question.slice(0, 53)}...`
        : params.question;

    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();

    withTransaction(this.db, () => {
      if (!threadRow) {
        this.db
          .prepare(
            `INSERT INTO chat_threads (id, user_id, title, document_ids_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            threadId,
            params.userId,
            threadTitle,
            effectiveDocIds ? JSON.stringify(effectiveDocIds) : null,
            userMsgTime,
            assistantMsgTime,
          );
      } else {
        this.db
          .prepare('UPDATE chat_threads SET document_ids_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
          .run(
            effectiveDocIds ? JSON.stringify(effectiveDocIds) : null,
            assistantMsgTime,
            threadId,
            params.userId,
          );
      }

      this.db
        .prepare(
          `INSERT INTO chat_messages (
             id, thread_id, user_id, role, content, grounding_status, abstention_reason, citations_json, created_at
           ) VALUES (?, ?, ?, 'user', ?, NULL, NULL, '[]', ?)`,
        )
        .run(userMsgId, threadId, params.userId, params.question, userMsgTime);

      this.db
        .prepare(
          `INSERT INTO chat_messages (
             id, thread_id, user_id, role, content, grounding_status, abstention_reason, citations_json, created_at
           ) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)`,
        )
        .run(
          assistantMsgId,
          threadId,
          params.userId,
          ragResult.answer,
          ragResult.groundingStatus,
          ragResult.abstentionReason,
          JSON.stringify(ragResult.citations),
          assistantMsgTime,
        );
    });

    const savedThread = this.db
      .prepare('SELECT * FROM chat_threads WHERE id = ? AND user_id = ?')
      .get(threadId, params.userId) as unknown as ThreadRow;

    return {
      thread: toThreadDTO(savedThread),
      userMessage: {
        id: userMsgId,
        threadId,
        role: 'user',
        content: params.question,
        groundingStatus: null,
        abstentionReason: null,
        citations: [],
        createdAt: userMsgTime,
      },
      assistantMessage: {
        id: assistantMsgId,
        threadId,
        role: 'assistant',
        content: ragResult.answer,
        groundingStatus: ragResult.groundingStatus,
        abstentionReason: ragResult.abstentionReason,
        citations: ragResult.citations,
        createdAt: assistantMsgTime,
      },
    };
  }
}
