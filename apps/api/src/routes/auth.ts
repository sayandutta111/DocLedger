import { Router, type Response } from 'express';
import { LoginSchema, RegisterSchema } from '@virallens/shared';
import type { AppConfig } from '../config';
import { AUTH_COOKIE_NAME, type AuthenticatedRequest, createRequireAuth } from '../middleware/auth';
import type { AuthService } from '../services/authService';

function setSessionCookie(res: Response, token: string, config: AppConfig): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function createAuthRouter(authService: AuthService, config: AppConfig): Router {
  const router = Router();
  const requireAuth = createRequireAuth(authService);

  router.post('/register', (req, res) => {
    const parsed = RegisterSchema.parse(req.body);
    const { user, token } = authService.register(parsed);
    setSessionCookie(res, token, config);
    res.status(201).json({ user });
  });

  router.post('/login', (req, res) => {
    const parsed = LoginSchema.parse(req.body);
    const { user, token } = authService.login(parsed);
    setSessionCookie(res, token, config);
    res.json({ user });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = authService.getUserById(req.user!.id);
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user });
  });

  router.delete('/account', requireAuth, (req: AuthenticatedRequest, res) => {
    authService.deleteAccount(req.user!.id);
    res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  return router;
}
