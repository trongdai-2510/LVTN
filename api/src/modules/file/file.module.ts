import { Module } from '@nestjs/common';

import { FileController } from './file.controller';
import { FileRepository } from './file.repository';
import { FileService } from './file.service';

@Module({
  controllers: [FileController],
  providers: [FileRepository, FileService],
  exports: [FileService]
})
export class FileModule {}
