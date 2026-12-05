import { Module } from '@nestjs/common';
import { RequestWorkController } from './requestWork.controller';
import { RequestWorkService } from './requestWork.service';
import { CustomerMatchController } from './customerMatch.controller';
import { CustomerMatchService } from './customerMatch.service';
@Module({ controllers: [RequestWorkController,CustomerMatchController], providers: [RequestWorkService,CustomerMatchService], exports: [RequestWorkService] })
export class RequestWorkModule {}
