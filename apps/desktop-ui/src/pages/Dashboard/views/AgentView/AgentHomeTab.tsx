import { useEffect, useState, type FC } from 'react';
import type { SnagletAgent } from '@snaglet/shared/types';
import { Button } from '@desktop/components';
import { agentsApi, type HomeThreadSummary } from '@desktop/utils/api';
import { getErrorMessage } from '@snaglet/shared/utils';
import { HomeThreadView } from '../HomeThreadView';
import styles from './AgentHomeTab.module.scss';

interface AgentHomeTabProps {
  agent: SnagletAgent;
}

/**
 * The agent page's Home tab: the agent's home thread, in full. Every agent has
 * exactly one, made with the agent, so there is nothing to choose or start
 * here: the tab reads the thread's id and shows it.
 */
export const AgentHomeTab: FC<AgentHomeTabProps> = ({ agent }) => {
  const agentId = agent.id;
  const [thread, setThread] = useState<HomeThreadSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let canceled = false;
    setError(null);
    agentsApi.getHomeThread(agentId).then(
      (row) => {
        if (!canceled) setThread(row);
      },
      (err: unknown) => {
        if (!canceled) setError(getErrorMessage(err));
      }
    );
    return () => {
      canceled = true;
    };
  }, [agentId, attempt]);

  if (error) {
    return (
      <div className={styles.root}>
        <p className={styles.error} role="alert">
          Couldn’t load {agent.name}’s home thread: {error}
        </p>
        <Button variant="neutral" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      {thread ? (
        <div className={styles.thread}>
          <HomeThreadView key={thread.id} threadId={thread.id} title={thread.title} />
        </div>
      ) : (
        <p className={styles.note}>Loading…</p>
      )}
    </div>
  );
};
