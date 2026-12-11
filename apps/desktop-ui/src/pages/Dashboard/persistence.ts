import { getErrorMessage, safeJsonParse } from '@snaglet/shared/utils';
import {
  findLeaf,
  leafIds,
  mapSelections,
  repairPaneLayout,
  reportPaneLayoutRepairs,
  type LayoutNode,
} from './layout/paneTree';
import type { DetailSelection } from './selection/types';

// Local mirror of paneTree.ts's NonNullableSelection.
type NonNullableSelection = Exclude<DetailSelection, null>;

/**
 * Whether every leaf has a history list and every split a child list. A stored
 * tree that fails this is discarded; `repairPaneLayout` fixes the rest.
 */
function hasPaneLists(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  const { kind, history, children } = node as {
    kind?: unknown;
    history?: { entries?: unknown } | null;
    children?: unknown;
  };
  if (kind === 'leaf') return Array.isArray(history?.entries);
  return Array.isArray(children) && children.every(hasPaneLists);
}

// Parsed layouts can contain kinds that have no pane in this build.
const paneKinds = {
  agent: true,
  'agent-instructions': true,
  'automation-create': true,
  'automation-detail': true,
  browser: true,
  calendar: true,
  cli: true,
  container: true,
  doc: true,
  embeddings: true,
  file: true,
  'get-started': true,
  hook: true,
  'hook-create': true,
  hub: true,
  image: true,
  'mcp-client-connection': true,
  'mcp-server-connection': true,
  profile: true,
  provider: true,
  providers: true,
  skill: true,
  storage: true,
  table: true,
  'table-draft': true,
  theme: true,
  thread: true,
  tool: true,
  'tool-create': true,
  updates: true,
} satisfies Record<NonNullableSelection['kind'], true>;

function isUnsupportedSelection(selection: DetailSelection): boolean {
  if (!selection) return false;
  if (typeof selection !== 'object' || typeof selection.kind !== 'string') return true;
  return !Object.prototype.hasOwnProperty.call(paneKinds, selection.kind);
}

/**
 * Drop selections whose kind has no view in this build so snapshots carrying
 * unknown or retired kinds boot to an empty pane instead of crashing the router.
 */
function scrubUnsupportedSelections(layout: LayoutNode): LayoutNode {
  if (layout.kind === 'leaf') {
    const hasUnsupported =
      isUnsupportedSelection(layout.selection) ||
      layout.history.entries.some(isUnsupportedSelection);
    if (!hasUnsupported) return layout;

    // Re-point the history cursor at the surviving current entry, else the
    // newest survivor, else an empty pane.
    const currentEntry =
      layout.history.index >= 0 && layout.history.index < layout.history.entries.length
        ? layout.history.entries[layout.history.index]
        : null;
    const survivingEntries = layout.history.entries.filter(
      (entry): entry is NonNullableSelection => !isUnsupportedSelection(entry)
    );
    let nextIndex =
      currentEntry && !isUnsupportedSelection(currentEntry)
        ? survivingEntries.indexOf(currentEntry)
        : -1;
    if (nextIndex < 0) nextIndex = survivingEntries.length - 1;
    const nextSelection: DetailSelection = nextIndex >= 0 ? survivingEntries[nextIndex] : null;

    return {
      ...layout,
      selection: nextSelection,
      history: { entries: survivingEntries, index: nextIndex },
    };
  }
  const nextChildren = layout.children.map((child) => scrubUnsupportedSelections(child));
  const childrenChanged = nextChildren.some((child, i) => child !== layout.children[i]);
  return childrenChanged ? { ...layout, children: nextChildren } : layout;
}

export const LAYOUT_STORAGE_KEY = 'snaglet.dashboard.layoutSnapshot';
/**
 * Bump when the persisted shape changes incompatibly. A snapshot at any other
 * version is discarded and the dashboard boots to an empty leaf.
 */
