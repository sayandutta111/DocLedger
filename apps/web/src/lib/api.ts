import type {
  ChatMessageDTO,
  ChatThreadDTO,
  ChunkInspectionDTO,
  DocumentDTO,
  DocumentVersionSummaryDTO,
  UserDTO,
} from '@virallens/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    throw new ApiError((data.error as string) || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{ ok: boolean; aiConfigured: boolean; chatModel: string; embeddingModel: string }>('/api/health'),

  register: (body: { name: string; email: string; password: string }) =>
    request<{ user: UserDTO }>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),

  login: (body: { email: string; password: string }) =>
    request<{ user: UserDTO }>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  me: () => request<{ user: UserDTO }>('/api/auth/me'),

  deleteAccount: () => request<{ ok: boolean }>('/api/auth/account', { method: 'DELETE' }),

  listDocuments: () => request<{ documents: DocumentDTO[] }>('/api/documents'),

  uploadDocument: (file: File, targetDocumentId?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (targetDocumentId) {
      form.append('documentId', targetDocumentId);
    }
    return request<{
      document: DocumentDTO;
      isNewVersion: boolean;
      isDuplicateContent: boolean;
      embeddingsGenerated: boolean;
    }>('/api/documents/upload', { method: 'POST', body: form });
  },

  getDocumentVersions: (documentId: string) =>
    request<{
      document: { id: string; title: string; createdAt: string; updatedAt: string };
      versions: DocumentVersionSummaryDTO[];
    }>(`/api/documents/${encodeURIComponent(documentId)}/versions`),

  getDocumentPreview: (documentId: string) =>
    request<{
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
    }>(`/api/documents/${encodeURIComponent(documentId)}/preview`),

  getChunkInspection: (chunkId: string) =>
    request<{ chunk: ChunkInspectionDTO }>(`/api/documents/chunks/${encodeURIComponent(chunkId)}`),

  deleteDocument: (documentId: string) =>
    request<{
      ok: boolean;
      receipt: {
        deletedDocumentId: string;
        deletedVersions: number;
        deletedChunks: number;
        deletedFiles: number;
      };
    }>(`/api/documents/${encodeURIComponent(documentId)}`, { method: 'DELETE' }),

  listThreads: () => request<{ threads: ChatThreadDTO[] }>('/api/chat/threads'),

  getThread: (threadId: string) =>
    request<{ thread: ChatThreadDTO; messages: ChatMessageDTO[] }>(
      `/api/chat/threads/${encodeURIComponent(threadId)}`,
    ),

  deleteThread: (threadId: string) =>
    request<{ ok: boolean }>(`/api/chat/threads/${encodeURIComponent(threadId)}`, { method: 'DELETE' }),

  askQuestion: (body: { threadId?: string; question: string; documentIds?: string[] }) =>
    request<{
      thread: ChatThreadDTO;
      userMessage: ChatMessageDTO;
      assistantMessage: ChatMessageDTO;
    }>('/api/chat/ask', { method: 'POST', body: JSON.stringify(body) }),
};
