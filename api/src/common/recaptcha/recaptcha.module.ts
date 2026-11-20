import { Module } from '@nestjs/common';
import { getEnv } from '../../config/env';
import { RECAPTCHA_CONFIG } from './recaptcha.config';
import { RecaptchaGuard } from './recaptcha.guard';
import { RecaptchaService } from './recaptcha.service';

@Module({
  providers: [
    { provide: RECAPTCHA_CONFIG, useFactory: () => getEnv().recaptcha },
    RecaptchaService, RecaptchaGuard
  ],
  exports: [RecaptchaService, RecaptchaGuard]
})
export class RecaptchaModule {}
