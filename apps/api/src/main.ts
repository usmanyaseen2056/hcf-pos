// First: .env must be read before any library loads (see load-env.ts).
import './load-env.js';
import os from 'node:os';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { configureApp, signInLimitOn } from './app.factory.js';
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';
import { keepWindowsAwake } from './common/windows-awake.js';
import { isDemo, prepareDemoDatabase, useDemoHttpRules } from './demo/demo-boot.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  // The online demo (branch "demo"): its database is made ready before the API starts.
  const demo = isDemo(config);
  if (demo) await prepareDemoDatabase(config);
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  configureApp(
    app,
    config.NODE_ENV === 'production' && !demo
      ? config.SHOP_LAN_CIDRS.split(',')
          .map((cidr) => cidr.trim())
          .filter(Boolean)
      : undefined,
    {
      signInLimit: signInLimitOn(config),
      ...(demo ? { trustProxyHops: config.TRUST_PROXY_HOPS } : {}),
    },
  );
  if (demo) useDemoHttpRules(app);
  else keepWindowsAwake();
  // All network interfaces, so the other shop PCs can reach the main PC.
  await app.listen(config.API_PORT, '0.0.0.0');
  const logger = app.get(Logger);
  logger.log(`API ready on http://localhost:${config.API_PORT}/api/health`);
  for (const a of Object.values(os.networkInterfaces()).flat()) {
    if (a && a.family === 'IPv4' && !a.internal)
      logger.log(`Other PCs reach this one at http://${a.address}:${config.API_PORT}`);
  }
}

void bootstrap();
