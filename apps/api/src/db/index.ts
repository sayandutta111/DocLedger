import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type AppDatabase = DatabaseSync;

export function createDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  const localSchema = path.resolve(__dirname, 'schema.sql');
  const srcSchema = path.resolve(__dirname, '../../src/db/schema.sql');
  const schemaPath = fs.existsSync(localSchema) ? localSchema : srcSchema;
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);
  return db;
}

export function withTransaction<T>(db: AppDatabase, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

export function encodeEmbedding(vec: number[]): Uint8Array {
  const f32 = new Float32Array(vec);
  return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
}

export function decodeEmbedding(blob: Uint8Array | Buffer | null): number[] | null {
  if (!blob || blob.byteLength === 0) return null;
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  const f32 = new Float32Array(copy.buffer);
  return Array.from(f32);
}
