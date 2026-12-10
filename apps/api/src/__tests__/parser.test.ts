import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { chunkParsedDocument } from '../services/chunkerService';
import { parseCsvText, parseUploadedDocument } from '../services/parserService';

test('PDF geometric parser reconstructs multi-column table with sparse cells and section headings', async () => {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([600, 750]);

  // Heading (larger font)
  page.drawText('2. Pricing Schedule', { x: 50, y: 700, size: 16, font: bold });
  page.drawText('The following fees apply per region.', { x: 50, y: 670, size: 10, font });

  // Table header row
  page.drawText('Plan Tier', { x: 50, y: 635, size: 10, font: bold });
  page.drawText('Monthly Fee', { x: 220, y: 635, size: 10, font: bold });
  page.drawText('Included Seats', { x: 380, y: 635, size: 10, font: bold });

  // Row 1
  page.drawText('Starter', { x: 50, y: 615, size: 10, font });
  page.drawText('$49', { x: 220, y: 615, size: 10, font });
  page.drawText('5 seats', { x: 380, y: 615, size: 10, font });

  // Row 2 with sparse middle cell!
  page.drawText('Enterprise', { x: 50, y: 595, size: 10, font });
  page.drawText('Unlimited', { x: 380, y: 595, size: 10, font });

  const bytes = await pdfDoc.save();
  const parsed = await parseUploadedDocument(Buffer.from(bytes), 'pricing.pdf', 'application/pdf');

  assert.equal(parsed.pageCount, 1);
  assert.equal(parsed.tableCount, 1);

  const tableBlock = parsed.blocks.find((b) => b.type === 'table');
  assert.ok(tableBlock, 'Expected a detected table block');
  assert.equal(tableBlock.sectionTitle, '2. Pricing Schedule');
  assert.match(tableBlock.text, /\| Plan Tier \| Monthly Fee \| Included Seats \|/);
  assert.match(tableBlock.text, /\| Starter \| \$49 \| 5 seats \|/);
  // Verify sparse middle column stayed empty instead of shifting "Unlimited" into Monthly Fee!
  assert.match(tableBlock.text, /\| Enterprise \|  \| Unlimited \|/);
});

test('Chunker splits huge CSV tables along row boundaries and repeats the Markdown header', () => {
  const header = 'ID,Department,Budget';
  const rows = Array.from({ length: 120 }, (_, i) => `ROW-${i + 1},Engineering Team ${i + 1},$${(i + 1) * 1000}`);
  const csv = [header, ...rows].join('\n');

  const parsed = parseCsvText(csv);
  const chunks = chunkParsedDocument(parsed);

  assert.ok(chunks.length >= 2, 'Expected large table to split into multiple chunks');
  for (const chunk of chunks) {
    assert.equal(chunk.isTable, true);
    assert.match(chunk.content, /\| ID \| Department \| Budget \|/, 'Every split chunk must repeat table header');
  }
});
