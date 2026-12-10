'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Upload,
  FileText,
  Table2,
  GitBranch,
  Trash2,
  Sparkles,
  Eye,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  ShieldAlert,
  AlertCircle,
  LogOut,
  RefreshCw,
  ChevronRight,
  Lock,
  Loader2,
} from 'lucide-react';
import type {
  ChatMessageDTO,
  ChatThreadDTO,
  CitationDTO,
  DocumentDTO,
  DocumentVersionSummaryDTO,
} from '@virallens/shared';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/authContext';
import { MarkdownContent } from './MarkdownContent';
import { AnswerProgressLoader } from './AnswerProgressLoader';
import { SourceInspectorDrawer, type InspectorState } from './SourceInspectorDrawer';
import {
  DeleteConfirmModal,
  DocumentBriefModal,
  VersionHistoryModal,
} from './DocumentModals';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export function WorkspaceApp() {
  const router = useRouter();
  const { user, logout, setUser } = useAuth();

  const [aiConfigured, setAiConfigured] = useState<boolean>(true);
  const [chatModel, setChatModel] = useState<string>('gemini-3.8-flash');

  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [threads, setThreads] = useState<ChatThreadDTO[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  const [inspector, setInspector] = useState<InspectorState>({ kind: 'closed' });
  const [briefDoc, setBriefDoc] = useState<DocumentDTO | null>(null);
  const [versionModalData, setVersionModalData] = useState<{
    documentTitle: string;
    versions: DocumentVersionSummaryDTO[];
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const versionTargetDocIdRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadInitialData = useCallback(async () => {
    try {
      const [healthRes, docsRes, threadsRes] = await Promise.all([
        api.health(),
        api.listDocuments(),
        api.listThreads(),
      ]);
      setAiConfigured(healthRes.aiConfigured);
      setChatModel(healthRes.chatModel);
      setDocuments(docsRes.documents);
      setThreads(threadsRes.threads);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace('/login');
      }
    }
  }, [router]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, asking]);

  const handleUploadFiles = async (files: FileList | null, targetDocId?: string) => {
    if (!files || files.length === 0) return;

    const fileList = Array.from(files);
    const oversized = fileList.find((f) => f.size > MAX_UPLOAD_BYTES);
    if (oversized) {
      const sizeMb = (oversized.size / (1024 * 1024)).toFixed(1);
      setBanner({
        kind: 'error',
        text: `"${oversized.name}" is ${sizeMb} MB, which exceeds the 50 MB maximum file size.`,
      });
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (versionInputRef.current) versionInputRef.current.value = '';
      versionTargetDocIdRef.current = null;
      return;
    }

    setUploading(true);
    setBanner(null);

    try {
      let lastMessage = '';
      for (const file of fileList) {
        const res = await api.uploadDocument(file, targetDocId);
        if (res.isDuplicateContent) {
          lastMessage = `"${res.document.title}" matches active v${res.document.activeVersion.versionNumber} (unchanged).`;
        } else if (res.isNewVersion) {
          lastMessage = `Updated "${res.document.title}" to v${res.document.activeVersion.versionNumber}. Previous version superseded.`;
        } else {
          lastMessage = `Indexed "${res.document.title}" (${res.document.activeVersion.pageCount}p, ${res.document.activeVersion.tableCount} tables).`;
        }
        if (!res.embeddingsGenerated && !res.isDuplicateContent) {
          lastMessage += ' (Keyword index active; add GEMINI_API_KEY for vector search.)';
        }
      }
      const docsRes = await api.listDocuments();
      setDocuments(docsRes.documents);
      setBanner({ kind: 'success', text: lastMessage });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to process uploaded file.',
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (versionInputRef.current) versionInputRef.current.value = '';
      versionTargetDocIdRef.current = null;
    }
  };

  const openThread = async (threadId: string) => {
    setBanner(null);
    try {
      const data = await api.getThread(threadId);
      setActiveThreadId(data.thread.id);
      setMessages(data.messages);
      setSelectedDocIds(data.thread.documentIds ?? []);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not open thread.',
      });
    }
  };

  const startNewThread = () => {
    setActiveThreadId(null);
    setMessages([]);
    setInspector({ kind: 'closed' });
  };

  const handleSendQuestion = async (overrideQuestion?: string, overrideDocIds?: string[]) => {
    const q = (overrideQuestion ?? question).trim();
    if (!q || asking) return;
    setAsking(true);
    setBanner(null);

    const docIdsToUse = overrideDocIds ?? (selectedDocIds.length > 0 ? selectedDocIds : undefined);
    if (!overrideQuestion) setQuestion('');

    const optimisticUserId = `pending-user-${Date.now()}`;
    const optimisticUserMsg: ChatMessageDTO = {
      id: optimisticUserId,
      threadId: activeThreadId ?? 'pending-thread',
      role: 'user',
      content: q,
      groundingStatus: null,
      abstentionReason: null,
      citations: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await api.askQuestion({
        threadId: activeThreadId ?? undefined,
        question: q,
        documentIds: docIdsToUse,
      });

      setActiveThreadId(res.thread.id);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserId),
        res.userMessage,
        res.assistantMessage,
      ]);

      const threadsRes = await api.listThreads();
      setThreads(threadsRes.threads);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUserId));
      if (!overrideQuestion) setQuestion(q);
      setBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to answer question.',
      });
    } finally {
      setAsking(false);
    }
  };

  const handleInspectCitation = async (citation: CitationDTO) => {
    if (citation.deleted || !citation.chunkId) {
      setInspector({
        kind: 'error',
        message: 'This source document was permanently deleted and its text has been purged.',
      });
      return;
    }

    setInspector({ kind: 'loading', title: citation.documentTitle });
    try {
      const res = await api.getChunkInspection(citation.chunkId);
      setInspector({ kind: 'chunk', data: res.chunk });
    } catch (err) {
      setInspector({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not load cited passage.',
      });
    }
  };

  const handlePreviewDocument = async (doc: DocumentDTO) => {
    setInspector({ kind: 'loading', title: doc.title });
    try {
      const res = await api.getDocumentPreview(doc.id);
      setInspector({ kind: 'preview', document: res.document, chunks: res.chunks });
    } catch (err) {
      setInspector({
        kind: 'error',
        message: err instanceof ApiError ? err.message : 'Could not load document preview.',
      });
    }
  };

  const handleOpenVersions = async (doc: DocumentDTO) => {
    try {
      const res = await api.getDocumentVersions(doc.id);
      setVersionModalData({ documentTitle: res.document.title, versions: res.versions });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not load version history.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await api.deleteDocument(deleteTarget.id);
      setDocuments((prev) => prev.filter((d) => d.id !== deleteTarget.id));
      setSelectedDocIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      if (activeThreadId) {
        const refreshed = await api.getThread(activeThreadId).catch(() => null);
        if (refreshed) setMessages(refreshed.messages);
      }
      setInspector({ kind: 'closed' });
      setBanner({
        kind: 'info',
        text: `Permanently purged "${deleteTarget.title}": ${res.receipt.deletedFiles} file(s), ${res.receipt.deletedVersions} version(s), ${res.receipt.deletedChunks} chunks & vectors removed.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to delete document.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    try {
      await api.deleteThread(threadId);
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadId === threadId) {
        startNewThread();
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not delete chat thread.',
      });
    }
  };

  const handleDeleteAccount = async () => {
    if (!window.confirm('Permanently delete your account, all uploaded documents, files, and chats?')) {
      return;
    }
    await api.deleteAccount();
    setUser(null);
    router.replace('/register');
  };

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const allSuggestedQuestions = documents
    .flatMap((doc) =>
      (doc.activeVersion.brief?.suggestedQuestions ?? []).slice(0, 2).map((q) => ({
        docId: doc.id,
        docTitle: doc.title,
        question: q,
      })),
    )
    .slice(0, 6);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <a href="#chat-main" className="visually-hidden">
        Skip to chat workspace
      </a>

      {/* Top Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 font-mono text-sm font-bold text-white">
            DL
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">DocLedger</h1>
            <p className="hidden text-[11px] text-slate-500 sm:block dark:text-slate-400">
              Private Grounded RAG · {chatModel}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {!aiConfigured ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Set GEMINI_API_KEY in .env
            </span>
          ) : (
            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 sm:inline-flex dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Isolated Workspace
            </span>
          )}

          {user && (
            <div className="flex items-center gap-2 border-l border-slate-200 pl-3 dark:border-slate-800">
              <span className="hidden text-xs font-medium text-slate-700 md:inline dark:text-slate-300">
                {user.name}
              </span>
              <button
                type="button"
                onClick={() => void logout().then(() => router.replace('/login'))}
                title="Sign out"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteAccount()}
                title="Permanently delete account and all data"
                className="rounded-md p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Documents & Threads */}
        <aside
          aria-label="Document library and chat threads"
          className="flex w-80 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
        >
          {/* Upload Dropzone */}
          <div className="border-b border-slate-200 p-3 dark:border-slate-800">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.csv,.tsv,.md,.txt"
              className="hidden"
              onChange={(e) => void handleUploadFiles(e.target.files)}
            />
            <input
              ref={versionInputRef}
              type="file"
              accept=".pdf,.docx,.csv,.tsv,.md,.txt"
              className="hidden"
              onChange={(e) =>
                void handleUploadFiles(e.target.files, versionTargetDocIdRef.current ?? undefined)
              }
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void handleUploadFiles(e.dataTransfer.files);
              }}
              className={`flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-3 py-4 text-center transition ${
                dragOver
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
                  : 'border-slate-300 hover:border-blue-400 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/40'
              }`}
            >
              <Upload className="mb-1.5 h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {uploading ? 'Parsing tables & indexing...' : 'Upload documents'}
              </span>
              {uploading ? (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div className="animate-progress-indeterminate h-full w-1/2 rounded-full bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-400" />
                </div>
              ) : (
                <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  PDF, DOCX, CSV, MD, TXT · Max 50 MB · Re-upload same name for v2
                </span>
              )}
            </button>
          </div>

          {/* Document List */}
          <div className="flex-1 overflow-y-auto p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Your Documents ({documents.length})
              </h2>
              {selectedDocIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedDocIds([])}
                  className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Clear filter ({selectedDocIds.length})
                </button>
              )}
            </div>

            {documents.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 p-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                No documents uploaded yet. Upload your first file above.
              </p>
            ) : (
              <ul className="space-y-2">
                {documents.map((doc) => {
                  const isSelected = selectedDocIds.includes(doc.id);
                  return (
                    <li
                      key={doc.id}
                      className={`rounded-xl border p-2.5 transition ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/50 dark:border-blue-600 dark:bg-blue-950/20'
                          : 'border-slate-200 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/60'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleDocSelection(doc.id)}
                          aria-label={`Scope chat to ${doc.title}`}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-semibold text-slate-900 dark:text-white" title={doc.title}>
                              {doc.title}
                            </span>
                            <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              v{doc.activeVersion.versionNumber}
                            </span>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>{doc.activeVersion.pageCount}p</span>
                            {doc.activeVersion.tableCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400">
                                <Table2 className="h-3 w-3" aria-hidden="true" />
                                {doc.activeVersion.tableCount} tbl
                              </span>
                            )}
                            <span>{doc.activeVersion.chunkCount} chunks</span>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setBriefDoc(doc)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="What's inside this document"
                            >
                              <Sparkles className="h-3 w-3 text-blue-600" aria-hidden="true" />
                              Brief
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePreviewDocument(doc)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Inspect extracted text and tables"
                            >
                              <Eye className="h-3 w-3" aria-hidden="true" />
                              Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                versionTargetDocIdRef.current = doc.id;
                                versionInputRef.current?.click();
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                              title="Upload newer version (supersedes old version)"
                            >
                              <RefreshCw className="h-3 w-3" aria-hidden="true" />
                              New ver
                            </button>
                            {doc.versionCount > 1 && (
                              <button
                                type="button"
                                onClick={() => void handleOpenVersions(doc)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                                title="View version history"
                              >
                                <GitBranch className="h-3 w-3" aria-hidden="true" />
                                {doc.versionCount}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(doc)}
                              aria-label={`Delete ${doc.title}`}
                              className="ml-auto rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                              title="Permanently delete document"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Chat Threads */}
            <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Chats ({threads.length})
                </h2>
                <button
                  type="button"
                  onClick={startNewThread}
                  className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                >
                  <MessageSquarePlus className="h-3 w-3" aria-hidden="true" />
                  New
                </button>
              </div>
              <ul className="space-y-1">
                {threads.map((t) => (
                  <li key={t.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void openThread(t.id)}
                      className={`min-w-0 flex-1 truncate rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                        activeThreadId === t.id
                          ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {t.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteThread(t.id)}
                      aria-label={`Delete chat ${t.title}`}
                      className="rounded p-1 text-slate-400 opacity-0 transition group-hover:opacity-100 hover:text-rose-600 focus:opacity-100"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </aside>

        {/* Center Chat Pane */}
        <main id="chat-main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col">
          {banner && (
            <div
              role={banner.kind === 'error' ? 'alert' : 'status'}
              className={`flex items-center justify-between border-b px-4 py-2 text-xs font-medium ${
                banner.kind === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
                  : banner.kind === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                    : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} className="ml-4 underline">
                Dismiss
              </button>
            </div>
          )}

          {/* Conversation Scroll Area */}
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
            {messages.length === 0 && !asking ? (
              <div className="mx-auto max-w-2xl space-y-6 pt-8">
                <div className="space-y-2 text-center">
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    Ask anything across your active documents
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Every answer is grounded strictly in your latest active document versions with clickable source citations — or explicitly abstains if the documents don&apos;t say.
                  </p>
                </div>

                {allSuggestedQuestions.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Suggested questions from your uploaded documents
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {allSuggestedQuestions.map((item, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => void handleSendQuestion(item.question)}
                          className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3.5 text-left transition hover:border-blue-400 hover:shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-600"
                        >
                          <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            {item.question}
                          </span>
                          <span className="mt-2 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <FileText className="h-3 w-3" aria-hidden="true" />
                            <span className="truncate">{item.docTitle}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-6">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-blue-600 px-4 py-2.5 text-sm text-white shadow-xs">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                        {/* Grounding status badge */}
                        <div className="mb-3 flex flex-wrap items-center gap-2">
                          {msg.groundingStatus === 'grounded' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              Verified Grounded
                            </span>
                          )}
                          {msg.groundingStatus === 'partial' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                              Partial Evidence
                            </span>
                          )}
                          {msg.groundingStatus === 'abstained' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              Abstained — Insufficient Evidence
                            </span>
                          )}
                        </div>

                        <MarkdownContent
                          text={msg.content}
                          citations={msg.citations}
                          onCitationClick={handleInspectCitation}
                        />

                        {msg.abstentionReason && (
                          <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            <strong>Evidence check:</strong> {msg.abstentionReason}
                          </p>
                        )}

                        {/* Citations footer */}
                        {msg.citations.length > 0 && (
                          <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                              Sources ({msg.citations.length})
                            </p>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {msg.citations.map((cit) => (
                                <button
                                  key={`${msg.id}-${cit.index}`}
                                  type="button"
                                  onClick={() => void handleInspectCitation(cit)}
                                  className="group flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-left transition hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-blue-600"
                                >
                                  <div className="flex w-full items-center justify-between gap-2 text-xs">
                                    <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                                      <span className="mr-1 font-mono text-blue-600 dark:text-blue-400">
                                        [{cit.index}]
                                      </span>
                                      {cit.documentTitle}
                                    </span>
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-blue-600" />
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500">
                                    {cit.versionNumber && <span>v{cit.versionNumber}</span>}
                                    {cit.pageStart && (
                                      <span>
                                        · p.{cit.pageStart}
                                        {cit.pageEnd && cit.pageEnd !== cit.pageStart ? `-${cit.pageEnd}` : ''}
                                      </span>
                                    )}
                                    {cit.sectionTitle && <span className="truncate">· {cit.sectionTitle}</span>}
                                    {cit.isTable && (
                                      <span className="rounded bg-blue-100 px-1 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                                        table
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                                    &ldquo;{cit.excerpt}&rdquo;
                                  </p>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {asking && <AnswerProgressLoader />}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Sticky Composer */}
          <div className="relative border-t border-slate-200 bg-white px-4 py-3 sm:px-8 dark:border-slate-800 dark:bg-slate-900">
            {asking && (
              <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-slate-200 dark:bg-slate-800">
                <div className="animate-progress-indeterminate h-full w-1/2 bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-400" />
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendQuestion();
              }}
              className="mx-auto max-w-3xl"
            >
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {selectedDocIds.length > 0
                    ? `Scoped to ${selectedDocIds.length} selected document${selectedDocIds.length === 1 ? '' : 's'} (active versions only)`
                    : `Searching all ${documents.length} active document${documents.length === 1 ? '' : 's'}`}
                </span>
                <span>Enter to send · Shift+Enter for newline</span>
              </div>
              <div className="flex items-end gap-2">
                <label htmlFor="question-input" className="visually-hidden">
                  Ask a question about your documents
                </label>
                <textarea
                  id="question-input"
                  rows={2}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendQuestion();
                    }
                  }}
                  placeholder={
                    documents.length === 0
                      ? 'Upload a document on the left to start asking questions...'
                      : 'Ask a specific question about clauses, numbers, tables, or policies...'
                  }
                  className="max-h-40 min-h-[44px] flex-1 resize-y rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-2 focus:outline-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={asking || !question.trim()}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {asking ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Thinking...</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>Ask</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </main>

        {/* Right Source Inspector Drawer */}
        <SourceInspectorDrawer
          state={inspector}
          onClose={() => setInspector({ kind: 'closed' })}
        />
      </div>

      {/* Modals */}
      <DocumentBriefModal
        doc={briefDoc}
        onClose={() => setBriefDoc(null)}
        onAskSuggested={(q, docId) => {
          setSelectedDocIds([docId]);
          void handleSendQuestion(q, [docId]);
        }}
      />
      <VersionHistoryModal
        data={versionModalData}
        onClose={() => setVersionModalData(null)}
      />
      <DeleteConfirmModal
        doc={deleteTarget}
        deleting={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
