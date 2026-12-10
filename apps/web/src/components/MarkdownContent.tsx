'use client';

import React from 'react';
import type { CitationDTO } from '@virallens/shared';

interface MarkdownContentProps {
  text: string;
  citations?: CitationDTO[];
  onCitationClick?: (citation: CitationDTO) => void;
}

function renderInlineWithCitations(
  line: string,
  citations: CitationDTO[] | undefined,
  onCitationClick: ((citation: CitationDTO) => void) | undefined,
): React.ReactNode[] {
  // Split on inline citation tags [1], [2], **bold**, and `code`
  const tokenRegex = /(\[\d+\]|\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = line.split(tokenRegex);

  return parts.map((part, idx) => {
    const citMatch = part.match(/^\[(\d+)\]$/);
    if (citMatch && citations && citations.length > 0) {
      const citIndex = Number(citMatch[1]);
      const found = citations.find((c) => c.index === citIndex);
      if (found) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onCitationClick?.(found)}
            title={`${found.documentTitle}${found.versionNumber ? ` v${found.versionNumber}` : ''}${found.pageStart ? ` · p.${found.pageStart}` : ''}`}
            className="mx-0.5 inline-flex items-center rounded bg-blue-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-blue-800 transition hover:bg-blue-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 dark:bg-blue-900/60 dark:text-blue-200 dark:hover:bg-blue-800"
          >
            [{citIndex}]
          </button>
        );
      }
    }

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[0.85em] dark:bg-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }

    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').trim());
}

export function MarkdownContent({ text, citations, onCitationClick }: MarkdownContentProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  const isTableStart = (idx: number): boolean =>
    lines[idx].trim().startsWith('|') &&
    idx + 1 < lines.length &&
    /^\s*\|[\s\-:|]+\|\s*$/.test(lines[idx + 1]);

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table block
    if (isTableStart(i)) {
      const headers = parseTableRow(lines[i]);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        rows.push(parseTableRow(lines[j]));
        j++;
      }

      elements.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} scope="col" className="border-b border-slate-200 px-3 py-2 font-semibold dark:border-slate-700">
                    {renderInlineWithCitations(h, citations, onCitationClick)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-1.5 align-top font-mono text-[12px]">
                      {renderInlineWithCitations(row[cIdx] ?? '', citations, onCitationClick)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = j;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      elements.push(
        <h4 key={`h-${i}`} className="mt-3 mb-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
          {renderInlineWithCitations(headingMatch[2], citations, onCitationClick)}
        </h4>,
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const listItems: string[] = [];
      let j = i;
      while (j < lines.length && /^[-*]\s+/.test(lines[j].trim())) {
        listItems.push(lines[j].trim().replace(/^[-*]\s+/, ''));
        j++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineWithCitations(item, citations, onCitationClick)}</li>
          ))}
        </ul>,
      );
      i = j;
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems: string[] = [];
      let j = i;
      while (j < lines.length && /^\d+\.\s+/.test(lines[j].trim())) {
        listItems.push(lines[j].trim().replace(/^\d+\.\s+/, ''));
        j++;
      }
      elements.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineWithCitations(item, citations, onCitationClick)}</li>
          ))}
        </ol>,
      );
      i = j;
      continue;
    }

    // Regular paragraph lines
    const paraLines: string[] = [];
    let j = i;
    while (
      j < lines.length &&
      lines[j].trim() !== '' &&
      !isTableStart(j) &&
      !/^#{1,4}\s+/.test(lines[j].trim()) &&
      !/^[-*]\s+/.test(lines[j].trim()) &&
      !/^\d+\.\s+/.test(lines[j].trim())
    ) {
      paraLines.push(lines[j]);
      j++;
    }

    if (paraLines.length === 0) {
      paraLines.push(lines[i]);
      j = i + 1;
    }

    elements.push(
      <p key={`p-${i}`} className="my-1.5 text-sm leading-relaxed">
        {renderInlineWithCitations(paraLines.join(' '), citations, onCitationClick)}
      </p>,
    );
    i = Math.max(j, i + 1);
  }

  return <div className="space-y-1">{elements}</div>;
}
