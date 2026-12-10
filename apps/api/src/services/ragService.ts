import type { CitationDTO, GroundingStatus } from '@virallens/shared';
import type { AiProvider, RetrievedEvidence } from './geminiService';
import type { RetrievalService } from './retrievalService';

export interface RagOutput {
  answer: string;
  groundingStatus: GroundingStatus;
  abstentionReason: string | null;
  citations: CitationDTO[];
}

function makeExcerpt(content: string, quote: string): string {
  const cleanQuote = quote.trim();
  if (cleanQuote.length >= 12) {
    return cleanQuote.length > 360 ? `${cleanQuote.slice(0, 357)}...` : cleanQuote;
  }
  const stripped = content.replace(/^\[Section:[^\]]+\]\n?/, '').trim();
  return stripped.length > 360 ? `${stripped.slice(0, 357)}...` : stripped;
}

export class RagService {
  constructor(
    private readonly retrieval: RetrievalService,
    private readonly ai: AiProvider,
  ) {}

  async ask(params: {
    userId: string;
    question: string;
    documentIds?: string[] | null;
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  }): Promise<RagOutput> {
    const { evidence, hasAnyActiveDocs } = await this.retrieval.retrieve({
      userId: params.userId,
      question: params.question,
      documentIds: params.documentIds,
      limit: 8,
    });

    if (!hasAnyActiveDocs) {
      return {
        answer:
          'You have no active documents in this scope yet. Upload a document (PDF, DOCX, CSV, MD, or TXT) to start asking questions.',
        groundingStatus: 'abstained',
        abstentionReason: 'No active documents available in your workspace.',
        citations: [],
      };
    }

    if (evidence.length === 0) {
      return {
        answer:
          "I couldn't find any relevant passages in your active documents to answer this question. Rather than guessing, I'm abstaining — try rephrasing with specific terms or check if the relevant document has been uploaded.",
        groundingStatus: 'abstained',
        abstentionReason: 'No retrieved chunks met the hybrid relevance threshold.',
        citations: [],
      };
    }

    const llmResult = await this.ai.answerGroundedQuestion({
      question: params.question,
      conversationHistory: params.conversationHistory,
      evidenceBlocks: evidence,
    });

    const evidenceByIndex = new Map<number, RetrievedEvidence>();
    for (const ev of evidence) {
      evidenceByIndex.set(ev.evidenceIndex, ev);
    }

    // Verify every citation maps to an actual retrieved chunk; deduplicate by chunkId
    const verifiedCitations: CitationDTO[] = [];
    const seenEvidenceIdx = new Set<number>();

    for (const rawCit of llmResult.citations) {
      if (seenEvidenceIdx.has(rawCit.evidenceIndex)) continue;
      const ev = evidenceByIndex.get(rawCit.evidenceIndex);
      if (!ev) continue;
      seenEvidenceIdx.add(rawCit.evidenceIndex);
      verifiedCitations.push({
        index: ev.evidenceIndex,
        documentId: ev.documentId,
        documentVersionId: ev.documentVersionId,
        chunkId: ev.chunkId,
        documentTitle: ev.documentTitle,
        versionNumber: ev.versionNumber,
        pageStart: ev.pageStart,
        pageEnd: ev.pageEnd,
        sectionTitle: ev.sectionTitle,
        isTable: ev.isTable,
        excerpt: makeExcerpt(ev.content, rawCit.quote || ''),
        score: ev.score,
      });
    }

    // Safety invariant: if the model claims grounded/partial without any valid verified citation, abstain!
    if (llmResult.groundingStatus !== 'abstained' && verifiedCitations.length === 0) {
      return {
        answer:
          'I could not verify a specific supporting passage in your documents for this question, so I am abstaining to avoid giving an ungrounded answer.',
        groundingStatus: 'abstained',
        abstentionReason: 'Model output lacked verifiable citations to retrieved chunks.',
        citations: [],
      };
    }

    return {
      answer: llmResult.answer,
      groundingStatus: llmResult.groundingStatus,
      abstentionReason: llmResult.abstentionReason,
      citations: llmResult.groundingStatus === 'abstained' ? [] : verifiedCitations,
    };
  }
}
