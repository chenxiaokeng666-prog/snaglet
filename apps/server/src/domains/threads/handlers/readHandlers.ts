import type { Router } from 'express';
import { Members } from '@snaglet/db/tables/members';
import { ThreadParticipants } from '@snaglet/db/tables/thread_participants';
import { ErrorCode, HTTP_STATUS } from '@snaglet/shared/types';
import { AppError } from '@snaglet/shared/utils';
import { asyncHandler } from '@server/middleware';
import { localUserId } from '@server/services/localUser';
import { sendOk } from '@server/utils/http';

/**
 * `POST /threads/:id/read` — move the local user's read cursor in the thread
 * to now. Valid for any thread the user is a participant of; 404 otherwise.
 * The cursor never moves back.
 */
export function registerReadRoutes(router: Router): void {
  router.post(
    '/:id/read',
    asyncHandler(async (req, res) => {
      const member = await Members.findByUser(await localUserId());
      const marked = member
        ? await ThreadParticipants.markRead(req.params.id ?? '', member.id)
        : false;
      if (!marked) {
        throw new AppError('Thread not found', ErrorCode.NOT_FOUND, HTTP_STATUS.NOT_FOUND);
      }
      sendOk(res, null);
    })
  );
}
