import path from 'node:path';
import dotenv from 'dotenv';

// Load root .env if present, then local .env
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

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
      ? path.resolve(process.cwd(), process.env.DATA_DIR)
      : path.resolve(process.cwd(), '../../data'));

  return {
    port: overrides.port ?? Number(process.env.PORT || 4000),
    jwtSecret: overrides.jwtSecret ?? (process.env.JWT_SECRET || 'dev-insecure-change-me-in-production-32chars'),
    geminiApiKey: overrides.geminiApiKey ?? (process.env.GEMINI_API_KEY || ''),
    geminiChatModel: overrides.geminiChatModel ?? (process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash'),
    geminiEmbeddingModel: overrides.geminiEmbeddingModel ?? (process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001'),
    dataDir,
    dbPath: overrides.dbPath ?? path.join(dataDir, 'app.db'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    corsOrigin: overrides.corsOrigin ?? (process.env.CORS_ORIGIN || 'http://localhost:3000'),
    maxUploadBytes: overrides.maxUploadBytes ?? Number(process.env.MAX_UPLOAD_BYTES || 25 * 1024 * 1024),
    cookieSecure: overrides.cookieSecure ?? (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === 'true'),
  };
}
