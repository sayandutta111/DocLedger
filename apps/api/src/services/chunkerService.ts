import type { ParsedBlock, ParsedDocument } from './parserService';

export interface DocumentChunkInput {
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  isTable: boolean;
  content: string;
  tokenEstimate: number;
}

const TARGET_CHUNK_CHARS = 1600; // ~400 tokens
const MAX_CHUNK_CHARS = 2400;
const OVERLAP_CHARS = 220;

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function splitLargeTable(block: ParsedBlock): DocumentChunkInput[] {
  const lines = block.text.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 3) {
    return [
      {
        chunkIndex: 0,
        pageStart: block.page,
        pageEnd: block.page,
        sectionTitle: block.sectionTitle,
        isTable: true,
        content: block.text,
        tokenEstimate: estimateTokens(block.text),
      },
    ];
  }

  const headerLine = lines[0];
  const sepLine = lines[1];
  const headerPrefix = `${headerLine}\n${sepLine}`;
  const dataLines = lines.slice(2);

  const chunks: DocumentChunkInput[] = [];
  let currentRows: string[] = [];
  let currentLen = headerPrefix.length;

  for (const row of dataLines) {
    if (currentRows.length > 0 && currentLen + row.length + 1 > MAX_CHUNK_CHARS) {
      const content = `${headerPrefix}\n${currentRows.join('\n')}`;
      chunks.push({
        chunkIndex: 0,
        pageStart: block.page,
        pageEnd: block.page,
        sectionTitle: block.sectionTitle,
        isTable: true,
        content,
        tokenEstimate: estimateTokens(content),
      });
      currentRows = [row];
      currentLen = headerPrefix.length + row.length + 1;
    } else {
      currentRows.push(row);
      currentLen += row.length + 1;
    }
  }

  if (currentRows.length > 0) {
    const content = `${headerPrefix}\n${currentRows.join('\n')}`;
    chunks.push({
      chunkIndex: 0,
      pageStart: block.page,
      pageEnd: block.page,
      sectionTitle: block.sectionTitle,
      isTable: true,
      content,
      tokenEstimate: estimateTokens(content),
    });
  }

  return chunks;
}

function splitLongParagraph(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) return [text];

  const sentences = text.split(/(?<=[.!?])\s+/);
  const pieces: string[] = [];
  let buf = '';

  for (const sentence of sentences) {
    if (sentence.length > MAX_CHUNK_CHARS) {
      if (buf) {
        pieces.push(buf.trim());
        buf = '';
      }
      for (let i = 0; i < sentence.length; i += TARGET_CHUNK_CHARS - OVERLAP_CHARS) {
        pieces.push(sentence.slice(i, i + TARGET_CHUNK_CHARS).trim());
      }
      continue;
    }

    if (buf.length + sentence.length + 1 > TARGET_CHUNK_CHARS && buf.length > 0) {
      pieces.push(buf.trim());
      const tail = buf.slice(Math.max(0, buf.length - OVERLAP_CHARS)).trim();
      buf = tail ? `${tail} ${sentence}` : sentence;
    } else {
      buf = buf ? `${buf} ${sentence}` : sentence;
    }
  }

  if (buf.trim()) {
    pieces.push(buf.trim());
  }

  return pieces;
}

export function chunkParsedDocument(parsed: ParsedDocument): DocumentChunkInput[] {
  const results: DocumentChunkInput[] = [];
  let bufferParts: string[] = [];
  let bufferPageStart: number | null = null;
  let bufferPageEnd: number | null = null;
  let bufferSection: string | null = null;

  const flushTextBuffer = () => {
    if (bufferParts.length === 0) return;
    const joined = bufferParts.join('\n\n').trim();
    if (!joined) {
      bufferParts = [];
      return;
    }

    const pieces = splitLongParagraph(joined);
    for (const piece of pieces) {
      const content = bufferSection ? `[Section: ${bufferSection}]\n${piece}` : piece;
      results.push({
        chunkIndex: results.length,
        pageStart: bufferPageStart ?? 1,
        pageEnd: bufferPageEnd ?? bufferPageStart ?? 1,
        sectionTitle: bufferSection,
        isTable: false,
        content,
        tokenEstimate: estimateTokens(content),
      });
    }

    bufferParts = [];
    bufferPageStart = null;
    bufferPageEnd = null;
  };

  for (const block of parsed.blocks) {
    if (block.type === 'heading') {
      flushTextBuffer();
      bufferSection = block.sectionTitle;
      continue;
    }

    if (block.type === 'table') {
      flushTextBuffer();
      const tableChunks = splitLargeTable(block);
      for (const tc of tableChunks) {
        const prefix = block.sectionTitle ? `[Section: ${block.sectionTitle}]\n` : '';
        const content = `${prefix}${tc.content}`;
        results.push({
          ...tc,
          chunkIndex: results.length,
          content,
          tokenEstimate: estimateTokens(content),
        });
      }
      continue;
    }

    // Paragraph block
    const currentLen = bufferParts.reduce((acc, p) => acc + p.length + 2, 0);
    if (
      bufferParts.length > 0 &&
      (block.sectionTitle !== bufferSection || currentLen + block.text.length > TARGET_CHUNK_CHARS)
    ) {
      const tail = bufferParts[bufferParts.length - 1];
      flushTextBuffer();
      // Keep short sentence overlap within the same section
      if (block.sectionTitle === bufferSection && tail.length > 0) {
        const overlap = tail.slice(Math.max(0, tail.length - OVERLAP_CHARS)).trim();
        if (overlap) {
          bufferParts.push(overlap);
          bufferPageStart = block.page;
          bufferPageEnd = block.page;
        }
      }
    }

    bufferSection = block.sectionTitle;
    if (bufferPageStart === null) bufferPageStart = block.page;
    bufferPageEnd = block.page;
    bufferParts.push(block.text);
  }

  flushTextBuffer();

  // Re-index cleanly
  return results.map((chunk, idx) => ({ ...chunk, chunkIndex: idx }));
}
