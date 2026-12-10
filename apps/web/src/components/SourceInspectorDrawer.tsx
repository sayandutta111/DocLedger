'use client';

import React, { useEffect, useState } from 'react';
import { X, FileText, Table2, Layers } from 'lucide-react';
import type { ChunkInspectionDTO, DocumentDTO } from '@virallens/shared';
import { MarkdownContent } from './MarkdownContent';

export type InspectorState =
  | { kind: 'closed' }
  | { kind: 'loading'; title: string }
  | { kind: 'chunk'; data: ChunkInspectionDTO }
  | {
      kind: 'preview';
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
    }
  | { kind: 'error'; message: string };

interface SourceInspectorDrawerProps {
  state: InspectorState;
  onClose: () => void;
}

export function SourceInspectorDrawer({ state, onClose }: SourceInspectorDrawerProps) {
  const [visibleChunks, setVisibleChunks] = useState(40);
  const previewDocId = state.kind === 'preview' ? state.document.id : null;

  useEffect(() => {
    setVisibleChunks(40);
  }, [previewDocId]);

  if (state.kind === 'closed') return null;

  return (
    <aside
      aria-label="Source evidence inspector"
      className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-[440px] lg:shrink-0 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span>Source Inspector</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source inspector"
          className="rounded-md p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {state.kind === 'loading' && (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading {state.title}...</p>
        )}

        {state.kind === 'error' && (
          <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            {state.message}
          </div>
        )}

        {state.kind === 'chunk' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {state.data.documentTitle}
                </span>
                <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  v{state.data.versionNumber} active
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>
                  {state.data.pageStart === state.data.pageEnd
                    ? `Page ${state.data.pageStart}`
                    : `Pages ${state.data.pageStart}-${state.data.pageEnd}`}
                </span>
                {state.data.sectionTitle && (
                  <>
                    <span>·</span>
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {state.data.sectionTitle}
                    </span>
                  </>
                )}
                {state.data.isTable && (
                  <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                    <Table2 className="h-3 w-3" aria-hidden="true" />
                    Table
                  </span>
                )}
              </div>
            </div>

            {state.data.prevChunkContent && (
              <div className="rounded-lg border border-dashed border-slate-200 p-3 opacity-75 dark:border-slate-800">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Preceding context
                </p>
                <MarkdownContent text={state.data.prevChunkContent} />
              </div>
            )}

            <div className="rounded-xl border-2 border-blue-500/70 bg-blue-50/40 p-3.5 dark:bg-blue-950/20">
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
                Cited passage
              </p>
              <MarkdownContent text={state.data.content} />
            </div>

            {state.data.nextChunkContent && (
              <div className="rounded-lg border border-dashed border-slate-200 p-3 opacity-75 dark:border-slate-800">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Following context
                </p>
                <MarkdownContent text={state.data.nextChunkContent} />
              </div>
            )}
          </div>
        )}

        {state.kind === 'preview' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {state.document.title}
                </span>
                <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  v{state.document.activeVersion.versionNumber}
                </span>
              </div>
              <p className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                {state.document.activeVersion.pageCount} page(s) · {state.document.activeVersion.tableCount} table(s) ·{' '}
                {state.chunks.length} indexed chunks
              </p>
            </div>

            <div className="space-y-3">
              {state.chunks.slice(0, visibleChunks).map((c) => (
                <div
                  key={c.id}
                  className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
                >
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      Chunk #{c.chunkIndex + 1} · p.{c.pageStart}
                      {c.sectionTitle ? ` · ${c.sectionTitle}` : ''}
                    </span>
                    {c.isTable && (
                      <span className="rounded bg-blue-100 px-1.5 py-0.5 font-medium text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                        Table
                      </span>
                    )}
                  </div>
                  <MarkdownContent text={c.content} />
                </div>
              ))}
              {state.chunks.length > visibleChunks && (
                <button
                  type="button"
                  onClick={() => setVisibleChunks((v) => v + 40)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Load more chunks (showing {visibleChunks} of {state.chunks.length})
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
