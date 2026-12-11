import { useEffect, useState, type FC } from 'react';
import { Button, Section } from '@desktop/components';
import { threadsApi } from '@desktop/utils/api';
import { InfoHint } from './InfoHint';
import styles from './ChatSettings.module.scss';

const TRIM_EXPLANATION =
  'Choose the first and last message to keep; the thread dims everything outside that range. Nothing is deleted until you review and confirm the trim.';

export interface HistorySectionProps {
  threadId: string;
  /** Current size, e.g. "1,820 messages · 12.6 MB"; null while it loads. */
  trimSummary?: string | null;
  /** Per-table storage breakdown appended to the help tooltip. */
  trimDetail?: string | null;
  /** Why the current size could not be read. */
  trimError?: string | null;
  trimResult?: string | null;
  onOpenTrim: () => void;
  /** A subagent helper's hidden thread: Trim only. */
  helperThread?: boolean;
}

export const HistorySection: FC<HistorySectionProps> = ({
  threadId,
  trimSummary,
  trimDetail,
  trimError,
  trimResult,
  onOpenTrim,
  helperThread = false,
}) => {
  const [nearTrimThreshold, setNearTrimThreshold] = useState(false);
  useEffect(() => {
    setNearTrimThreshold(false);
    if (helperThread) return;
    let canceled = false;
    threadsApi
      .listParticipants(threadId)
      .then((participants) =>
        Promise.all(
          participants
            .filter((participant) => participant.kind === 'agent' && participant.agentId)
            .map((participant) =>
              threadsApi.getContextUsage(threadId, participant.agentId).catch(() => null)
            )
        )
      )
      .then((usages) => {
        if (canceled) return;
        setNearTrimThreshold(
          usages.some(
            (usage) =>
              usage != null &&
              usage.budget.tokenThreshold > 0 &&
              usage.tokens.messageTokens / usage.budget.tokenThreshold >= 0.75
          )
        );
      })
      .catch(() => {
        if (!canceled) setNearTrimThreshold(false);
      });
    return () => {
      canceled = true;
    };
  }, [threadId, helperThread]);

  return (
    <Section
      label={
        <span className={styles.labelWithHint}>
          History
          <InfoHint
            topic="trimming message history"
            text={trimDetail ? `${TRIM_EXPLANATION} ${trimDetail}` : TRIM_EXPLANATION}
          />
        </span>
      }
    >
      {nearTrimThreshold && (
        <div className={styles.trimNotice} role="status">
          <span>Message history is nearing the auto-compaction threshold.</span>
          <Button variant="ghost" size="sm" onClick={onOpenTrim}>
            Trim now
          </Button>
        </div>
      )}
      <div className={styles.historyRow}>
        <span className={styles.historyText} aria-live="polite">
          {trimSummary ??
            (trimError ? 'Current size unavailable.' : 'Reading current thread size…')}
        </span>
        <Button size="sm" onClick={onOpenTrim}>
          Trim…
        </Button>
      </div>
      {trimResult && (
        <p className={styles.historyResult} role="status">
          {trimResult}
        </p>
      )}
    </Section>
  );
};
