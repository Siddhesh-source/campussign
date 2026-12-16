import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Role } from '@plc/shared';
import { config } from './config.js';
import type { DB } from './db.js';

export interface AuthUser {
  sub: string;
  roles: Role[];
  ver?: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

let authDb: DB | null = null;

export const configureAuth = (db: DB) => { authDb = db; };
export const signToken = (user: AuthUser, version = 0) => jwt.sign({ ...user, ver: version }, config.jwtSecret, { expiresIn: '12h' });

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) return res.status(401).json({ error: 'Sign in required' });
  try {
    const { sub, roles, ver } = jwt.verify(token, config.jwtSecret) as AuthUser;
    const current = authDb?.prepare('SELECT token_version FROM users WHERE id = ?').pluck().get(sub) as number | undefined;
    if (current === undefined || (ver ?? 0) !== current) throw new Error('Session revoked');
    req.user = { sub, roles, ver };
    next();
  } catch {
    res.status(401).json({ error: 'Session expired, sign in again' });
  }
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.user?.roles.some((r) => roles.includes(r))) return res.status(403).json({ error: 'Not allowed for your role' });
    next();
  };
