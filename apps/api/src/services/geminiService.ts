import { GoogleGenAI } from '@google/genai';
import type { DocumentBriefDTO, GroundingStatus } from '@virallens/shared';
import type { AppConfig } from '../config';

export interface RetrievedEvidence {
  evidenceIndex: number;
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  versionNumber: number;
  pageStart: number;
  pageEnd: number;
  sectionTitle: string | null;
  isTable: boolean;
  content: string;
  score: number;
}

export interface GroundedAnswerCitation {
  evidenceIndex: number;
  quote: string;
}

export interface GroundedAnswerResult {
  groundingStatus: GroundingStatus;
  answer: string;
  abstentionReason: string | null;
  citations: GroundedAnswerCitation[];
}

export interface AiProvider {
  isConfigured(): boolean;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
  generateDocumentBrief(docTitle: string, sampleText: string, stats: { pageCount: number; tableCount: number }): Promise<DocumentBriefDTO>;
  answerGroundedQuestion(input: {
    question: string;
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
    evidenceBlocks: RetrievedEvidence[];
  }): Promise<GroundedAnswerResult>;
}

export function normalizeVector(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

export function buildHeuristicBrief(
  docTitle: string,
  sampleText: string,
  stats: { pageCount: number; tableCount: number },
): DocumentBriefDTO {
  const lines = sampleText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const headings = lines
    .filter((l) => l.startsWith('## '))
    .map((l) => l.replace(/^##\s+/, ''))
    .slice(0, 5);
  const firstSentences = lines
    .filter((l) => !l.startsWith('## ') && !l.startsWith('|'))
    .slice(0, 3)
    .join(' ')
    .slice(0, 260);

  return {
    docType: stats.tableCount > 0 ? 'Structured / Tabular Document' : 'Text Document',
    summary: firstSentences
      ? `${docTitle} (${stats.pageCount} page${stats.pageCount === 1 ? '' : 's'}, ${stats.tableCount} table${stats.tableCount === 1 ? '' : 's'}): ${firstSentences}`
      : `${docTitle} containing ${stats.pageCount} page(s) and ${stats.tableCount} table(s).`,
    keyTopics: headings.length > 0 ? headings : ['Document Overview'],
    keyEntities: [],
    suggestedQuestions: [
      `What are the main conclusions or rules in ${docTitle}?`,
      stats.tableCount > 0
        ? `Summarize the key numbers or rows in the tables of ${docTitle}.`
        : `What obligations, deadlines, or dates are mentioned in ${docTitle}?`,
      `Who is this document written for and what does it cover?`,
    ],
  };
}

const BRIEF_JSON_SCHEMA = {
  type: 'object',
  properties: {
    docType: { type: 'string', description: 'Short category like Contract, Policy, Financial Report, Technical Manual, Invoice' },
    summary: { type: 'string', description: '2-3 sentence objective executive summary of what this document contains' },
    keyTopics: { type: 'array', items: { type: 'string' }, description: '3 to 6 concise topic tags' },
    keyEntities: { type: 'array', items: { type: 'string' }, description: 'Up to 6 key organizations, dates, amounts, or terms' },
    suggestedQuestions: { type: 'array', items: { type: 'string' }, description: '3 concrete questions a reader can ask this document' },
  },
  required: ['docType', 'summary', 'keyTopics', 'keyEntities', 'suggestedQuestions'],
};

const GROUNDED_QA_JSON_SCHEMA = {
  type: 'object',
  properties: {
    groundingStatus: {
      type: 'string',
      enum: ['grounded', 'partial', 'abstained'],
      description: 'grounded if fully answered by evidence; partial if only partially covered; abstained if evidence does not answer the question',
    },
    answer: {
      type: 'string',
      description: 'Answer in clean Markdown using inline citations like [1], [2]. If abstained, clearly state what is missing without guessing.',
    },
    abstentionReason: {
      type: ['string', 'null'],
      description: 'Null when grounded. Otherwise explain what information was missing or ambiguous in the retrieved excerpts.',
    },
    citations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          evidenceIndex: { type: 'integer', description: '1-based index of the cited EVIDENCE block' },
          quote: { type: 'string', description: 'Short verbatim quote or table row copied from that EVIDENCE block supporting the claim' },
        },
        required: ['evidenceIndex', 'quote'],
      },
    },
  },
  required: ['groundingStatus', 'answer', 'abstentionReason', 'citations'],
};