export const LAYOUT_STORAGE_VERSION = 4;
/** Trailing-edge save delay. Resize drags fire many setLayouts per second;
 * we coalesce them into one localStorage write after the user pauses.
 */
export const PERSIST_DEBOUNCE_MS = 250;
/**
 * Size budget for one serialized snapshot. Workspace selections persist by id
 * only, so a typical layout is a few KB; the budget guards the per-origin
 * localStorage quota against large non-workspace payloads (an agent selection
 * carries its expanded system prompt) repeated across 50-entry histories.
 * Snapshots over budget are saved with shorter pane histories.
 */
export const MAX_LAYOUT_SNAPSHOT_CHARS = 256 * 1024;
/** Per-pane history depth kept when a snapshot is over budget or over quota. */
const TRIMMED_HISTORY_DEPTH = 10;

export interface PersistedDashboard {
  version: number;
  layout: LayoutNode;
  activeLeafId: string | null;
  /**
   * The workspace the layout was saved for (the server's `workspace.id`).
   * Missing from snapshots saved before layouts carried it.
   */
  workspaceId?: string;
}

/**
 * Whether a saved layout belongs to the workspace now open. Only a different
 * id is refused: a snapshot saved before layouts carried one is kept (it is
 * stamped on the next save), and so is any snapshot while the current id is
 * unknown (`null`: not read yet, or the read failed).
 */
export function layoutFitsWorkspace(
  snapshot: Pick<PersistedDashboard, 'workspaceId'>,
  currentWorkspaceId: string | null
): boolean {
  return (
    snapshot.workspaceId === undefined ||
    currentWorkspaceId === null ||
    snapshot.workspaceId === currentWorkspaceId
  );
}

/** The workspace item a pane shows, for the kinds the workspace tree lists. */
function workspaceItemId(selection: DetailSelection): string | null {
  switch (selection?.kind) {
    case 'doc':
      return selection.doc_id;
    case 'thread':
      return selection.thread_id;
    case 'container':
      return selection.container_id;
    case 'image':
      return selection.image_id;
    default:
      return null;
  }
}

/**
 * The items a restored layout points at when every pane that shows anything
 * shows a workspace item the tree no longer lists (each would say "This item
 * isn't available", or that it was archived); otherwise null: a pane shows
 * something else, shows an item the tree has, or no pane shows anything.
 */
export function itemsMissingFromTree(
  layout: LayoutNode,
  tree: ReadonlyMap<string, unknown>
): string[] | null {
  const missing: string[] = [];
  for (const id of leafIds(layout)) {
    const selection = findLeaf(layout, id)?.selection ?? null;
    if (!selection) continue;
    const itemId = workspaceItemId(selection);
    if (!itemId || tree.has(itemId)) return null;
    missing.push(itemId);
  }
  return missing.length > 0 ? missing : null;
}

/**
 * Read the last layout snapshot from localStorage, or null when it is missing,
 * malformed or at an unknown version (the dashboard then boots empty).
 *
 * Workspace selections (docs, threads, containers, images) are stored by id;
 * `useDashboardLayout` hydrates them from the workspace tree after load, so a
 * pane never paints a stale node body. Other selections are stored as the
 * JSON they render from. A snapshot over the size budget has its hydrated
 * nodes dropped and is written back once, freeing the quota.
 */
