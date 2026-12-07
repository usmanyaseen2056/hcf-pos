import { Body, Controller, Get, HttpCode, Module, Post, Put } from '@nestjs/common';
import { RequirePermission } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { AppConfigService } from '../config.service.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { BackupJobsService } from './backup-jobs.service.js';
import { BackupStatusService } from './backup-status.service.js';
import { BackupService, PasswordSchema, SettingsSchema } from './backup.service.js';
import { FolderDrive, GoogleDrive } from './drive-client.js';
import { DRIVE_BACKEND, DriveService } from './drive.service.js';
import { ReportUploadsService } from './report-uploads.service.js';
import { SecretsService } from './secrets.service.js';

class SettingsDto extends zodDto(SettingsSchema) {}
class PasswordDto extends zodDto(PasswordSchema) {}

/** Settings → Backup and Settings → Google Drive (Phase 10). The Owner only (SETTINGS_MANAGE). */
@Controller()
export class BackupController {
  constructor(
    private readonly backup: BackupService,
    private readonly drive: DriveService,
    private readonly uploads: ReportUploadsService,
  ) {}

  @RequirePermission('SETTINGS_MANAGE')
  @Get('backup')
  overview() {
    return this.backup.overview();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('backup/settings')
  saveSettings(@Body() body: SettingsDto, @Auth() auth: AuthContext) {
    return this.backup.saveSettings(body, auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('backup/password')
  @HttpCode(200)
  setPassword(@Body() body: PasswordDto, @Auth() auth: AuthContext) {
    return this.backup.setPassword(body, auth);
  }

  /** "Back up now": waits until the file is in the backup folder (a few seconds). */
  @RequirePermission('SETTINGS_MANAGE')
  @Post('backup/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext) {
    const r = await this.backup.run('MANUAL', auth);
    void this.drive.processQueue().catch(() => undefined);
    return r;
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Get('drive')
  driveStatus() {
    return this.drive.status();
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('drive/connect')
  @HttpCode(200)
  connect(@Auth() auth: AuthContext) {
    return this.drive.startConnect(auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('drive/connect/check')
  @HttpCode(200)
  check(@Auth() auth: AuthContext) {
    return this.drive.pollConnect(auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Post('drive/disconnect')
  @HttpCode(200)
  disconnect(@Auth() auth: AuthContext) {
    return this.drive.disconnect(auth);
  }

  /** Make the report files now and try every waiting upload at once. */
  @RequirePermission('SETTINGS_MANAGE')
  @Post('drive/upload-now')
  @HttpCode(200)
  async uploadNow() {
    const queued = await this.uploads.queueAll('now');
    await this.drive.retryNow();
    return { queued: queued.length, ...(await this.drive.status()) };
  }
}

@Module({
  imports: [ReportsModule, InventoryModule],
  controllers: [BackupController],
  providers: [
    {
      provide: DRIVE_BACKEND,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const c = config.values;
        if (c.DRIVE_MODE === 'folder') {
          if (!c.DRIVE_FOLDER) throw new Error('DRIVE_MODE=folder needs DRIVE_FOLDER in .env.');
          return new FolderDrive(c.DRIVE_FOLDER);
        }
        return new GoogleDrive(c.GOOGLE_CLIENT_ID, c.GOOGLE_CLIENT_SECRET);
      },
    },
    SecretsService,
    DriveService,
    BackupService,
    ReportUploadsService,
    BackupStatusService,
    BackupJobsService,
  ],
  exports: [BackupStatusService, BackupService, DriveService, ReportUploadsService, DRIVE_BACKEND],
})
export class BackupModule {}
