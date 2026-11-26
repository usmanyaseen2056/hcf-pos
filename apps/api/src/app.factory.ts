import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';

/** Settings shared by the real server (main.ts) and the API tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // No CORS: only pages served from the same address may call the API (see AuthGuard).
  app.enableShutdownHooks();
  return app;
}
