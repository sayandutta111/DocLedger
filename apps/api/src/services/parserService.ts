import path from 'node:path';
import mammoth from 'mammoth';

export interface ParsedBlock {
  type: 'heading' | 'paragraph' | 'table';
  page: number;
  sectionTitle: string | null;
  text: string;
}

export interface ParsedDocument {
  pageCount: number;
  tableCount: number;
  blocks: ParsedBlock[];
  fullText: string;
}

interface PdfTextCell {
  text: string;
  xStart: number;
  xEnd: number;
}

interface PdfVisualLine {
  y: number;
  height: number;
  cells: PdfTextCell[];
}

function escapeMdCell(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

export function rowsToMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount === 0) return '';

  const normalizeRow = (r: string[]) => {
    const padded = Array.from({ length: colCount }, (_, idx) => escapeMdCell(r[idx] ?? ''));
    return `| ${padded.join(' | ')} |`;
  };

  const header = normalizeRow(rows[0]);
  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = rows.slice(1).map(normalizeRow);
  return [header, separator, ...body].join('\n');
}

function clusterColumns(lines: PdfVisualLine[]): number[] {
  const anchors: number[] = [];
  const allStarts = lines.flatMap((l) => l.cells.map((c) => c.xStart)).sort((a, b) => a - b);
  for (const x of allStarts) {
    const match = anchors.find((a) => Math.abs(a - x) <= 18);
    if (match === undefined) {
      anchors.push(x);
    }
  }
  return anchors.sort((a, b) => a - b);
}

function mapLineToColumns(line: PdfVisualLine, colAnchors: number[]): string[] {
  const row = Array.from({ length: colAnchors.length }, () => '');
  for (const cell of line.cells) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < colAnchors.length; i++) {
      const dist = Math.abs(cell.xStart - colAnchors[i]);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    row[bestIdx] = row[bestIdx] ? `${row[bestIdx]} ${cell.text}`.trim() : cell.text.trim();
  }
  return row;
}

function buildVisualLines(items: Array<{ str: string; x: number; y: number; width: number; height: number }>): PdfVisualLine[] {
  const filtered = items.filter((it) => it.str.trim().length > 0);
  if (filtered.length === 0) return [];

  // Sort top-to-bottom (PDF y decreases downward), then left-to-right
  filtered.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lineGroups: Array<{ y: number; height: number; items: typeof filtered }> = [];
  for (const item of filtered) {
    const last = lineGroups[lineGroups.length - 1];
    const tol = last ? Math.max(2.5, Math.min(last.height, item.height) * 0.45) : 3;
    if (last && Math.abs(last.y - item.y) <= tol) {
      last.items.push(item);
      last.height = Math.max(last.height, item.height);
    } else {
      lineGroups.push({ y: item.y, height: item.height || 10, items: [item] });
    }
  }

  return lineGroups.map((group) => {
    group.items.sort((a, b) => a.x - b.x);
    const cells: PdfTextCell[] = [];
    for (const item of group.items) {
      const prev = cells[cells.length - 1];
      const avgCharW = item.width > 0 && item.str.length > 0 ? item.width / item.str.length : group.height * 0.48;
      const gap = prev ? item.x - prev.xEnd : Infinity;
      // Split into separate table cells when horizontal gap exceeds ~2.4 average characters or 11pt
      const cellSplitThreshold = Math.max(11, avgCharW * 2.4);
      if (prev && gap < cellSplitThreshold) {
        const needsSpace = gap > avgCharW * 0.2 && !prev.text.endsWith(' ') && !item.str.startsWith(' ');
        prev.text = `${prev.text}${needsSpace ? ' ' : ''}${item.str}`;
        prev.xEnd = Math.max(prev.xEnd, item.x + item.width);
      } else {
        cells.push({
          text: item.str.trim(),
          xStart: item.x,
          xEnd: item.x + Math.max(item.width, item.str.length * avgCharW),
        });
      }
    }
    return {
      y: group.y,
      height: group.height,
      cells: cells.filter((c) => c.text.trim().length > 0),
    };
  });
}