export function loadPersistedDashboard(): PersistedDashboard | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = safeJsonParse<PersistedDashboard | null>(raw, null);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== LAYOUT_STORAGE_VERSION) return null;
    if (!parsed.layout || (parsed.layout.kind !== 'leaf' && parsed.layout.kind !== 'split')) {
      return null;
    }
    if (!hasPaneLists(parsed.layout)) return null;
    const cleanedLayout = scrubUnsupportedSelections(parsed.layout);
    const oversized = raw.length > MAX_LAYOUT_SNAPSHOT_CHARS;
    const repaired = repairPaneLayout(
      oversized ? withoutWorkspaceNodes(cleanedLayout) : cleanedLayout
    );
    const { workspaceId, ...rest } = parsed;
    const restored: PersistedDashboard = {
      ...rest,
      layout: repaired.layout,
      ...(typeof workspaceId === 'string' && workspaceId ? { workspaceId } : {}),
    };
    reportPaneLayoutRepairs('persisted-load', repaired.repairs);
    if (oversized) {
      console.warn('[pane-layout] compacting oversized layout snapshot', {
        chars: raw.length,
        budget: MAX_LAYOUT_SNAPSHOT_CHARS,
      });
    }
    if (repaired.repairs.length > 0 || oversized) {
      // localStorage is synchronous. Write the corrected shape back exactly
      // once during load so a crash/reload before the normal debounce cannot
      // resurrect the malformed ratios or the oversized payload.
      savePersistedDashboard(restored);
    }
    return restored;
  } catch (err) {
    console.error('[pane-layout] could not restore layout snapshot', getErrorMessage(err));
    return null;
  }
}

/**
 * Whether a selection carries one-shot scroll hints, which are stripped before
 * persisting. A stored `focusMessageId` would refetch `?around=` on every
 * reload, which 404s once the message falls outside the default window and
 * leaves the thread blank; a restored `focusRequestId` would look like a
 * fresh seek to the chat view. An agent page's `focusTab` is a one-shot hint
 * the same way.
 */
function hasTransientFocus(selection: DetailSelection): boolean {
  return (
    !!selection &&
    (('focusMessageId' in selection && selection.focusMessageId !== undefined) ||
      ('focusEntryId' in selection && selection.focusEntryId !== undefined) ||
      ('openEntryId' in selection && selection.openEntryId !== undefined) ||
      ('focusTab' in selection && selection.focusTab !== undefined) ||
      ('focusRequestId' in selection && selection.focusRequestId !== undefined))
  );
}

function withoutTransientFocus<T extends NonNullableSelection>(selection: T): T {
  if (!hasTransientFocus(selection)) return selection;
  const {
    focusMessageId: _focusMessageId,
    focusEntryId: _focusEntryId,
    openEntryId: _openEntryId,
    focusTab: _focusTab,
    focusRequestId: _focusRequestId,
    ...persistedSelection
  } = selection as T & {
    focusMessageId?: string;
    focusEntryId?: string;
    openEntryId?: string;
    focusTab?: string;
    focusRequestId?: number;
  };
  return persistedSelection as T;
}

function stripTransientSelection(layout: LayoutNode): LayoutNode {
  if (layout.kind === 'leaf') {
    // The back/forward stack holds the same selections, so a hint that was
    // stripped from `selection` must not survive in `history.entries`.
    const historyDirty = layout.history.entries.some(hasTransientFocus);
    const selectionDirty = hasTransientFocus(layout.selection);
    if (!historyDirty && !selectionDirty) return layout;
    return {
      ...layout,
      selection: layout.selection ? withoutTransientFocus(layout.selection) : layout.selection,
      history: historyDirty
        ? { ...layout.history, entries: layout.history.entries.map(withoutTransientFocus) }
        : layout.history,
    };
  }
  if (layout.kind === 'split') {
    return {
      ...layout,
      children: layout.children.map(stripTransientSelection),
    };
  }
  return layout;
}

/**
 * Drop a workspace selection's hydrated node. The node is a render cache
 * (a container's carries its whole subtree, a doc's its full body), and
 * `useDashboardLayout` re-hydrates id-only selections from the tree.
 */
function withoutNode<T extends { node?: unknown }>(selection: T): T {
  if (selection.node === undefined) return selection;
  const { node: _node, ...rest } = selection;
  return rest as T;
}

