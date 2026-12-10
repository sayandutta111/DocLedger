import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Express } from 'express';
import { createApp } from '../app';
import { loadConfig } from '../config';
import { MockAiProvider } from './testHelpers';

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

test('Account deletion purges all user records and files while preserving other tenants', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virallens-acct-'));
  const config = loadConfig({
    dataDir: tmpDir,
    dbPath: path.join(tmpDir, 'test.db'),
    uploadsDir: path.join(tmpDir, 'uploads'),
    jwtSecret: 'test-secret-key',
    geminiApiKey: 'test-key',
    maxUploadBytes: 1024, // 1 KB limit to test Multer size enforcement
  });
  const deps = createApp(config, { ai: new MockAiProvider() });
  const { baseUrl, close } = await startServer(deps.app);

  try {
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'User One', email: 'one@example.com', password: 'password123' }),
    });
    const cookieA = extractCookie(regA);
    const { user: userA } = (await regA.json()) as { user: { id: string } };

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'User Two', email: 'two@example.com', password: 'password123' }),
    });
    const cookieB = extractCookie(regB);

    // Oversized upload rejected cleanly by Multer (> 1024 bytes)
    const bigForm = new FormData();
    bigForm.append('file', new Blob(['x'.repeat(2048)], { type: 'text/plain' }), 'too_big.txt');
    const bigRes = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: bigForm,
    });
    assert.equal(bigRes.status, 400);
    const bigErr = (await bigRes.json()) as { error: string };
    assert.match(bigErr.error, /maximum upload size/i);

    // Unsupported extension rejected cleanly
    const exeForm = new FormData();
    exeForm.append('file', new Blob(['binary'], { type: 'application/octet-stream' }), 'malware.exe');
    const exeRes = await fetch(`${baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Cookie: cookieA },
      body: exeForm,
    });
    assert.equal(exeRes.status, 400);
    const exeErr = (await exeRes.json()) as { error: string };
    assert.match(exeErr.error, /Unsupported file type/i);

    // Both users upload small valid documents
    for (const [cookie, name] of [
      [cookieA, 'a.txt'],
      [cookieB, 'b.txt'],
    ] as const) {
      const f = new FormData();
      f.append('file', new Blob([`Private notes for ${name}`], { type: 'text/plain' }), name);
      const r = await fetch(`${baseUrl}/api/documents/upload`, {
        method: 'POST',
        headers: { Cookie: cookie },
        body: f,
      });
      assert.equal(r.status, 201);
    }

    assert.equal(fs.existsSync(path.join(tmpDir, 'uploads', userA.id)), true);

    // User A deletes their account
    const delAcct = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    assert.equal(delAcct.status, 200);

    // User A's folder, DB rows, FTS5 entries, and session are gone
    assert.equal(fs.existsSync(path.join(tmpDir, 'uploads', userA.id)), false);
    const aDocs = deps.db.prepare('SELECT COUNT(*) AS c FROM documents WHERE user_id = ?').get(userA.id) as { c: number };
    const aFts = deps.db.prepare('SELECT COUNT(*) AS c FROM chunks_fts WHERE user_id = ?').get(userA.id) as { c: number };
    assert.equal(aDocs.c, 0);
    assert.equal(aFts.c, 0);

    const meA = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookieA } });
    assert.equal(meA.status, 401);

    // User B's document remains completely untouched
    const listB = await fetch(`${baseUrl}/api/documents`, { headers: { Cookie: cookieB } });
    const listBJson = (await listB.json()) as { documents: Array<{ title: string }> };
    assert.equal(listBJson.documents.length, 1);
    assert.equal(listBJson.documents[0].title, 'b.txt');
  } finally {
    await close();
    try {
      deps.db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
