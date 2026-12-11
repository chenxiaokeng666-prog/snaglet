import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';
import styles from './ErrorBoundary.module.scss';

function BrokenChild(): never {
  throw new Error('Boom');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('renders the fallback with stylesheet classes when a child throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const { container } = render(
      <ErrorBoundary label="Calendar">
        <BrokenChild />
      </ErrorBoundary>
    );

    const root = container.firstElementChild;
    expect(root).toHaveClass(styles.root);
    expect(root?.firstElementChild).toHaveClass(styles.card);

    const title = screen.getByText('Calendar failed to render');
    expect(title).toHaveClass(styles.title);

    const message = screen.getByText('Boom');
    expect(message).toHaveClass(styles.message);

    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button).toHaveClass(styles.button);
  });
});
