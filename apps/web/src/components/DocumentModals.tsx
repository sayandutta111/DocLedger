'use client';

import React, { useEffect } from 'react';
import { X, Sparkles, GitBranch, AlertTriangle } from 'lucide-react';
import type { DocumentDTO, DocumentVersionSummaryDTO } from '@virallens/shared';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

function ModalShell({ title, onClose, children }: ModalShellProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function DocumentBriefModal({
  doc,
  onClose,
  onAskSuggested,
}: {
  doc: DocumentDTO | null;
  onClose: () => void;
  onAskSuggested: (question: string, docId: string) => void;
}) {
  if (!doc) return null;
  const brief = doc.activeVersion.brief;

  return (
    <ModalShell title={`Document Briefing: ${doc.title}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-300">
            {brief?.docType || 'Document'}
          </span>
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            v{doc.activeVersion.versionNumber} active
          </span>
          <span className="text-slate-500 dark:text-slate-400">
            {doc.activeVersion.pageCount} page(s) · {doc.activeVersion.tableCount} table(s) ·{' '}
            {doc.activeVersion.chunkCount} chunks
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <Sparkles className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
            What&apos;s inside
          </p>
          <p className="leading-relaxed text-slate-800 dark:text-slate-200">
            {brief?.summary || 'No summary generated for this document.'}
          </p>
        </div>

        {brief && brief.keyTopics.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Key Topics</p>
            <div className="flex flex-wrap gap-1.5">
              {brief.keyTopics.map((topic, idx) => (
                <span
                  key={idx}
                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {topic}
                </span>
              ))}
            </div>
          </div>
        )}

        {brief && brief.keyEntities.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Key Parties, Dates &amp; Metrics
            </p>
            <div className="flex flex-wrap gap-1.5">
              {brief.keyEntities.map((entity, idx) => (
                <span
                  key={idx}
                  className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  {entity}
                </span>
              ))}
            </div>
          </div>
        )}

        {brief && brief.suggestedQuestions.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Suggested Questions (click to ask)
            </p>
            <div className="space-y-2">
              {brief.suggestedQuestions.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    onAskSuggested(q, doc.id);
                    onClose();
                  }}
                  className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-xs font-medium text-slate-800 transition hover:border-blue-400 hover:bg-blue-50/50 dark:border-slate-700 dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/30"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

export function VersionHistoryModal({
  data,
  onClose,
}: {
  data: { documentTitle: string; versions: DocumentVersionSummaryDTO[] } | null;
  onClose: () => void;
}) {
  if (!data) return null;

  return (
    <ModalShell title={`Version History: ${data.documentTitle}`} onClose={onClose}>
      <p className="mb-4 text-xs text-slate-600 dark:text-slate-400">
        Only the <strong className="text-emerald-700 dark:text-emerald-400">active</strong> version is indexed and queried in chat. Superseded versions are immediately excluded from retrieval so stale answers never appear.
      </p>
      <div className="space-y-3">
        {data.versions.map((v) => (
          <div
            key={v.id}
            className={`rounded-xl border p-3.5 text-sm ${
              v.status === 'active'
                ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/20'
                : 'border-slate-200 bg-slate-50 opacity-80 dark:border-slate-800 dark:bg-slate-950'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span className="font-mono font-semibold">v{v.versionNumber}</span>
                <span className="text-xs text-slate-600 dark:text-slate-300">{v.originalFilename}</span>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  v.status === 'active'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {v.status}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              <span>{v.pageCount}p · {v.tableCount} tables · {v.chunkCount} chunks</span>
              <span>{(v.byteSize / 1024).toFixed(1)} KB</span>
              <span>SHA256: {v.sha256.slice(0, 12)}…</span>
              <span>{new Date(v.createdAt).toLocaleString()}</span>
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
}

export function DeleteConfirmModal({
  doc,
  deleting,
  onCancel,
  onConfirm,
}: {
  doc: DocumentDTO | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!doc) return null;

  return (
    <ModalShell title="Permanently Delete Document?" onClose={onCancel}>
      <div className="space-y-4 text-sm">
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          <div>
            <p className="font-semibold">{doc.title} ({doc.versionCount} version{doc.versionCount === 1 ? '' : 's'})</p>
            <p className="mt-1 text-xs leading-relaxed">
              This will permanently purge the raw uploaded file(s) from disk, all extracted chunks, vector embeddings, FTS5 search entries, and redact any quoted excerpts in past chat history. This action cannot be undone.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
          >
            {deleting ? 'Purging...' : 'Permanently Delete'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
