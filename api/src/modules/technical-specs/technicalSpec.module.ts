import { Module } from '@nestjs/common';
import { TechnicalSpecRepository } from './technicalSpec.repository';
import { TechnicalSpecService } from './technicalSpec.service';
import { TechnicalSpecController } from './technicalSpec.controller';
import { TechnicalSpecRuleService } from './technicalSpecRule.service';

@Module({ controllers: [TechnicalSpecController], providers: [TechnicalSpecRepository, TechnicalSpecService, TechnicalSpecRuleService], exports: [TechnicalSpecService] })
export class TechnicalSpecModule {}
