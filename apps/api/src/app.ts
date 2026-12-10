import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import type { AppConfig } from './config';
import { createDatabase, type AppDatabase } from './db';
import { createRequireAuth } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { createAuthRouter } from './routes/auth';
import { createChatRouter } from './routes/chat';
import { createDocumentsRouter } from './routes/documents';
import { AuthService } from './services/authService';
import { ChatService } from './services/chatService';
import { DocumentService } from './services/documentService';
import { type AiProvider, GeminiAiProvider } from './services/geminiService';
import { RagService } from './services/ragService';
import { RetrievalService } from './services/retrievalService';

export interface AppDependencies {
  db: AppDatabase;
  ai: AiProvider;
  authService: AuthService;
  documentService: DocumentService;
  chatService: ChatService;
  app: Express;
}

export function createApp(config: AppConfig, overrides: { ai?: AiProvider } = {}): AppDependencies {
  const db = createDatabase(config.dbPath);
  const ai = overrides.ai ?? new GeminiAiProvider(config);
  const authService = new AuthService(db, config.jwtSecret, config.uploadsDir);
  const documentService = new DocumentService(db, config.uploadsDir, ai);
  const retrievalService = new RetrievalService(db, ai);
  const ragService = new RagService(retrievalService, ai);
  const chatService = new ChatService(db, ragService);

  const app = express();
  app.use(
    cors({
      origin: config.corsOrigin,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      aiConfigured: ai.isConfigured(),
      chatModel: config.geminiChatModel,
      embeddingModel: config.geminiEmbeddingModel,
    });
  });

  const requireAuth = createRequireAuth(authService);
  app.use('/api/auth', createAuthRouter(authService, config));
  app.use('/api/documents', requireAuth, createDocumentsRouter(documentService, config));
  app.use('/api/chat', requireAuth, createChatRouter(chatService));

  app.use(errorHandler);

  return { db, ai, authService, documentService, chatService, app };
}