function isHeadingLine(line: PdfVisualLine, medianHeight: number): boolean {
  if (line.cells.length !== 1) return false;
  const text = line.cells[0].text.trim();
  if (text.length < 2 || text.length > 120) return false;
  if (line.height >= medianHeight * 1.18) return true;
  if (/^(\d+(\.\d+)*\.?\s+)?[A-Z][A-Z0-9\s\-:&/]{3,60}$/.test(text) && !text.endsWith('.')) {
    return true;
  }
  return false;
}

export async function parsePdfBuffer(buffer: Buffer): Promise<ParsedDocument> {
  // Dynamic import of pdfjs-dist legacy Node build
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;

  const pageLinesList: PdfVisualLine[][] = [];
  const allHeights: number[] = [];

  for (let p = 1; p <= pageCount; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const rawItems: Array<{ str: string; x: number; y: number; width: number; height: number }> = [];

    for (const item of content.items) {
      if ('str' in item && typeof item.str === 'string' && item.str.trim().length > 0) {
        const transform = item.transform as number[];
        const height = Math.abs(transform[3]) || Math.abs(transform[0]) || 10;
        rawItems.push({
          str: item.str,
          x: transform[4],
          y: transform[5],
          width: typeof item.width === 'number' ? item.width : 0,
          height,
        });
        allHeights.push(height);
      }
    }
    pageLinesList.push(buildVisualLines(rawItems));
  }

  allHeights.sort((a, b) => a - b);
  const medianHeight = allHeights.length > 0 ? allHeights[Math.floor(allHeights.length / 2)] : 10;

  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let tableCount = 0;

  for (let pageIdx = 0; pageIdx < pageLinesList.length; pageIdx++) {
    const pageNum = pageIdx + 1;
    const lines = pageLinesList[pageIdx];
    let i = 0;
    let paragraphBuffer: string[] = [];

    const flushParagraph = () => {
      if (paragraphBuffer.length > 0) {
        blocks.push({
          type: 'paragraph',
          page: pageNum,
          sectionTitle: currentSection,
          text: paragraphBuffer.join('\n').trim(),
        });
        paragraphBuffer = [];
      }
    };

    while (i < lines.length) {
      const line = lines[i];

      // Detect run of multi-cell lines forming a table
      if (line.cells.length >= 2) {
        let j = i;
        while (j < lines.length && lines[j].cells.length >= 2) {
          j++;
        }
        const candidateLines = lines.slice(i, j);
        const colAnchors = clusterColumns(candidateLines);

        // Confirm genuine table (>= 2 rows and >= 2 distinct columns)
        if (candidateLines.length >= 2 && colAnchors.length >= 2) {
          flushParagraph();
          const rows = candidateLines.map((cl) => mapLineToColumns(cl, colAnchors));
          const mdTable = rowsToMarkdownTable(rows);
          if (mdTable) {
            tableCount++;
            blocks.push({
              type: 'table',
              page: pageNum,
              sectionTitle: currentSection,
              text: mdTable,
            });
          }
          i = j;
          continue;
        }
      }

      if (isHeadingLine(line, medianHeight)) {
        flushParagraph();
        const headingText = line.cells.map((c) => c.text).join(' ').trim();
        currentSection = headingText;
        blocks.push({
          type: 'heading',
          page: pageNum,
          sectionTitle: currentSection,
          text: headingText,
        });
        i++;
        continue;
      }

      const joined = line.cells.map((c) => c.text).join('  ').trim();
      if (joined) {
        paragraphBuffer.push(joined);
      }
      i++;
    }

    flushParagraph();
  }

  const fullText = blocks.map((b) => (b.type === 'heading' ? `## ${b.text}` : b.text)).join('\n\n');
  return { pageCount, tableCount, blocks, fullText };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

export async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const result = await mammoth.convertToHtml({ buffer });
  const html = result.value || '';

  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let tableCount = 0;

  // Match top-level headings, tables, paragraphs, and list items sequentially
  const tokenRegex = /<(h[1-6]|table|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];

    if (tag.startsWith('h')) {
      const text = stripTags(inner);
      if (text) {
        currentSection = text;
        blocks.push({ type: 'heading', page: 1, sectionTitle: currentSection, text });
      }
    } else if (tag === 'table') {
      const rowMatches = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
      const rows: string[][] = [];
      for (const rm of rowMatches) {
        const cellMatches = [...rm[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)];
        const row = cellMatches.map((cm) => stripTags(cm[1]));
        if (row.some((c) => c.length > 0)) {
          rows.push(row);
        }
      }
      const mdTable = rowsToMarkdownTable(rows);
      if (mdTable) {
        tableCount++;
        blocks.push({ type: 'table', page: 1, sectionTitle: currentSection, text: mdTable });
      }
    } else {
      const text = stripTags(inner);
      if (text) {
        blocks.push({
          type: 'paragraph',
          page: 1,
          sectionTitle: currentSection,
          text: tag === 'li' ? `- ${text}` : text,
        });
      }
    }
  }

  if (blocks.length === 0) {
    const rawText = await mammoth.extractRawText({ buffer });
    const text = rawText.value.trim();
    if (text) {
      blocks.push({ type: 'paragraph', page: 1, sectionTitle: null, text });
    }
  }

  const fullText = blocks.map((b) => (b.type === 'heading' ? `## ${b.text}` : b.text)).join('\n\n');
  return { pageCount: 1, tableCount, blocks, fullText };
}

