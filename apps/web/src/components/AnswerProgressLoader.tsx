'use client';

import React, { useEffect, useState } from 'react';
import { Sparkles, Check } from 'lucide-react';

const STAGES = [
  { label: 'Scanning active documents & tables', pct: 32 },
  { label: 'Ranking hybrid vector & keyword matches', pct: 66 },
  { label: 'Synthesizing grounded answer & verifying citations', pct: 90 },
];

export function AnswerProgressLoader() {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const stageIdx = elapsedMs < 1100 ? 0 : elapsedMs < 2800 ? 1 : 2;
  const current = STAGES[stageIdx];
  // Asymptotically approach 96% after stage 3 so the bar never stalls visually
  const progressPct =
    stageIdx < 2
      ? current.pct
      : Math.min(96, 86 + Math.round((1 - Math.exp(-(elapsedMs - 2800) / 7000)) * 10));

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Top animated progress bar */}
      <div className="relative h-1.5 w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
        <div
          className="h-full rounded-r-full bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-400 transition-all duration-500 ease-out"
          style={{ width: `${progressPct}%` }}
        />
        <div className="animate-progress-indeterminate absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent" />
      </div>

      <div className="space-y-3.5 p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-400">
              <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
            </span>
            <span>{current.label}...</span>
          </div>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            {(elapsedMs / 1000).toFixed(1)}s
          </span>
        </div>

        {/* 3-step pipeline indicator */}
        <div className="flex items-center gap-2 text-[11px]">
          {['Retrieve', 'Rank', 'Verify Citations'].map((stepName, idx) => {
            const done = idx < stageIdx;
            const active = idx === stageIdx;
            return (
              <div
                key={stepName}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                  done
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : active
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                }`}
              >
                {done ? (
                  <Check className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active ? 'animate-pulse bg-blue-600 dark:bg-blue-400' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                )}
                <span>{stepName}</span>
              </div>
            );
          })}
        </div>

        {/* Subtle content skeleton */}
        <div className="space-y-2 pt-1" aria-hidden="true">
          <div className="h-3 w-11/12 animate-pulse rounded-md bg-slate-100 dark:bg-slate-800" />
          <div className="h-3 w-4/5 animate-pulse rounded-md bg-slate-100 dark:bg-slate-800" />
          <div className="h-3 w-2/3 animate-pulse rounded-md bg-slate-100 dark:bg-slate-800" />
        </div>
      </div>
    </div>
  );
}
