import type { INestApplication } from '@nestjs/common';

/** Settings shared by the real server (main.ts) and the API tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