export class AiServiceUnavailableError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.statusCode = statusCode;
  }
}

function isTransientAiError(err: unknown): { transient: boolean; status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  let status = (err as { status?: number })?.status ?? 0;
  let cleanMessage = msg;

  if (msg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg) as { error?: { code?: number; message?: string; status?: string } };
      if (parsed.error?.code) status = parsed.error.code;
      if (parsed.error?.message) cleanMessage = parsed.error.message;
    } catch {
      // ignore non-JSON
    }
  }

  const transient =
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND|high demand|overloaded|try again later|rate limit|timeout|aborted/i.test(
      msg,
    );

  return { transient, status: status || 503, message: cleanMessage };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GeminiAiProvider implements AiProvider {
  private readonly client: GoogleGenAI | null;
  private readonly chatModel: string;
  private readonly embeddingModel: string;

  constructor(config: Pick<AppConfig, 'geminiApiKey' | 'geminiChatModel' | 'geminiEmbeddingModel'>) {
    this.chatModel = config.geminiChatModel;
    this.embeddingModel = config.geminiEmbeddingModel;
    this.client = config.geminiApiKey ? new GoogleGenAI({ apiKey: config.geminiApiKey }) : null;
  }

  private getFallbackChatModels(): string[] {
    return Array.from(new Set([this.chatModel, 'gemini-3.5-flash-lite', 'gemini-flash-latest']));
  }

  private async generateWithFallback(
    buildParams: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
  ) {
    if (!this.client) throw new Error('Gemini client not initialized.');
    const models = this.getFallbackChatModels();
    let lastErr: unknown;

    for (const model of models) {
      try {
        const params = buildParams(model);
        return await this.client.models.generateContent({
          ...params,
          config: {
            ...params.config,
            httpOptions: {
              ...params.config?.httpOptions,
              timeout: 20_000,
            },
          },
        });
      } catch (err) {
        lastErr = err;
        const info = isTransientAiError(err);
        console.warn(`[Gemini] Model "${model}" failed (${info.status}): ${info.message}`);
        if (!info.transient) {
          throw new AiServiceUnavailableError(info.message, info.status >= 400 ? info.status : 502);
        }
      }
    }

    const info = isTransientAiError(lastErr);
    throw new AiServiceUnavailableError(
      `Gemini is temporarily busy (${info.message}). Please retry in a few seconds.`,
      info.status === 429 ? 429 : 503,
    );
  }

  private async embedWithRetry(params: Parameters<GoogleGenAI['models']['embedContent']>[0]) {
    if (!this.client) throw new Error('Gemini client not initialized.');
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.client.models.embedContent(params);
      } catch (err) {
        lastErr = err;
        const info = isTransientAiError(err);
        if (!info.transient || attempt === 2) break;
        await sleep(700 * (attempt + 1));
      }
    }
    throw lastErr;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (!this.client || texts.length === 0) return [];
    const results: number[][] = [];
    const batchSize = 40;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const response = await this.embedWithRetry({
        model: this.embeddingModel,
        contents: batch,
        config: {
          outputDimensionality: 768,
          taskType: 'RETRIEVAL_DOCUMENT',
        },
      });
      const embeddings = response.embeddings ?? [];
      for (const emb of embeddings) {
        results.push(normalizeVector(emb.values ?? []));
      }
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    if (!this.client) return [];
    const response = await this.embedWithRetry({
      model: this.embeddingModel,
      contents: text,
      config: {
        outputDimensionality: 768,
        taskType: 'RETRIEVAL_QUERY',
      },
    });
    const values = response.embeddings?.[0]?.values ?? [];
    return normalizeVector(values);
  }

  async generateDocumentBrief(
    docTitle: string,
    sampleText: string,
    stats: { pageCount: number; tableCount: number },
  ): Promise<DocumentBriefDTO> {
    if (!this.client) {
      return buildHeuristicBrief(docTitle, sampleText, stats);
    }

    try {
      const truncated = sampleText.slice(0, 14000);
      const response = await this.generateWithFallback((model) => ({
        model,
        contents: [
          `Analyze this uploaded document so an unfamiliar user immediately knows what is inside it.`,
          `Filename: ${docTitle}`,
          `Stats: ${stats.pageCount} page(s), ${stats.tableCount} detected table(s).`,
          `Document excerpt:\n"""\n${truncated}\n"""`,
        ].join('\n\n'),
        config: {
          systemInstruction:
            'You summarize uploaded documents accurately and concisely using only the provided text. Never invent facts not present in the excerpt.',
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseJsonSchema: BRIEF_JSON_SCHEMA,
        },
      }));

      const raw = response.text?.trim();
      if (!raw) return buildHeuristicBrief(docTitle, sampleText, stats);
      const parsed = JSON.parse(raw) as DocumentBriefDTO;
      return {
        docType: parsed.docType || 'Document',
        summary: parsed.summary || buildHeuristicBrief(docTitle, sampleText, stats).summary,
        keyTopics: Array.isArray(parsed.keyTopics) ? parsed.keyTopics.slice(0, 6) : [],
        keyEntities: Array.isArray(parsed.keyEntities) ? parsed.keyEntities.slice(0, 6) : [],
        suggestedQuestions: Array.isArray(parsed.suggestedQuestions) ? parsed.suggestedQuestions.slice(0, 3) : [],
      };
    } catch {
      return buildHeuristicBrief(docTitle, sampleText, stats);
    }
  }

  async answerGroundedQuestion(input: {
    question: string;
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
    evidenceBlocks: RetrievedEvidence[];
  }): Promise<GroundedAnswerResult> {
    if (!this.client) {
      throw new Error('GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to your .env file to enable grounded answers.');
    }

    const formattedEvidence = input.evidenceBlocks
      .map((ev) => {
        const pageLabel = ev.pageStart === ev.pageEnd ? `Page ${ev.pageStart}` : `Pages ${ev.pageStart}-${ev.pageEnd}`;
        const sectionLabel = ev.sectionTitle ? ` | Section: ${ev.sectionTitle}` : '';
        const typeLabel = ev.isTable ? ' | Format: Table' : '';
        return `[EVIDENCE ${ev.evidenceIndex}]\nDocument: ${ev.documentTitle} (v${ev.versionNumber})\nLocation: ${pageLabel}${sectionLabel}${typeLabel}\nContent:\n${ev.content}`;
      })
      .join('\n\n---\n\n');

    const recentHistory = input.conversationHistory
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n');

    const prompt = [
      recentHistory ? `Recent conversation context:\n${recentHistory}\n` : '',
      `User Question: ${input.question}`,
      `\nRetrieved Evidence Blocks:\n${formattedEvidence}`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await this.generateWithFallback((model) => ({
      model,
      contents: prompt,
      config: {
        systemInstruction: [
          'You are a strict, evidence-grounded document analyst.',
          'RULES:',
          '1. Answer ONLY using facts explicitly stated in the provided [EVIDENCE N] blocks. Never use outside knowledge, assumptions, or guesswork.',
          '2. A wrong answer is worse than no answer. If the evidence does not clearly contain the answer, set groundingStatus="abstained", explain what was checked and what is missing, and return citations=[].',
          '3. If the evidence answers part of the question but leaves another part unanswered, set groundingStatus="partial", state clearly what IS supported and what is NOT found in the documents.',
          '4. Every factual claim in your answer MUST include an inline bracket citation like [1] or [2] matching the evidenceIndex.',
          '5. For tables, read row and column headers carefully and quote exact values.',
          '6. In citations[], include a short verbatim quote from the referenced [EVIDENCE N] block.',
        ].join('\n'),
        temperature: 0.0,
        responseMimeType: 'application/json',
        responseJsonSchema: GROUNDED_QA_JSON_SCHEMA,
      },
    }));

    const raw = response.text?.trim();
    if (!raw) {
      return {
        groundingStatus: 'abstained',
        answer: 'I could not generate a verified answer from the retrieved excerpts.',
        abstentionReason: 'Empty model response.',
        citations: [],
      };
    }

    const parsed = JSON.parse(raw) as GroundedAnswerResult;
    return {
      groundingStatus: parsed.groundingStatus,
      answer: parsed.answer,
      abstentionReason: parsed.abstentionReason ?? null,
      citations: Array.isArray(parsed.citations) ? parsed.citations : [],
    };
  }
}
