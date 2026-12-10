import { Router } from 'express';
import multer from 'multer';
import type { AppConfig } from '../config';
import type { AuthenticatedRequest } from '../middleware/auth';
import { BadRequestError, DocumentService } from '../services/documentService';

export function createDocumentsRouter(docService: DocumentService, config: AppConfig): Router {
  const router = Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  router.get('/', (req: AuthenticatedRequest, res) => {
    const documents = docService.listDocuments(req.user!.id);
    res.json({ documents });
  });

  router.post('/upload', upload.single('file'), async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      throw new BadRequestError('No file provided. Send multipart form-data with field "file".');
    }
    const targetDocumentId =
      typeof req.body?.documentId === 'string' && req.body.documentId.trim()
        ? req.body.documentId.trim()
        : undefined;

    const result = await docService.uploadDocument({
      userId: req.user!.id,
      buffer: req.file.buffer,
      originalFilename: req.file.originalname,
      mimeType: req.file.mimetype,
      targetDocumentId,
    });

    res.status(result.isDuplicateContent ? 200 : 201).json(result);
  });

  router.post('/:id/versions', upload.single('file'), async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      throw new BadRequestError('No file provided.');
    }
    const result = await docService.uploadDocument({
      userId: req.user!.id,
      buffer: req.file.buffer,
      originalFilename: req.file.originalname,
      mimeType: req.file.mimetype,
      targetDocumentId: String(req.params.id),
    });
    res.status(result.isDuplicateContent ? 200 : 201).json(result);
  });

  router.get('/:id/versions', (req: AuthenticatedRequest, res) => {
    const data = docService.getDocumentVersions(req.user!.id, String(req.params.id));
    res.json(data);
  });

  router.get('/:id/preview', (req: AuthenticatedRequest, res) => {
    const data = docService.getDocumentPreview(req.user!.id, String(req.params.id));
    res.json(data);
  });

  router.get('/chunks/:chunkId', (req: AuthenticatedRequest, res) => {
    const chunk = docService.getChunkInspection(req.user!.id, String(req.params.chunkId));
    res.json({ chunk });
  });

  router.delete('/:id', (req: AuthenticatedRequest, res) => {
    const receipt = docService.deleteDocument(req.user!.id, String(req.params.id));
    res.json({ ok: true, receipt });
  });

  return router;
}
