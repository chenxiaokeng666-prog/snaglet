import { useEffect, useRef, useState, type FC } from 'react';
import { Button, Modal } from '@desktop/components';
import { threadsApi, type ThreadSummaryRecord } from '@desktop/utils/api';
import { formatDateTime, formatModelUsed, getErrorMessage } from '@snaglet/shared/utils';
import styles from './SummaryTimeline.module.scss';

function summaryMeta(summary: ThreadSummaryRecord): string {
  const count = summary.messagesInWindow;
  const model = formatModelUsed(summary.modelUsed);
  return [
    `Version ${summary.version}`,
    summary.isCurrent && 'in use',
    count > 0 && `${count} turn${count === 1 ? '' : 's'} summarized`,
    model && `via ${model}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

interface SummaryTimelineProps {
  threadId: string;
  agentId: string;
  agentName: string;
  /** A deep-linked summary: scrolled into view and highlighted once the list loads. */
  focusSummaryId: string | null;
}

/** One agent's summaries in this thread, newest first, each opening in full in a modal. */
export const SummaryTimeline: FC<SummaryTimelineProps> = ({
  threadId,
  agentId,
  agentName,
  focusSummaryId,
}) => {
  const [summaries, setSummaries] = useState<ThreadSummaryRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadN, setLoadN] = useState(0);
  const [opened, setOpened] = useState<ThreadSummaryRecord | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let canceled = false;
    setSummaries(null);
    setError(null);
    threadsApi.listAgentSummaries(threadId, agentId).then(
      (rows) => {
        if (!canceled) setSummaries([...rows].sort((a, b) => b.version - a.version));
      },
      (err: unknown) => {
        if (!canceled) setError(getErrorMessage(err, 'Failed to load summaries'));
      }
    );
    return () => {
      canceled = true;
    };
  }, [threadId, agentId, loadN]);

  const loaded = summaries !== null;
  useEffect(() => {
    if (!focusSummaryId || !loaded) return;
    Array.from(listRef.current?.children ?? [])
      .find((entry) => entry.getAttribute('data-summary-id') === focusSummaryId)
      ?.scrollIntoView({ block: 'center' });
  }, [focusSummaryId, loaded]);

  if (error) {
    return (
      <div className={styles.status} role="alert">
        <span className={styles.error}>{error}</span>
        <Button variant="ghost" size="sm" onClick={() => setLoadN((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }
  if (!summaries) {
    return (
      <p className={styles.status} role="status">
        Loading summaries…
      </p>
    );
  }
  if (summaries.length === 0) {
    return (
      <p className={styles.status}>
        No summaries yet. {agentName} has not been compacted in this thread.
      </p>
    );
  }

  return (
    <>
      <ol ref={listRef} className={styles.timeline} aria-label={`Summaries from ${agentName}`}>
        {summaries.map((summary) => (
          <li
            key={summary.id}
            className={styles.entry}
            data-summary-id={summary.id}
            data-current={summary.isCurrent || undefined}
            data-focused={summary.id === focusSummaryId || undefined}
          >
            <time className={styles.when} dateTime={summary.createdAt}>
              {formatDateTime(summary.createdAt)}
            </time>
            <span className={styles.meta}>{summaryMeta(summary)}</span>
            <p className={styles.preview}>{summary.summaryText}</p>
            <Button
              variant="link"
              size="sm"
              aria-label={`Open full summary, version ${summary.version}`}
              onClick={() => setOpened(summary)}
            >
              Open full summary
            </Button>
          </li>
        ))}
      </ol>
      {opened && (
        <Modal panelClassName={styles.fullPanel} onClose={() => setOpened(null)}>
          <Modal.Header>Summary · {formatDateTime(opened.createdAt)}</Modal.Header>
          <Modal.Body>
            <span className={styles.meta}>{summaryMeta(opened)}</span>
            <p className={styles.fullText}>{opened.summaryText}</p>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="ghost" size="sm" onClick={() => setOpened(null)}>
              Close
            </Button>
          </Modal.Footer>
        </Modal>
      )}
    </>
  );
};