export function parseCsvText(raw: string, delimiter = ','): ParsedDocument {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        if (row.some((c) => c.length > 0)) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  const mdTable = rowsToMarkdownTable(rows);
  const blocks: ParsedBlock[] = mdTable
    ? [{ type: 'table', page: 1, sectionTitle: 'Table Data', text: mdTable }]
    : [];

  return {
    pageCount: 1,
    tableCount: mdTable ? 1 : 0,
    blocks,
    fullText: mdTable,
  };
}

export function parseMarkdownOrText(raw: string): ParsedDocument {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedBlock[] = [];
  let currentSection: string | null = null;
  let tableCount = 0;
  let i = 0;
  let para: string[] = [];

  const flushPara = () => {
    const text = para.join('\n').trim();
    if (text) {
      blocks.push({ type: 'paragraph', page: 1, sectionTitle: currentSection, text });
    }
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      currentSection = headingMatch[1].trim();
      blocks.push({ type: 'heading', page: 1, sectionTitle: currentSection, text: currentSection });
      i++;
      continue;
    }

    // Markdown pipe table detection
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\s*\|[\s\-:|]+\|\s*$/.test(lines[i + 1])) {
      flushPara();
      const tableLines: string[] = [line.trim()];
      let j = i + 1;
      while (j < lines.length && lines[j].trim().startsWith('|')) {
        tableLines.push(lines[j].trim());
        j++;
      }
      tableCount++;
      blocks.push({
        type: 'table',
        page: 1,
        sectionTitle: currentSection,
        text: tableLines.join('\n'),
      });
      i = j;
      continue;
    }

    if (line.trim() === '') {
      flushPara();
    } else {
      para.push(line);
    }
    i++;
  }
  flushPara();

  return {
    pageCount: 1,
    tableCount,
    blocks,
    fullText: blocks.map((b) => (b.type === 'heading' ? `## ${b.text}` : b.text)).join('\n\n'),
  };
}

export async function parseUploadedDocument(
  buffer: Buffer,
  filename: string,
  mimeType: string,
): Promise<ParsedDocument> {
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    return parsePdfBuffer(buffer);
  }
  if (
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return parseDocxBuffer(buffer);
  }
  if (ext === '.csv' || mimeType === 'text/csv') {
    return parseCsvText(buffer.toString('utf8'), ',');
  }
  if (ext === '.tsv' || mimeType === 'text/tab-separated-values') {
    return parseCsvText(buffer.toString('utf8'), '\t');
  }
  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.json' || mimeType.startsWith('text/')) {
    return parseMarkdownOrText(buffer.toString('utf8'));
  }

  throw new Error(`Unsupported file type "${ext || mimeType}". Supported formats: PDF, DOCX, CSV, TSV, MD, TXT.`);
}
