import { Module } from '@nestjs/common';
import { ProductGroupModule } from '../product-group/product-group.module';
import { ProductVariantModule } from '../product-variant/product-variant.module';
import { ContactModule } from '../contact/contact.module';
import { QuoteModule } from '../quote/quote.module';
import { CustomerModule } from '../customer/customer.module';
import { ImportWorkspaceModule } from '../import-workspace/import-workspace.module';
import { FileModule } from '../file/file.module';
import { PageContentModule } from '../page-content/page-content.module';
import { ProjectModule } from '../project/project.module';
import { ServiceModule } from '../service/service.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { MediaIntakeModule } from '../mediaIntake/mediaIntakeModule';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { TechnicalSpecModule } from '../technical-specs/technicalSpec.module';
import { OperationsModule } from '../operations/operations.module';
import { AiGateway } from './ai.provider';
import { NiaActions } from './nia.actions';
import { NiaController } from './nia.controller';
import { NiaPolicy } from './nia.policy';
import { NiaService } from './nia.service';
import { NiaTools } from './nia.tools';

@Module({
  imports: [ProductGroupModule, ProductVariantModule, ContactModule, QuoteModule, CustomerModule, ImportWorkspaceModule, FileModule, PageContentModule, ProjectModule, ServiceModule, DashboardModule, MediaIntakeModule, AuditLogModule, TechnicalSpecModule, OperationsModule],
  controllers: [NiaController], providers: [AiGateway, NiaPolicy, NiaActions, NiaTools, NiaService], exports: [NiaService]
})
export class NiaModule {}
