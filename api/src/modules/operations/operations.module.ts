import { Module } from '@nestjs/common';
import { OperationsController } from './operations.controller';
import { OperationsInbox } from './operationsInbox';
import { OperationsWorker } from './operationsWorker';
import { OperationsStream } from './operationsStream';
import { OperationsConfig } from './operationsConfig';
import { OperationsWork } from './operationsWork';
import { OperationsSla } from './operationsSla';
import {OperationsHistory} from './operationsHistory';
@Module({controllers:[OperationsController],providers:[OperationsInbox,OperationsWorker,OperationsStream,OperationsConfig,OperationsWork,OperationsSla,OperationsHistory],exports:[OperationsInbox,OperationsWork]})
export class OperationsModule {}
