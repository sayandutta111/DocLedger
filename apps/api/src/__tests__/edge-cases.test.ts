import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSafeFtsQuery } from '../services/retrievalService';
import { createTestHarness } from './testHelpers';

test('FTS5 query sanitizer handles punctuation/boolean operators safely without throwing', async () => {
  const fts = buildSafeFtsQuery('What is the P1 SLA (99.9%) - NOT standard: cost? OR fee*');
  assert.ok(fts, 'Expected non-null sanitized FTS query');
  assert.doesNotMatch(fts, /[()?:*]/);

  const harness = createTestHarness();
  try {
    const { user } = harness.deps.authService.register({
      name: 'Sam',
      email: 'sam@example.com',
      password: 'password123',
    });

    await harness.deps.documentService.uploadDocument({
      userId: user.id,
      buffer: Buffer.from(
        [
          '# SLA Tiers',
          '| Tier | P1 SLA | Fee |',
          '| --- | --- | --- |',
          '| Enterprise | 99.99% | $1200 |',
          '',
          '| standalone pipe text without table separator',
        ].join('\n'),
      ),
      originalFilename: 'sla.md',
      mimeType: 'text/markdown',
    });

    const res = await harness.deps.chatService.askQuestion({
      userId: user.id,
      question: 'What is Enterprise P1 SLA (99.99%) - NOT standard: fee*?',
    });

    assert.equal(res.assistantMessage.groundingStatus, 'grounded');
    assert.ok(res.assistantMessage.citations.length >= 1);
    assert.equal(res.assistantMessage.citations[0].isTable, true);
  } finally {
    harness.cleanup();
  }
});

test('Chunk inspection returns target passage along with preceding and following context', async () => {
  const harness = createTestHarness();
  try {
    const { user } = harness.deps.authService.register({
      name: 'Morgan',
      email: 'morgan@example.com',
      password: 'password123',
    });

    const uploaded = await harness.deps.documentService.uploadDocument({
      userId: user.id,
      buffer: Buffer.from(
        [
          '# Section One',
          'Opening context paragraph describing scope.',
          '',
          '# Section Two',
          'Core clause: Notice period is 60 calendar days.',
          '',
          '# Section Three',
          'Closing exception: Emergency termination takes 24 hours.',
        ].join('\n'),
      ),
      originalFilename: 'contract.md',
      mimeType: 'text/markdown',
    });

    const preview = harness.deps.documentService.getDocumentPreview(user.id, uploaded.document.id);
    assert.equal(preview.chunks.length, 3);

    const middleChunk = preview.chunks[1];
    const inspection = harness.deps.documentService.getChunkInspection(user.id, middleChunk.id);
    assert.match(inspection.content, /60 calendar days/);
    assert.match(inspection.prevChunkContent ?? '', /Opening context/);
    assert.match(inspection.nextChunkContent ?? '', /24 hours/);
  } finally {
    harness.cleanup();
  }
});
