import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config.service.js';
import { MachineKey } from './secrets.js';

/** The main PC's key (secrets.ts), loaded the first time it is needed. */
@Injectable()
export class SecretsService {
  private key: Promise<MachineKey> | null = null;

  constructor(private readonly config: AppConfigService) {}

  private load() {
    this.key ??= MachineKey.load(this.config.values.SECRETS_DIR).catch((error: unknown) => {
      this.key = null;
      throw error;
    });
    return this.key;
  }

  async seal(text: string) {
    return (await this.load()).seal(text);
  }

  async open(sealed: string) {
    return (await this.load()).open(sealed);
  }
}
