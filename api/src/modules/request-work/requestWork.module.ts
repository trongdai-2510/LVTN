import { CareReportService } from './careReport.service';
import { Module } from '@nestjs/common';
import { RequestWorkController } from './requestWork.controller';
import { RequestWorkService } from './requestWork.service';
import { CustomerMatchController } from './customerMatch.controller';
import { CustomerMatchService } from './customerMatch.service';
import { FollowupController, FeedbackController, OfflineIntakeController } from './followup.controller';
import { FollowupService } from './followup.service';
@Module({
  controllers: [
    RequestWorkController,
    CustomerMatchController,
    FollowupController,
    FeedbackController,
    OfflineIntakeController,
  ],
  providers: [CareReportService, RequestWorkService, CustomerMatchService, FollowupService],
  exports: [RequestWorkService],
})
export class RequestWorkModule {}