function withoutWorkspaceNode(selection: DetailSelection): DetailSelection {
  if (!selection) return selection;
  switch (selection.kind) {
    case 'doc':
      return withoutNode(selection);
    case 'thread':
      return withoutNode(selection);
    case 'container':
      return withoutNode(selection);
    case 'image':
      return withoutNode(selection);
    default:
      return selection;
  }
}

function withoutWorkspaceNodes(layout: LayoutNode): LayoutNode {
  return mapSelections(layout, withoutWorkspaceNode);
}

/**
 * Keep at most `depth` history entries per pane, centered on the back stack
 * of the current entry so back navigation survives before forward does.
 */
function trimPaneHistory(layout: LayoutNode, depth: number): LayoutNode {
  if (layout.kind === 'split') {
    const children = layout.children.map((child) => trimPaneHistory(child, depth));
    return children.some((child, i) => child !== layout.children[i])
      ? { ...layout, children }
      : layout;
  }
  const { entries, index } = layout.history;
  if (entries.length <= depth) return layout;
  if (index < 0) {
    return { ...layout, history: { entries: entries.slice(-depth), index: -1 } };
  }
  const start = Math.min(Math.max(0, index - (depth - 1)), entries.length - depth);
  return {
    ...layout,
    history: { entries: entries.slice(start, start + depth), index: index - start },
  };
}

// Storage failures repeat on every debounced save; report each episode once.
let persistFailureReported = false;

/** Name the storage failure (`QuotaExceededError`, `SecurityError`, …) in logs. */
function storageErrorMessage(err: unknown): string {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return `${err.name}: ${err.message}`;
  }
  return getErrorMessage(err, 'localStorage write failed');
}

function serializeSnapshot(
  layout: LayoutNode,
  activeLeafId: string | null,
  workspaceId: string | null
): string {
  const payload: PersistedDashboard = {
    version: LAYOUT_STORAGE_VERSION,
    layout,
    activeLeafId,
    ...(workspaceId ? { workspaceId } : {}),
  };
  return JSON.stringify(payload);
}

/**
 * Write the snapshot, falling back to shorter pane histories when it is over
 * the size budget or the browser rejects it (quota exceeded). The current
 * selection of every pane always survives; only back/forward depth is lost.
 */
function writeSnapshot(
  layout: LayoutNode,
  activeLeafId: string | null,
  workspaceId: string | null
): void {
  const candidates = [
    layout,
    trimPaneHistory(layout, TRIMMED_HISTORY_DEPTH),
    trimPaneHistory(layout, 1),
  ];
  let lastError: unknown = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const raw = serializeSnapshot(candidates[i], activeLeafId, workspaceId);
    const isLast = i === candidates.length - 1;
    if (!isLast && raw.length > MAX_LAYOUT_SNAPSHOT_CHARS) continue;
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, raw);
      if (candidates[i] !== layout) {
        console.warn('[pane-layout] saved layout with trimmed pane history', {
          chars: raw.length,
          historyDepth: isLast ? 1 : TRIMMED_HISTORY_DEPTH,
          reason: lastError === null ? 'size-budget' : storageErrorMessage(lastError),
        });
      }
      persistFailureReported = false;
      return;
    } catch (err) {
      lastError = err;
    }
  }
  if (!persistFailureReported) {
    persistFailureReported = true;
    console.error(
      '[pane-layout] could not persist layout snapshot; open panes will not survive a reload',
      storageErrorMessage(lastError)
    );
  }
}

/** Save the layout, stamped with the workspace it belongs to when that is known. */
export function savePersistedDashboard(state: {
  layout: LayoutNode;
  activeLeafId: string | null;
  workspaceId?: string | null;
}): void {
  if (typeof window === 'undefined') return;
  const repaired = repairPaneLayout(state.layout);
  reportPaneLayoutRepairs('persisted-save', repaired.repairs);
  const layout = withoutWorkspaceNodes(stripTransientSelection(repaired.layout));
  writeSnapshot(layout, state.activeLeafId, state.workspaceId ?? null);
}
