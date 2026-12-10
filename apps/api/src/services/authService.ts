import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { UserDTO } from '@virallens/shared';
import type { AppDatabase } from '../db';
import { withTransaction } from '../db';

export interface AuthTokenPayload {
  sub: string;
  email: string;
}

export class AuthError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export class AuthService {
  constructor(
    private readonly db: AppDatabase,
    private readonly jwtSecret: string,
    private readonly uploadsDir: string,
  ) {}

  register(input: { name: string; email: string; password: string }): { user: UserDTO; token: string } {
    const email = input.email.trim().toLowerCase();
    const existing = this.db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      throw new AuthError('An account with this email already exists.', 409);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(input.password);

    this.db
      .prepare('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, input.name.trim(), email, passwordHash, now);

    const user: UserDTO = { id, name: input.name.trim(), email, createdAt: now };
    const token = this.signToken({ sub: id, email });
    return { user, token };
  }

  login(input: { email: string; password: string }): { user: UserDTO; token: string } {
    const email = input.email.trim().toLowerCase();
    const row = this.db
      .prepare('SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?')
      .get(email) as { id: string; name: string; email: string; password_hash: string; created_at: string } | undefined;

    if (!row || !verifyPassword(input.password, row.password_hash)) {
      throw new AuthError('Invalid email or password.', 401);
    }

    const user: UserDTO = {
      id: row.id,
      name: row.name,
      email: row.email,
      createdAt: row.created_at,
    };
    const token = this.signToken({ sub: row.id, email: row.email });
    return { user, token };
  }

  getUserById(userId: string): UserDTO | null {
    const row = this.db
      .prepare('SELECT id, name, email, created_at FROM users WHERE id = ?')
      .get(userId) as { id: string; name: string; email: string; created_at: string } | undefined;
    if (!row) return null;
    return { id: row.id, name: row.name, email: row.email, createdAt: row.created_at };
  }

  signToken(payload: AuthTokenPayload): string {
    return jwt.sign(payload, this.jwtSecret, { expiresIn: '7d' });
  }

  verifyToken(token: string): AuthTokenPayload {
    try {
      const decoded = jwt.verify(token, this.jwtSecret) as jwt.JwtPayload;
      if (!decoded || typeof decoded.sub !== 'string' || typeof decoded.email !== 'string') {
        throw new AuthError('Invalid authentication token.');
      }
      return { sub: decoded.sub, email: decoded.email };
    } catch {
      throw new AuthError('Invalid or expired authentication token.');
    }
  }

  deleteAccount(userId: string): void {
    const fs = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');

    withTransaction(this.db, () => {
      this.db.prepare('DELETE FROM chunks_fts WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    });

    const userUploadDir = path.join(this.uploadsDir, userId);
    if (fs.existsSync(userUploadDir)) {
      fs.rmSync(userUploadDir, { recursive: true, force: true });
    }
  }
}
