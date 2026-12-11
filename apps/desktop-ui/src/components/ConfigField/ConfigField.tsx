import type { FC, ReactNode } from 'react';
import styles from './ConfigField.module.scss';

interface ConfigFieldProps {
  label: string;
  children: ReactNode;
}

export const ConfigField: FC<ConfigFieldProps> = ({ label, children }) => (
  <div className={styles.configField}>
    <label className={styles.configFieldLabel}>{label}</label>
    {children}
  </div>
);
