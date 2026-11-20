import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RecaptchaAction } from './recaptcha.config';
import { RecaptchaService } from './recaptcha.service';

const RECAPTCHA_ACTION = 'recaptcha:action';
export const Recaptcha = (action: RecaptchaAction) => SetMetadata(RECAPTCHA_ACTION, action);

@Injectable()
export class RecaptchaGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly recaptcha: RecaptchaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const action = this.reflector.get<RecaptchaAction>(RECAPTCHA_ACTION, context.getHandler());
    if (!action) throw new Error('RecaptchaGuard requires an explicit action.');
    const request = context.switchToHttp().getRequest<Request>();
    await this.recaptcha.verify(request.body?.recaptcha_token, action);
    return true;
  }
}
