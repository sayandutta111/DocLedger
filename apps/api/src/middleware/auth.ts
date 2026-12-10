import type { NextFunction, Request, Response } from 'express';
import { AuthError, AuthService } from '../services/authService';

export const AUTH_COOKIE_NAME = 'vl_session';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
  };
}

export function createRequireAuth(authService: AuthService) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const cookieToken = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : undefined;

    const token = cookieToken || bearerToken;
    if (!token) {
      throw new AuthError('Authentication required.', 401);
    }

    const payload = authService.verifyToken(token);
    const user = authService.getUserById(payload.sub);
    if (!user) {
      throw new AuthError('Account no longer exists.', 401);
    }

    req.user = { id: user.id, email: user.email };
    next();
  };
}
