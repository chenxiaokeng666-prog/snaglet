import { Router, Request, Response } from 'express';
import { Agents } from '@snaglet/db/tables/agents';
import { cursorClaimService } from '@server/services/CursorClaimService';
import { cursorApprovalService } from '@server/services/CursorApprovalService';
import {
  applyFlowerChoice,
  emitCursor,
  forgetCursorPosition,
} from '@server/services/ToolService/tools/system/computer/tool';
import { agentCursorSessions } from '@server/services/agentCursorSessions';
import { getBrowserController } from '@server/services/BrowserController';
import {
  isAskWindowActive,
  markAskWindowAlive,
  markSystemOverlayAlive,
} from '@server/services/systemCursorOverlay';

const router = Router();

const MAX_ID_LENGTH = 200;
/** Screen points; generous for any display arrangement, small enough to rule out junk. */
const MAX_SCREEN_COORD = 100_000;

const idField = (v: unknown): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LENGTH ? v : null;

const screenCoord = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_SCREEN_COORD ? v : null;

function screenPoint(v: unknown): { x: number; y: number } | null {
  const p = v as { x?: unknown; y?: unknown } | null | undefined;
  const x = screenCoord(p?.x);
  const y = screenCoord(p?.y);
  return x === null || y === null ? null : { x, y };
}

/**
 * Who a flower action is for: the agent and the cursor session the page saw, so a late
 * action can never land on the agent's next session. `pointer` is where the person's mouse
 * was (screen points), absent for a keyboard ×.
 */
function flowerTarget(
  body: unknown
): { agentId: string; session: string; pointer?: { x: number; y: number } } | null {
  const b = (body ?? {}) as { agentId?: unknown; session?: unknown; pointer?: unknown };
  const agentId = idField(b.agentId);
  const session = idField(b.session);
  if (!agentId || !session) return null;
  if (b.pointer === undefined) return { agentId, session };
  const pointer = screenPoint(b.pointer);
  return pointer ? { agentId, session, pointer } : null;
}

/** Heartbeat from the system-wide overlay page, with the main display's size in points. */
router.post('/overlay-heartbeat', (req: Request, res: Response) => {
  const b = (req.body ?? {}) as { width?: unknown; height?: unknown };
  const width = screenCoord(b.width);
  const height = screenCoord(b.height);
  markSystemOverlayAlive(
    Date.now(),
    width !== null && height !== null && width > 0 && height > 0 ? { width, height } : null
  );
  res.json({ ok: true });
});

/** Heartbeat from the native ask window's page. */
router.post('/ask-overlay-heartbeat', (_req: Request, res: Response) => {
  markAskWindowAlive();
  res.json({ ok: true });
});

/** Whether the native ask window is running (the in-app pop-ups stand down). */
router.get('/ask-overlay-status', (_req: Request, res: Response) => {
  res.json({ active: isAskWindowActive() });
});

/** Kill switch: revoke the cursor claim and hide the holder's flower. */
router.post('/stop', async (_req: Request, res: Response) => {
  cursorApprovalService.revokeAll();
  // Esc stops the browser too: close every agent tab (a grant alone would not).
  const browserTabsClosed = await getBrowserController()
    .stopAll()
    .catch(() => 0);
  const former = cursorClaimService.revoke();
  if (former) {
    forgetCursorPosition(former.agentId);
    const agent = await Agents.findById(former.agentId).catch(() => null);
    emitCursor(
      {
        id: former.agentId,
        name: former.name,
        cursor_flower: agent?.cursorFlower ?? null,
        cursor_color: agent?.cursorColor ?? null,
      },
      'hidden',
      { x: 0, y: 0 }
    );
  }
  res.json({ ok: true, revoked: former?.agentId ?? null, browserTabsClosed });
});

/**
 * The person hid an agent's flower (its × or dragged off the edge) for the rest of its cursor
 * session. The agent keeps working; only /stop stops it.
 */
router.post('/cursor/dismiss', (req: Request, res: Response) => {
  const target = flowerTarget(req.body);
  if (!target) {
    res.status(400).json({ ok: false, error: 'agentId and session are required' });
    return;
  }
  if (!applyFlowerChoice(target.agentId, { dismiss: true }, target)) {
    res.status(404).json({ ok: false });
    return;
  }
  res.json({ ok: true });
});

/** The person dropped an agent's flower here (screen points): it stays put for the session. */
router.post('/cursor/park', (req: Request, res: Response) => {
  const target = flowerTarget(req.body);
  const at = screenPoint(req.body);
  if (!target || !at) {
    res.status(400).json({ ok: false, error: 'agentId, session and numeric x and y are required' });
    return;
  }
  if (!applyFlowerChoice(target.agentId, { park: at }, target)) {
    res.status(404).json({ ok: false });
    return;
  }
  res.json({ ok: true });
});

/**
 * The person pressed (`held: true`) or let go of (`held: false`) an agent's flower without
 * parking it. While held, the agent's input waits, so the pointer is never moved out from
 * under them. The page renews a long hold; an unrenewed one lapses on its own.
 */
router.post('/cursor/grab', (req: Request, res: Response) => {
  const target = flowerTarget(req.body);
  const held = (req.body as { held?: unknown } | null)?.held;
  if (!target || typeof held !== 'boolean') {
    res.status(400).json({ ok: false, error: 'agentId, session and boolean held are required' });
    return;
  }
  if (!agentCursorSessions.grab(target.agentId, target.session, held)) {
    res.status(404).json({ ok: false });
    return;
  }
  res.json({ ok: true });
});

/** Every flower's current hide/park choice, for an overlay that lost its connection. */
router.get('/cursor/flowers', (_req: Request, res: Response) => {
  res.json({ flowers: agentCursorSessions.snapshot() });
});

/** The app's answer to a cursor approval request. */
router.post('/approval', (req: Request, res: Response) => {
  const { requestId, decision } = (req.body ?? {}) as { requestId?: unknown; decision?: unknown };
  if (decision !== 'allow' && decision !== 'allow-session' && decision !== 'deny') {
    res.status(400).json({ ok: false, error: 'decision must be allow, allow-session or deny' });
    return;
  }
  if (
    typeof requestId !== 'string' ||
    !cursorApprovalService.resolveApproval(requestId, decision)
  ) {
    res.status(404).json({ ok: false });
    return;
  }
  res.json({ ok: true });
});

export default router;
