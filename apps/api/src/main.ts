import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { configureApp } from './app.factory.js';
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  configureApp(app);
  // All network interfaces, so the other shop PCs can reach the main PC.
  await app.listen(config.API_PORT, '0.0.0.0');
  app.get(Logger).log(`API ready on http://localhost:${config.API_PORT}/api/health`);
}

void bootstrap();
