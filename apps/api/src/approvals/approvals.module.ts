import { Module } from '@nestjs/common';
import { ToolsModule } from '../tools/tools.module.js';
import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';

/** ApprovalModule: human decision on L2 tool invocations (signed, step-up, single use, expiring). */
@Module({
  imports: [ToolsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
  exports: [ApprovalsService],
})
export class ApprovalModule {}
