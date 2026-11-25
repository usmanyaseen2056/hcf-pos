import { Global, Injectable, Module } from '@nestjs/common';
import { loadConfig, type AppConfig } from './config.js';

/** Validated settings from .env, available to every part of the API. */
@Injectable()
export class AppConfigService {
  readonly values: AppConfig = loadConfig();
}

@Global()
@Module({
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
