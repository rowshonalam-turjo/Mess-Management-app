import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { classifyAuthMiddlewareError } from '../utils/authToken.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing token', code: 'auth/missing-token' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    next();
  } catch (error) {
    const classified = classifyAuthMiddlewareError(error);
    if (classified.isProjectMismatch) {
      console.warn('Rejected Firebase ID token from another project; client will re-authenticate.');
    } else {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(`Rejected Firebase ID token (${classified.code}): ${msg}`);
    }
    return res.status(classified.statusCode).json({
      error: classified.message,
      code: classified.code,
    });
  }
};
