import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { showToast } from '@desktop/utils/toast';
import { MarkdownRenderer } from './MarkdownRenderer';

vi.mock('@desktop/utils/toast', () => ({ showToast: vi.fn() }));

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.useRealTimers();
});

it('copies only the selected block with its original whitespace and nested fences', async () => {
  vi.useFakeTimers();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const source = '    你好\n\n\tline  \n```text\ninside\n```\n';
  const content = ['`inline`', '```', 'A', '```', '````markdown', source, '````'].join('\n');
  render(<MarkdownRenderer content={content} />);
  const buttons = screen.getAllByRole('button', { name: 'Copy code' });
  expect(buttons).toHaveLength(2);
  await act(async () => fireEvent.click(buttons[1]));
  expect(writeText).toHaveBeenCalledWith(source);
  expect(buttons[0]).toHaveAttribute('title', 'Copy code');
  expect(buttons[1]).toHaveAttribute('title', 'Copied!');
  act(() => vi.advanceTimersByTime(1500));
  expect(buttons[1]).toHaveAttribute('title', 'Copy code');
});

it('allows a retry after the clipboard rejects a write', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<MarkdownRenderer content={'~~~\nB\n~~~'} />);
  const button = screen.getByRole('button', { name: 'Copy code' });
  await act(async () => fireEvent.click(button));
  expect(button).toHaveAttribute('title', 'Copied!');
  writeText.mockRejectedValueOnce(new Error('denied'));
  await act(async () => fireEvent.click(button));
  expect(showToast).toHaveBeenCalledWith("Couldn't copy code");
  expect(button).toHaveAttribute('title', 'Copy code');
  await act(async () => fireEvent.click(button));
  expect(writeText).toHaveBeenLastCalledWith('B');
  expect(button).toHaveAttribute('title', 'Copied!');
});
