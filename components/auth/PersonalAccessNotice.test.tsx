import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PersonalAccessNotice } from '@/components/auth/PersonalAccessNotice';

describe('PersonalAccessNotice', () => {
  it('says own keys are unavailable and links to the repository', () => {
    render(<PersonalAccessNotice byokEnabled={false} />);

    expect(screen.getByText(/own Spotify API key isn't available/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /self-host/ })).toHaveAttribute(
      'href',
      'https://github.com/vtietz/listmagify',
    );
  });

  it('offers the own key when it is enabled', () => {
    render(<PersonalAccessNotice byokEnabled />);

    expect(screen.getByText(/you can use your own Spotify API key/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /self-host/ })).not.toBeInTheDocument();
  });

  it('says nothing about own keys while the setting is unknown', () => {
    render(<PersonalAccessNotice byokEnabled={null} />);

    expect(screen.queryByText(/own Spotify API key/)).not.toBeInTheDocument();
  });
});
