import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CodeBlock } from './CodeBlock';

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
});

it('renders the supplied content and copies the original source independently', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const source = '\tfirst line  \n\nlast line\n';
  render(
    <CodeBlock source={source}>
      <strong>Rendered content</strong>
    </CodeBlock>
  );

  expect(screen.getByText('Rendered content')).toBeVisible();
  expect(screen.getByText('Plain text')).toBeVisible();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy code' })));
  expect(writeText).toHaveBeenCalledWith(source);
});
