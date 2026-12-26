import { ApiProperty } from '@nestjs/swagger';
import { AGENT_IDS, type AgentId } from '../agent.types.js';

export class AgentInfoDto {
  @ApiProperty({ enum: AGENT_IDS })
  id!: AgentId;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  maxSteps!: number;

  @ApiProperty({ type: [String] })
  toolIds!: string[];
}
