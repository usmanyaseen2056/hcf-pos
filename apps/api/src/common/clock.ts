import { Global, Injectable, Module } from '@nestjs/common';

/** The current time. Tests replace it so they can jump 10 minutes or to 04:00 without waiting. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}

@Global()
@Module({ providers: [Clock], exports: [Clock] })
export class ClockModule {}
