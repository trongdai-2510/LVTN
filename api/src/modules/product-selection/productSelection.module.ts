import {Module} from '@nestjs/common';
import {ProductComparisonController} from './productSelection.controller';
import {ProductComparisonService} from './productComparison.service';
import {SelectionConfigService} from './selectionConfig.service';
import {SelectionConfigController} from './selectionConfig.controller';
import {ProductSelectionService} from './productSelection.service';
import {PublicSelectionController} from './publicSelection.controller';
import {SelectionReviewData} from './selectionReviewData';
@Module({controllers:[ProductComparisonController,SelectionConfigController,PublicSelectionController],providers:[ProductComparisonService,SelectionConfigService,ProductSelectionService,SelectionReviewData],exports:[ProductComparisonService,SelectionConfigService,ProductSelectionService]})
export class ProductSelectionModule{}
