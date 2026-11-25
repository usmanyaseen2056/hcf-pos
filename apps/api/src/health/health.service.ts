import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { APP_VERSION } from '../version.js';

export interface HealthReport {
  status: 'ok' | 'degraded';
  database: 'connected' | 'disconnected';
  version: string;
  time: string;
}

const DB_CHECK_TIMEOUT_MS = 3_000;

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthReport> {
    const database = (await this.isDatabaseConnected()) ? 'connected' : 'disconnected';
    return {
      status: database === 'connected' ? 'ok' : 'degraded',
      database,
      version: APP_VERSION,
      time: new Date().toISOString(),
    };
  }

  private async isDatabaseConnected(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Database check timed out')), DB_CHECK_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.prisma.$queryRaw`SELECT 1`, timeout]);
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
