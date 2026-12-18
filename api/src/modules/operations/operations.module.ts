import { MailSettingsController } from './mailSettings.controller';
import { Module } from '@nestjs/common';
import { OperationsController } from './operations.controller';
import { OperationsInbox } from './operationsInbox';
import { OperationsMail } from './operationsMail';
import { OperationsWorker } from './operationsWorker';
import { OperationsStream } from './operationsStream';
import { OperationsConfig } from './operationsConfig';
import { OperationsWork } from './operationsWork';
import { OperationsSla } from './operationsSla';
import {OperationsHistory} from './operationsHistory';
@Module({controllers:[OperationsController,MailSettingsController],providers:[OperationsMail,OperationsInbox,OperationsWorker,OperationsStream,OperationsConfig,OperationsWork,OperationsSla,OperationsHistory],exports:[OperationsInbox,OperationsWork]})
export class OperationsModule {}
