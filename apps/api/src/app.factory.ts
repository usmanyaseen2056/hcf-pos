import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';

/** Settings shared by the real server (main.ts) and the API tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // API answers are live shop data: never let a browser show an old copy (or keep one on disk).
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // No CORS: only pages served from the same address may call the API (see AuthGuard).
  app.enableShutdownHooks();
  return app;
}
