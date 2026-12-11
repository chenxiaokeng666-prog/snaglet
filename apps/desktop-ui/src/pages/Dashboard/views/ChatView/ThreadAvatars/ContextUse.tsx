import { useId, useState, type FC } from 'react';
import { Button } from '@desktop/components';
import { LeafToggle } from '@desktop/components/Icons';
import { threadsApi, type ThreadContextUsage } from '@desktop/utils/api';
import { getErrorMessage, relativeFromNow } from '@snaglet/shared/utils';
import { CONTEXT_WARNING_PERCENT } from './useContextUsage';
import styles from './AgentSettingsPage.module.scss';

const tokens = (n: number) => `${n.toLocaleString()} tokens`;

function breakdownRows(usage: ThreadContextUsage): [label: string, value: string][] {
  const { tokens: t, budget, latestSummary } = usage;
  const rows: [string, string][] = [
    [
      'Total sent',
      `${t.estimated.toLocaleString()} / ${tokens(budget.contextWindowTokens)} · ${Math.round(usage.percent * 10) / 10}%`,
    ],
    [
      'Messages counted',
      t.compressed && t.keptMessages != null
        ? `${t.messagesCounted} → ${t.keptMessages} after compression`
        : String(t.messagesCounted),
    ],
    ['System prompt', tokens(t.systemPromptTokens)],
    ['Tool schemas', `${tokens(t.toolCatalogTokens)} · ${t.toolCount} advertised`],
    ['Messages', tokens(t.messageTokens)],
    [
      'Usable message budget',
      `${tokens(budget.usableBudget)} · messages at ${Math.round(usage.percentOfUsable * 10) / 10}%`,
    ],
    ['Compression threshold', tokens(budget.tokenThreshold)],
    ['Output reserve', tokens(budget.maxOutputTokens)],
  ];
  if (latestSummary) {
    rows.push([
      'Last compacted',
      `v${latestSummary.version} · ${relativeFromNow(latestSummary.createdAt ?? latestSummary.updatedAt)}`,
    ]);
  }
  return rows;
}

interface ContextUseProps {
  threadId: string;
  agentId: string;
  usage: ThreadContextUsage | null;
  /** A compaction of this agent is running, wherever it was started. */
  compacting: boolean;
}

/** How full the agent's context window is, the figures behind it, and Compact. */
export const ContextUse: FC<ContextUseProps> = ({ threadId, agentId, usage, compacting }) => {
  const [open, setOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const breakdownId = useId();
  const busy = compacting || requesting;

  const compact = async () => {
    setError(null);
    setRequesting(true);
    try {
      const result = await threadsApi.compactAgent(threadId, agentId);
      if (!result.folded) setError('Nothing to fold yet.');
    } catch (err) {
      setError(getErrorMessage(err, 'Compaction failed'));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className={styles.block}>
      <div className={styles.contextRow}>
        <button
          type="button"
          className={styles.contextToggle}
          aria-expanded={open && usage !== null}
          aria-controls={breakdownId}
          disabled={usage === null}
          onClick={() => setOpen((value) => !value)}
        >
          <span className={styles.contextLabel}>
            {usage ? `${Math.round(usage.percent)}% of context used` : 'Context use unknown'}
            <LeafToggle open={open && usage !== null} className={styles.leaf} />
          </span>
          <span
            className={styles.contextBar}
            data-warning={
              usage !== null && usage.percent >= CONTEXT_WARNING_PERCENT ? 'true' : undefined
            }
            aria-hidden
          >
            <span style={{ width: `${Math.max(0, Math.min(100, usage?.percent ?? 0))}%` }} />
          </span>
        </button>
        <Button
          size="sm"
          disabled={busy}
          title="Summarize this agent's older messages now, so its next turn sends less"
          onClick={() => void compact()}
        >
          {busy ? 'Compacting…' : 'Compact'}
        </Button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {open && usage && (
        <div id={breakdownId} className={styles.breakdown}>
          <h4 className={styles.breakdownTitle}>Current context</h4>
          <dl className={styles.breakdownRows}>
            {breakdownRows(usage).map(([label, value]) => (
              <div key={label} className={styles.breakdownRow}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {usage.budget.overheadFloored && (
            <p className={styles.note}>
              The system prompt and tool schemas exceed this model&apos;s window, so the message
              budget was floored to keep the thread runnable.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
