import type { ReactNode } from 'react';
import { CodeCopyButton } from './CodeCopyButton';
import styles from './CodeBlock.module.scss';

interface CodeBlockProps {
  source: string;
  language?: string;
  children: ReactNode;
}

export function CodeBlock({ source, language, children }: CodeBlockProps) {
  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <span className={styles.codeLanguage}>{language || 'Plain text'}</span>
        <CodeCopyButton source={source} variant="header" />
      </div>
      {children}
    </div>
  );
}
