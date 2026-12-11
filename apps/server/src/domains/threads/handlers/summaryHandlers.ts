import type { Router } from 'express';
import { participantAgentId } from './participantAgentId';
import { Threads } from '@snaglet/db/tables/threads';
import { ThreadParticipants } from '@snaglet/db/tables/thread_participants';
import { ThreadSummaries } from '@snaglet/db/tables/thread_summaries';
import { asyncHandler } from '@server/middleware';
import { sendOk } from '@server/utils/http';
import { AppError, asNonEmptyString, elapsedMs } from '@snaglet/shared/utils';
import { ErrorCode, HTTP_STATUS } from '@snaglet/shared/types';
import {
  COMPACTION_DISABLED_MESSAGE,
  isConversationCompactionEnabled,
} from '@server/config/conversationCompactionPolicy';
import { compact } from '@server/services/compaction/compactionService';
import { listActiveAgentRuns } from '@server/services/SocketService/abortStore';
import { summaryHaltRefusal } from '@server/services/summary/summaryHalt';

export function registerSummaryRoutes(router: Router): void {
  router.get(
    '/:id/agents/:agentId/summaries',
    asyncHandler(async (req, res) => {
      const thread = await Threads.findById(req.params.id);
      if (!thread) {
        throw new AppError('Thread not found', ErrorCode.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
      }
      const rows = await ThreadSummaries.getHistoryByThreadAndAgent(
        req.params.id,
        req.params.agentId
      );
      sendOk(res, rows);
    })
  );

  router.get(
    '/:id/model',
    asyncHandler(async (req, res) => {
      const agentId = req.query.agentId as string | undefined;
      if (!agentId) {
        throw new AppError(
          'agentId query param is required to resolve effective model',
          ErrorCode.VALIDATION_ERROR,
          HTTP_STATUS.BAD_REQUEST
        );
      }
      const effective = await Threads.getEffectiveModel(req.params.id, agentId);
      if (!effective) {
        throw new AppError(
          'Thread not found or no model configured',
          ErrorCode.NOT_FOUND,
          HTTP_STATUS.NOT_FOUND
        );
      }
      sendOk(res, effective);
    })
  );

  router.get(
    '/:id/context-usage',
    asyncHandler(async (req, res) => {
      const agentId = asNonEmptyString(req.query.agentId);
      if (!agentId) {
        throw new AppError(
          'agentId query parameter is required',
          ErrorCode.VALIDATION_ERROR,
          HTTP_STATUS.BAD_REQUEST
        );
      }

      const { estimateThreadUsage } = await import('@server/services/ContextWindowService');
      const result = await estimateThreadUsage(req.params.id, agentId);
      if (!result.ok) {
        const message =
          result.reason === 'thread_not_found' ? 'Thread not found' : 'Agent not found';
        throw new AppError(message, ErrorCode.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
      }

      sendOk(res, result.usage);
    })
  );

  router.post(
    '/:id/compact',
    asyncHandler(async (req, res) => {
      if (!isConversationCompactionEnabled()) {
        throw new AppError(
          COMPACTION_DISABLED_MESSAGE,
          ErrorCode.SERVICE_UNAVAILABLE,
          HTTP_STATUS.SERVICE_UNAVAILABLE
        );
      }
      const threadId = req.params.id;
      const raw = (req.body ?? {}) as { agentId?: unknown };
      const agentId = asNonEmptyString(raw.agentId);
      if (!agentId) {
        throw new AppError(
          'agentId is required',
          ErrorCode.VALIDATION_ERROR,
          HTTP_STATUS.BAD_REQUEST
        );
      }

      const thread = await Threads.findById(threadId);
      if (!thread) {
        throw new AppError('Thread not found', ErrorCode.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
      }

      const participants = await ThreadParticipants.listByThread(threadId);
      const agentNameMap = new Map<string, string>();
      const { agentService } = await import('@server/services/AgentService');
      for (const p of participants) {
        const participantAgent = participantAgentId(p);
        if (!participantAgent) continue;
        const agent = await agentService.get(participantAgent).catch(() => null);
        if (agent) agentNameMap.set(agent.id, agent.name);
      }

      // A running agent folds its own history when it needs to; a manual fold under it would
      // race the run's replay. Checked in the same tick as the service's in-flight claim.
      if (listActiveAgentRuns(threadId).some((run) => run.agentId === agentId)) {
        throw new AppError(
          'This agent is running; compact it when it has finished',
          ErrorCode.CONFLICT,
          HTTP_STATUS.CONFLICT
        );
      }
      const startedAt = Date.now();
      const result = await compact({
        threadId,
        agentId,
        reason: 'manual',
        agentName: agentNameMap.get(agentId) ?? null,
        agentNameMap,
      });
      if (result.kind === 'skipped' && result.reason === 'in-flight') {
        throw new AppError(
          'Compaction already in progress for this agent',
          ErrorCode.CONFLICT,
          HTTP_STATUS.CONFLICT
        );
      }
      if (result.kind === 'skipped' && result.reason === 'not-saved') {
        throw new AppError(
          'The compaction could not be saved',
          ErrorCode.SERVICE_UNAVAILABLE,
          HTTP_STATUS.SERVICE_UNAVAILABLE
        );
      }
      if (result.kind === 'failed') {
        throw new AppError(
          result.halt
            ? summaryHaltRefusal(result.halt)
            : `Compaction failed: ${result.detail ?? result.reason}`,
          ErrorCode.SERVICE_UNAVAILABLE,
          HTTP_STATUS.SERVICE_UNAVAILABLE
        );
      }
      sendOk(res, {
        agentId,
        durationMs: elapsedMs(startedAt),
        folded: result.kind === 'compacted',
        ...(result.kind === 'skipped' ? { skipped: result.reason } : {}),
      });
    })
  );
}
