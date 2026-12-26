import { Module } from '@nestjs/common';
import { EmbeddingService } from './embedding.service.js';
import { ProfileController } from './profile.controller.js';
import { ProfileService } from './profile.service.js';

@Module({
  controllers: [ProfileController],
  providers: [EmbeddingService, ProfileService],
  exports: [EmbeddingService, ProfileService],
})
export class ProfileModule {}
