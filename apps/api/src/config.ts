import path from 'node:path';
import dotenv from 'dotenv';

function findRepoRoot(): string {
  // Works from both src/ (apps/api/src) and dist/ (apps/api/dist)
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'package.json');
    if (require('node:fs').existsSync(candidate)) {
      const pkg = JSON.parse(require('node:fs').readFileSync(candidate, 'utf8')) as { workspaces?: unknown };
      if (pkg.workspaces) return dir;
    }
    dir = path.dirname(dir);
  }
  return process.cwd();
}

const REPO_ROOT = findRepoRoot();

// Load env files in priority order (dotenv never overwrites already-set keys):
// shell env > cwd/.env.local > root/.env.local > cwd/.env > root/.env
for (const envPath of [
  path.resolve(process.cwd(), '.env.local'),
  path.join(REPO_ROOT, '.env.local'),
  path.resolve(process.cwd(), '.env'),
  path.join(REPO_ROOT, '.env'),
]) {
  dotenv.config({ path: envPath });
}

export interface AppConfig {
  port: number;
  jwtSecret: string;
  geminiApiKey: string;
  geminiChatModel: string;
  geminiEmbeddingModel: string;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  corsOrigin: string;
  maxUploadBytes: number;
  cookieSecure: boolean;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = overrides.dataDir
    ?? (process.env.DATA_DIR
      ? path.resolve(REPO_ROOT, process.env.DATA_DIR)
      : path.join(REPO_ROOT, 'data'));

  return {
    port: overrides.port ?? Number(process.env.API_PORT || process.env.PORT || 4000),
    jwtSecret: overrides.jwtSecret ?? (process.env.JWT_SECRET || 'dev-insecure-change-me-in-production-32chars'),
    geminiApiKey: overrides.geminiApiKey ?? (process.env.GEMINI_API_KEY || ''),
    geminiChatModel: overrides.geminiChatModel ?? (process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash'),
    geminiEmbeddingModel: overrides.geminiEmbeddingModel ?? (process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001'),
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'app.db'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    corsOrigin: overrides.corsOrigin ?? (process.env.CORS_ORIGIN || 'http://localhost:3000'),
    maxUploadBytes: overrides.maxUploadBytes ?? Number(process.env.MAX_UPLOAD_BYTES || 50 * 1024 * 1024),
    cookieSecure: overrides.cookieSecure ?? (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === 'true'),
  };
}
