import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseFilters,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { toLlmError } from '../ai/llm-error.js';
import { LlmExceptionFilter } from '../ai/llm-exception.filter.js';
import type { AuthContext } from '../auth/auth.constants.js';
import { ApiAuth, CurrentAuth } from '../auth/auth.decorators.js';
import { ChatService } from './chat.service.js';
import {
  ConversationDetailDto,
  ConversationDto,
  ConversationIdParamDto,
  ConversationPageDto,
  CreateConversationDto,
  ListConversationsQueryDto,
  SendMessageDto,
  UpdateConversationDto,
} from './dto/chat.dto.js';
import { openSse } from './sse.js';

const SSE_DESCRIPTION = `Server-Sent Events, in order:
- \`user_message\`: the stored user message (MessageDto)
- \`start\`: { provider, model, locality }
- \`delta\` (0..n): { text }
- \`tool_call\` (0..n): { callId, toolId, arguments }
- \`tool_result\` (0..n): { callId, toolId, status, invocationId?, approvalId?, expiresAt?, errorCode?, message? }
- \`done\`: { messageId, usage: { promptTokens, completionTokens }, finishReason }
- or \`error\`: { code, message, retryable } — the partial answer is not stored.
Requests refused before generation (validation, 404/409, rate limit, sensitivity, budget, busy)
answer a normal JSON error instead of a stream.`;

@ApiTags('chat')
@ApiAuth()
@UseFilters(LlmExceptionFilter)
@Controller('conversations')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Post()
  @ApiOperation({ summary: 'Create a conversation' })
  @ApiCreatedResponse({ type: ConversationDto })
  create(@CurrentAuth() auth: AuthContext, @Body() body: CreateConversationDto): Promise<ConversationDto> {
    return this.chat.create(auth.user, body);
  }

  @Get()
  @ApiOperation({ summary: 'List own conversations, most recently active first' })
  @ApiOkResponse({ type: ConversationPageDto })
  list(@CurrentAuth() auth: AuthContext, @Query() query: ListConversationsQueryDto): Promise<ConversationPageDto> {
    return this.chat.list(auth.user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Conversation with its last 200 messages' })
  @ApiOkResponse({ type: ConversationDetailDto })
  @ApiNotFoundResponse()
  get(@CurrentAuth() auth: AuthContext, @Param() params: ConversationIdParamDto): Promise<ConversationDetailDto> {
    return this.chat.get(auth.user, params.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename, archive/restore or mark as sensitive (one-way)' })
  @ApiOkResponse({ type: ConversationDto })
  @ApiNotFoundResponse()
  update(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ConversationIdParamDto,
    @Body() body: UpdateConversationDto,
  ): Promise<ConversationDto> {
    return this.chat.update(auth.user, params.id, body);
  }

  @Post(':id/messages')
  @ApiOperation({ summary: 'Send a message and stream the assistant reply (SSE)', description: SSE_DESCRIPTION })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'text/event-stream' })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'Archived, or a reply is already in progress' })
  @ApiForbiddenResponse({ description: 'sensitive_data_blocked' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited or budget_exceeded' })
  async sendMessage(
    @CurrentAuth() auth: AuthContext,
    @Param() params: ConversationIdParamDto,
    @Body() body: SendMessageDto,
    @Res() res: Response,
  ): Promise<void> {
    const abort = new AbortController();
    // Client went away before the reply finished: stop generating (and free the GPU).
    res.on('close', () => {
      if (!res.writableFinished) abort.abort();
    });

    // Throws before any byte is written → normal JSON error through the exception filters.
    const reply = await this.chat.startReply(auth.user, params.id, body, abort.signal);

    const sse = openSse(res);
    try {
      sse.send('user_message', reply.userMessage);
      sse.send('start', reply.start);
      for await (const event of reply.events) {
        const { type, ...data } = event;
        sse.send(type, data);
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        const llmError = toLlmError(error);
        sse.send('error', { code: llmError.code, message: llmError.message, retryable: llmError.retryable });
      }
    } finally {
      await reply.dispose();
      sse.close();
    }
  }
}
