import { Router } from 'express';
import { AskQuestionSchema } from '@virallens/shared';
import type { AuthenticatedRequest } from '../middleware/auth';
import type { ChatService } from '../services/chatService';

export function createChatRouter(chatService: ChatService): Router {
  const router = Router();

  router.get('/threads', (req: AuthenticatedRequest, res) => {
    const threads = chatService.listThreads(req.user!.id);
    res.json({ threads });
  });

  router.get('/threads/:id', (req: AuthenticatedRequest, res) => {
    const data = chatService.getThreadMessages(req.user!.id, String(req.params.id));
    res.json(data);
  });

  router.delete('/threads/:id', (req: AuthenticatedRequest, res) => {
    chatService.deleteThread(req.user!.id, String(req.params.id));
    res.json({ ok: true });
  });

  router.post('/ask', async (req: AuthenticatedRequest, res) => {
    const parsed = AskQuestionSchema.parse(req.body);
    const result = await chatService.askQuestion({
      userId: req.user!.id,
      threadId: parsed.threadId,
      question: parsed.question,
      documentIds: parsed.documentIds,
    });
    res.json(result);
  });

  return router;
}
