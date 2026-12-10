import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestHarness, MockAiProvider } from './testHelpers';

test('RAG abstains on out-of-scope questions and rejects unverified/hallucinated citation indices', async () => {
  const ai = new MockAiProvider();
  const harness = createTestHarness(ai);

  try {
    const { user } = harness.deps.authService.register({
      name: 'Jordan',
      email: 'jordan@example.com',
      password: 'password123',
    });

    await harness.deps.documentService.uploadDocument({
      userId: user.id,
      buffer: Buffer.from('# Security Policy\nAll production databases require AES-256 encryption at rest.'),
      originalFilename: 'Security_Policy.md',
      mimeType: 'text/markdown',
    });

    // 1. Out-of-scope question triggers retrieval abstention gate without calling LLM
    const callsBefore = ai.calls.length;
    const outOfScope = await harness.deps.chatService.askQuestion({
      userId: user.id,
      question: 'What is the cafeteria lunch menu on Fridays?',
    });
    assert.equal(outOfScope.assistantMessage.groundingStatus, 'abstained');
    assert.equal(outOfScope.assistantMessage.citations.length, 0);
    assert.equal(ai.calls.length, callsBefore, 'Retrieval gate should abstain before invoking LLM');

    // 2. If LLM returns a hallucinated citation index (e.g. 99), RagService discards it and forces abstention
    ai.customAnswerFn = () => ({
      groundingStatus: 'grounded',
      answer: 'Databases use AES-256 [99].',
      abstentionReason: null,
      citations: [{ evidenceIndex: 99, quote: 'Fake quote' }],
    });

    const invalidCiteRes = await harness.deps.chatService.askQuestion({
      userId: user.id,
      question: 'What encryption is required for production databases?',
    });
    assert.equal(invalidCiteRes.assistantMessage.groundingStatus, 'abstained');
    assert.equal(invalidCiteRes.assistantMessage.citations.length, 0);
  } finally {
    harness.cleanup();
  }
});
