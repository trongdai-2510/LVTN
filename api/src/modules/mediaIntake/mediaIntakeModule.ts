import { Module } from '@nestjs/common';

import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import { FileRepository } from '../file/file.repository';
import { FileService } from '../file/file.service';
import { ProductGroupRepository } from '../product-group/product-group.repository';
import { TechnicalDocumentRepository } from '../technical-document/technical-document.repository';
import { MediaIntakeController } from './mediaIntakeController';
import { MediaIntakeRepository } from './mediaIntakeRepository';
import { MediaIntakeService } from './mediaIntakeService';
import { LocalMediaAnalysis } from './localMediaAnalysis';
import { AiGateway } from '../nia/ai.provider';
import { NiaPolicy } from '../nia/nia.policy';
import { MediaAiQueue } from './mediaAiQueue';

@Module({
  controllers: [MediaIntakeController],
  providers: [MediaIntakeRepository, MediaIntakeService, LocalMediaAnalysis, AiGateway, NiaPolicy, MediaAiQueue, FileRepository, FileService,
    LogicUserReferenceRepository, ProductGroupRepository, TechnicalDocumentRepository],
  exports: [MediaIntakeService]
})
export class MediaIntakeModule {}
