import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DocumentBriefDTO } from '@virallens/shared';
import { createApp, type AppDependencies } from '../app';
import { loadConfig } from '../config';
import {
  buildHeuristicBrief,
  normalizeVector,
  type AiProvider,
  type GroundedAnswerResult,
  type RetrievedEvidence,
} from '../services/geminiService';

/**
 * Deterministic local embedding function (128-dim hashed character/word trigram + token projection)
 * so tests exercise real cosine similarity + FTS5 hybrid RRF without hitting external APIs.
 */
export function deterministicEmbedding(text: string, dims = 128): number[] {
  const vec = new Array<number>(dims).fill(0);
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  for (const word of words) {
    let h = 2166136261;
    for (let i = 0; i < word.length; i++) {
      h ^= word.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    vec[idx] += 1;
  }
  return normalizeVector(vec);
}

export class MockAiProvider implements AiProvider {
  public calls: Array<{ question: string; evidence: RetrievedEvidence[] }> = [];
  public customAnswerFn?: (input: {
    question: string;
    evidenceBlocks: RetrievedEvidence[];
  }) => GroundedAnswerResult;

  isConfigured(): boolean {
    return true;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return texts.map((t) => deterministicEmbedding(t));
  }

  async embedQuery(text: string): Promise<number[]> {
    return deterministicEmbedding(text);
  }

  async generateDocumentBrief(
    docTitle: string,
    sampleText: string,
    stats: { pageCount: number; tableCount: number },
  ): Promise<DocumentBriefDTO> {
    return buildHeuristicBrief(docTitle, sampleText, stats);
  }

  async answerGroundedQuestion(input: {
    question: string;
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
    evidenceBlocks: RetrievedEvidence[];
  }): Promise<GroundedAnswerResult> {
    this.calls.push({ question: input.question, evidence: input.evidenceBlocks });
    if (this.customAnswerFn) {
      return this.customAnswerFn({
        question: input.question,
        evidenceBlocks: input.evidenceBlocks,
      });
    }

    const top = input.evidenceBlocks[0];
    if (!top) {
      return {
        groundingStatus: 'abstained',
        answer: 'No relevant evidence found.',
        abstentionReason: 'No evidence provided.',
        citations: [],
      };
    }

    const firstMeaningfulLine = top.content
      .replace(/^\[Section:[^\]]+\]\n?/, '')
      .trim()
      .slice(0, 180);

    return {
      groundingStatus: 'grounded',
      answer: `Based on your document [${top.evidenceIndex}], ${firstMeaningfulLine}`,
      abstentionReason: null,
      citations: [
        {
          evidenceIndex: top.evidenceIndex,
          quote: firstMeaningfulLine,
        },
      ],
    };
  }
}

export function createTestHarness(ai = new MockAiProvider()): {
  deps: AppDependencies;
  ai: MockAiProvider;
  tmpDir: string;
  cleanup: () => void;
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virallens-test-'));
  const config = loadConfig({
    dataDir: tmpDir,
    dbPath: path.join(tmpDir, 'test.db'),
    uploadsDir: path.join(tmpDir, 'uploads'),
    jwtSecret: 'test-secret-key-for-unit-tests-only',
    geminiApiKey: 'test-key',
  });

  const deps = createApp(config, { ai });

  return {
    deps,
    ai,
    tmpDir,
    cleanup: () => {
      try {
        deps.db.close();
      } catch {
        // ignore
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}
