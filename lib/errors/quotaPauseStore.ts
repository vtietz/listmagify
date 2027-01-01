"use client";

/**
 * Remembers which providers currently refuse requests because their quota is used up.
 * Shown as a banner: a block lasts for hours and hits many requests, so a dialog for
 * each of them would only be in the way.
 */

import { create } from 'zustand';
import type { MusicProviderId } from '@/lib/music-provider/types';
import type { AppError } from './types';

export type QuotaPause = {
  error: AppError;
  /** Epoch milliseconds */
  until: number;
  isDismissed: boolean;
};

interface QuotaPauseState {
  pauses: Partial<Record<MusicProviderId, QuotaPause>>;
  notePause: (providerId: MusicProviderId, error: AppError, until: number) => void;
  dismiss: (providerId: MusicProviderId) => void;
  clear: (providerId: MusicProviderId) => void;
}

/** Endpoints report slightly different reset times; those do not bring back a dismissed banner. */
const SAME_PAUSE_TOLERANCE_MS = 5 * 60 * 1000;

export const useQuotaPauseStore = create<QuotaPauseState>((set) => ({
  pauses: {},

  notePause: (providerId, error, until) => set((state) => {
    const current = state.pauses[providerId];
    if (current && until <= current.until) return state;
    const isDismissed = current !== undefined
      && current.isDismissed
      && until - current.until < SAME_PAUSE_TOLERANCE_MS;
    return { pauses: { ...state.pauses, [providerId]: { error, until, isDismissed } } };
  }),

  dismiss: (providerId) => set((state) => {
    const current = state.pauses[providerId];
    return current ? { pauses: { ...state.pauses, [providerId]: { ...current, isDismissed: true } } } : state;
  }),

  clear: (providerId) => set((state) => {
    const { [providerId]: _ended, ...pauses } = state.pauses;
    return { pauses };
  }),
}));
