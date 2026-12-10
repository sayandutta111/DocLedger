import { z } from 'zod';

export const RegisterSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Please enter a valid email address').toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const LoginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

export type UserDTO = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
};

export type DocumentBriefDTO = {
  docType: string;
  summary: string;
  keyTopics: string[];
  keyEntities: string[];
  suggestedQuestions: string[];
};

export type DocumentVersionSummaryDTO = {
  id: string;
  versionNumber: number;
  status: 'active' | 'superseded' | 'failed';
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  pageCount: number;
  tableCount: number;
  chunkCount: number;
  brief: DocumentBriefDTO | null;
  createdAt: string;
};

export type DocumentDTO = {
  id: string;
  title: string;
  normalizedKey: string;
  activeVersion: DocumentVersionSummaryDTO;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CitationDTO = {
  index: number;
  documentId: string | null;
  documentVersionId: string | null;
  chunkId: string | null;
  documentTitle: string;
  versionNumber: number | null;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
  isTable: boolean;
  excerpt: string;
  score: number;
  deleted?: boolean;
};

export type GroundingStatus = 'grounded' | 'partial' | 'abstained';

export type ChatMessageDTO = {
  id: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  groundingStatus: GroundingStatus | null;
  abstentionReason: string | null;
  citations: CitationDTO[];
  createdAt: string;
};

export type ChatThreadDTO = {
  id: string;
  title: string;
  documentIds: string[] | null; // null = search across all active docs
  createdAt: string;
  updatedAt: string;
};

export const AskQuestionSchema = z.object({
  threadId: z.string().uuid().optional(),
  question: z.string().trim().min(1, 'Question cannot be empty').max(4000),
  documentIds: z.array(z.string().uuid()).optional(),
});

export type ChunkInspectionDTO = {
  id: string;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  isTable: boolean;
  content: string;
  prevChunkContent: string | null;
  nextChunkContent: string | null;
};
