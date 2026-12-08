'use client';

import { isApiError } from '@schoolcoin/api-client';
import { useApi } from '@schoolcoin/api-client/react';
import type { PosLookupResult } from '@schoolcoin/types';
import { errorMessage } from '@schoolcoin/ui';
import { useCallback, useRef, useState } from 'react';

export type ScannedStudent = PosLookupResult & { cardCode: string };

/**
 * Card-code → student lookup shared by every way a code reaches the POS
 * (USB scanner, webcam, manual entry, demo list). Ignores a second code while
 * one is in flight so a double scan cannot race (FR-POS-03, FR-POS-04).
 */
export function useStudentLookup(onFound: (student: ScannedStudent) => void) {
  const api = useApi();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const found = useRef(onFound);
  found.current = onFound;

  const lookup = useCallback(
    async (code: string): Promise<boolean> => {
      const cardCode = code.trim();
      if (!cardCode || inFlight.current) return false;
      inFlight.current = true;
      setPending(true);
      setError(null);
      try {
        const result = await api.pos.lookup({ cardCode });
        found.current({ ...result, cardCode });
        return true;
      } catch (err) {
        setError(
          isApiError(err, 'CARD_NOT_FOUND') || isApiError(err, 'CARD_INACTIVE')
            ? 'Thẻ không hợp lệ — vui lòng đến văn phòng.'
            : errorMessage(err),
        );
        return false;
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [api],
  );

  const clearError = useCallback(() => setError(null), []);

  return { lookup, pending, error, clearError };
}
