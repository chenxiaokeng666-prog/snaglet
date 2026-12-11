import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PartyAvatar } from './PartyAvatar';

describe('PartyAvatar', () => {
  it('keeps agent rendering unchanged: flower without a ring', () => {
    render(<PartyAvatar party={{ agentId: 'test-agent-a' }} />);
    const avatar = screen.getByTestId('party-avatar');
    expect(avatar.getAttribute('data-kind')).toBe('agent');
    expect(avatar.querySelector('svg')).not.toBeNull();
  });

  it('shows an agent picture over its flower', () => {
    render(<PartyAvatar party={{ agentId: 'a', avatarUrl: 'x.png' }} />);
    const avatar = screen.getByTestId('party-avatar');
    expect(avatar.querySelector('img')).not.toBeNull();
    expect(avatar.querySelector('svg')).toBeNull();
  });
});
