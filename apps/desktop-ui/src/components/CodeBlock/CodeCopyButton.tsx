import { CopyToClipboardButton } from '@desktop/components/CopyToClipboardButton';
import { showToast } from '@desktop/utils/toast';
import styles from './CodeCopyButton.module.scss';

interface CodeCopyButtonProps {
  source: string;
  variant: 'header' | 'toolbar';
}

export function CodeCopyButton({ source, variant }: CodeCopyButtonProps) {
  return (
    <CopyToClipboardButton
      className={styles[variant]}
      value={source}
      aria-label="Copy code"
      idleTitle="Copy code"
      stopPropagation
      onDoubleClick={(event) => event.stopPropagation()}
      onCopyError={() => showToast("Couldn't copy code")}
    />
  );
}
