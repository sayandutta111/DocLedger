import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestHarness } from './testHelpers';

test('Uploading a newer version supersedes the old version and prevents stale retrieval', async () => {
  const harness = createTestHarness();
  try {
    const { user } = harness.deps.authService.register({
      name: 'Taylor',
      email: 'taylor@example.com',
      password: 'password123',
    });

    // Upload v1
    const v1 = await harness.deps.documentService.uploadDocument({
      userId: user.id,
      buffer: Buffer.from('# Refund Policy\nCustomers may request a full refund within 14 days of purchase.'),
      originalFilename: 'Refund_Policy.md',
      mimeType: 'text/markdown',
    });
    assert.equal(v1.isNewVersion, false);
    assert.equal(v1.document.activeVersion.versionNumber, 1);

    const answerV1 = await harness.deps.chatService.askQuestion({
      userId: user.id,
      question: 'How many days is the refund window?',
    });
    assert.equal(answerV1.assistantMessage.groundingStatus, 'grounded');
    assert.match(answerV1.assistantMessage.content, /14 days/);
    assert.equal(answerV1.assistantMessage.citations[0].versionNumber, 1);

    // Upload identical content -> deduplicated cleanly
    const dup = await harness.deps.documentService.uploadDocument({
      userId: user.id,
      buffer: Buffer.from('# Refund Policy\nCustomers may request a full refund within 14 days of purchase.'),
      originalFilename: 'Refund_Policy.md',
      mimeType: 'text/markdown',
    });
    assert.equal(dup.isDuplicateContent, true);
    assert.equal(dup.document.activeVersion.versionNumber, 1);

    // Upload v2 with updated terms
    const v2 = await harness.deps.documentService.uploadDocument({
      userId: user.id,
      buffer: Buffer.from('# Refund Policy\nCustomers may request a full refund within 45 days of purchase.'),
      originalFilename: 'Refund_Policy.md',
      mimeType: 'text/markdown',
    });
    assert.equal(v2.isNewVersion, true);
    assert.equal(v2.document.activeVersion.versionNumber, 2);

    // Verify FTS5 has zero entries for superseded v1
    const versionsData = harness.deps.documentService.getDocumentVersions(user.id, v2.document.id);
    const v1Summary = versionsData.versions.find((v) => v.versionNumber === 1)!;
    const v2Summary = versionsData.versions.find((v) => v.versionNumber === 2)!;
    assert.equal(v1Summary.status, 'superseded');
    assert.equal(v2Summary.status, 'active');

    const v1FtsCount = harness.deps.db
      .prepare('SELECT COUNT(*) AS c FROM chunks_fts WHERE document_version_id = ?')
      .get(v1Summary.id) as { c: number };
    assert.equal(v1FtsCount.c, 0, 'Superseded version must be purged from FTS5 index');

    // Ask again -> must ONLY cite v2 (45 days), never v1 (14 days)
    const answerV2 = await harness.deps.chatService.askQuestion({
      userId: user.id,
      question: 'How many days is the refund window?',
    });
    assert.equal(answerV2.assistantMessage.groundingStatus, 'grounded');
    assert.match(answerV2.assistantMessage.content, /45 days/);
    assert.doesNotMatch(answerV2.assistantMessage.content, /14 days/);
    assert.equal(answerV2.assistantMessage.citations[0].versionNumber, 2);
  } finally {
    harness.cleanup();
  }
});
