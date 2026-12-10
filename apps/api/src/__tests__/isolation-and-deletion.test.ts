import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import type { Express } from 'express';
import { createTestHarness } from './testHelpers';

async function startServer(app: Express) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function extractCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'Expected Set-Cookie header');
  return setCookie.split(';')[0];
}

test('Multi-tenant isolation and verifiable hard deletion purge all files, chunks, vectors, and excerpts', async () => {
  const harness = createTestHarness();
  const { baseUrl, close } = await startServer(harness.deps.app);

  try {
    // 1. Register User A and User B
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', password: 'password123' }),
    });
    assert.equal(regA.status, 201);
    const cookieA = extractCookie(regA);

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob', email: 'bob@example.com', password: 'password123' }),
    });
    assert.equal(regB.status, 201);
    const cookieB = extractCookie(regB);

    // 2. Alice uploads a confidential compensation CSV
    const form = new FormData();
    form.append(
      'file',
      new Blob(['Employee,Role,BaseSalary\nAlice,CEO,$310000\nDana,VP,$240000'], { type: 'text/csv' }),
      'Compensation_2026.csv',
    );
    const upA = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: form,
    });
    assert.equal(upA.status, 201);
    const upBody = (await upA.json()) as { document: { id: string; activeVersion: { id: string } } };
    const docId = upBody.document.id;

    // 3. Alice asks a question and gets grounded citation
    const askA = await fetch(`${baseUrl}/api/chat/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ question: 'What is Alice BaseSalary?' }),
    });
    assert.equal(askA.status, 200);
    const askABody = (await askA.json()) as {
      thread: { id: string };
      assistantMessage: { groundingStatus: string; citations: Array<{ chunkId: string; excerpt: string }> };
    };
    assert.equal(askABody.assistantMessage.groundingStatus, 'grounded');
    assert.ok(askABody.assistantMessage.citations.length >= 1);
    const chunkId = askABody.assistantMessage.citations[0].chunkId;

    // 4. Bob MUST NOT see, preview, inspect, query, or delete Alice's data
    const listB = await fetch(`${baseUrl}/api/documents`, { headers: { Cookie: cookieB } });
    const listBBody = (await listB.json()) as { documents: unknown[] };
    assert.equal(listBBody.documents.length, 0);

    const previewB = await fetch(`${baseUrl}/api/documents/${docId}/preview`, { headers: { Cookie: cookieB } });
    assert.equal(previewB.status, 404);

    const chunkB = await fetch(`${baseUrl}/api/documents/chunks/${chunkId}`, { headers: { Cookie: cookieB } });
    assert.equal(chunkB.status, 404);

    const delB = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieB },
    });
    assert.equal(delB.status, 404);

    const askBScoped = await fetch(`${baseUrl}/api/chat/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ question: 'What is Alice BaseSalary?', documentIds: [docId] }),
    });
    assert.equal(askBScoped.status, 404);

    const askBUnscoped = await fetch(`${baseUrl}/api/chat/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieB },
      body: JSON.stringify({ question: 'What is Alice BaseSalary?' }),
    });
    assert.equal(askBUnscoped.status, 200);
    const askBBody = (await askBUnscoped.json()) as {
      assistantMessage: { groundingStatus: string; citations: unknown[] };
    };
    assert.equal(askBBody.assistantMessage.groundingStatus, 'abstained');
    assert.equal(askBBody.assistantMessage.citations.length, 0);

    // 5. Verify raw file exists on disk before deletion
    const verRow = harness.deps.db
      .prepare('SELECT storage_path FROM document_versions WHERE document_id = ?')
      .get(docId) as { storage_path: string };
    const absFilePath = `${harness.tmpDir}/uploads/${verRow.storage_path}`;
    assert.equal(fs.existsSync(absFilePath), true);

    // 6. Alice hard-deletes her document
    const delA = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    assert.equal(delA.status, 200);
    const delABody = (await delA.json()) as {
      receipt: { deletedFiles: number; deletedChunks: number; deletedVersions: number };
    };
    assert.equal(delABody.receipt.deletedFiles, 1);
    assert.equal(delABody.receipt.deletedVersions, 1);
    assert.ok(delABody.receipt.deletedChunks >= 1);

    // 7. Verify physical file, DB rows, FTS5 rows, and chat citation excerpts are ALL gone!
    assert.equal(fs.existsSync(absFilePath), false, 'Raw file must be removed from disk');
    const remainingDocs = harness.deps.db.prepare('SELECT COUNT(*) AS c FROM documents WHERE id = ?').get(docId) as { c: number };
    const remainingChunks = harness.deps.db.prepare('SELECT COUNT(*) AS c FROM chunks WHERE document_id = ?').get(docId) as { c: number };
    const remainingFts = harness.deps.db.prepare('SELECT COUNT(*) AS c FROM chunks_fts WHERE document_id = ?').get(docId) as { c: number };
    assert.equal(remainingDocs.c, 0);
    assert.equal(remainingChunks.c, 0);
    assert.equal(remainingFts.c, 0);

    const threadAfter = await fetch(`${baseUrl}/api/chat/threads/${askABody.thread.id}`, {
      headers: { Cookie: cookieA },
    });
    const threadData = (await threadAfter.json()) as {
      messages: Array<{ citations: Array<{ deleted?: boolean; excerpt: string; documentTitle: string }> }>;
    };
    const redactedCit = threadData.messages[1].citations[0];
    assert.equal(redactedCit.deleted, true);
    assert.equal(redactedCit.documentTitle, '[Deleted document]');
    assert.doesNotMatch(redactedCit.excerpt, /310000/);

    // Subsequent question abstains cleanly
    const askAAfter = await fetch(`${baseUrl}/api/chat/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ question: 'What is Alice BaseSalary?' }),
    });
    const askAAfterBody = (await askAAfter.json()) as {
      assistantMessage: { groundingStatus: string; citations: unknown[] };
    };
    assert.equal(askAAfterBody.assistantMessage.groundingStatus, 'abstained');
    assert.equal(askAAfterBody.assistantMessage.citations.length, 0);
  } finally {
    await close();
    harness.cleanup();
  }
});
