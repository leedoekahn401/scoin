'use client';

import { useApi } from '@schoolcoin/api-client/react';
import {
  Avatar,
  Button,
  DEMO_TOOLS,
  Field,
  IconButton,
  Input,
  Money,
  Notice,
  Select,
  formatCredits,
} from '@schoolcoin/ui';
import { useQuery } from '@tanstack/react-query';
import { Camera, ScanLine, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { queryKeys } from '@/lib/query-keys';

import type { ScannedStudent } from './use-student-lookup';

interface StudentCardProps {
  student: ScannedStudent | null;
  onClear: () => void;
  onLookup: (code: string) => Promise<boolean>;
  onOpenWebcam: () => void;
  pending: boolean;
  error: string | null;
  onClearError: () => void;
}

/**
 * The student panel (FR-POS-04): before a scan it offers manual entry, the
 * webcam and (in demo builds) the seeded cards; after a scan it shows who is
 * paying so the cashier can match the face to the card. The USB scanner is
 * handled by the page, so it works on every state of this panel.
 */
export function StudentCard({
  student,
  onClear,
  onLookup,
  onOpenWebcam,
  pending,
  error,
  onClearError,
}: StudentCardProps) {
  useEffect(() => {
    if (!student) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClear();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [student, onClear]);

  if (student) {
    return (
      <div className="border-b border-border p-5">
        <div className="flex items-start gap-4">
          <Avatar size="xl" shape="rounded" name={student.fullName} src={student.photoUrl} />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-display text-xl font-semibold leading-tight tracking-tight text-ink-fg">
                  {student.fullName}
                </p>
                <p className="mt-0.5 text-sm text-ink-muted">Lớp {student.className}</p>
              </div>
              <IconButton label="Đổi học sinh (Esc)" size="lg" className="-m-1.5" onClick={onClear}>
                <X />
              </IconButton>
            </div>
            <div className="mt-3 flex items-end justify-between gap-3">
              <Money size="lg" credits={student.balance} />
              <span className="pb-1 text-right text-[0.8125rem] text-ink-muted">
                {student.remainingToday === null ? (
                  'Không giới hạn ngày'
                ) : (
                  <>
                    Hôm nay còn
                    <span className="block text-sm font-semibold tabular text-ink-fg">
                      {formatCredits(student.remainingToday)}
                    </span>
                  </>
                )}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ScanPrompt
      onLookup={onLookup}
      onOpenWebcam={onOpenWebcam}
      pending={pending}
      error={error}
      onClearError={onClearError}
    />
  );
}

/** Shown until a card is read; unmounts (and forgets the typed code) once it is. */
function ScanPrompt({
  onLookup,
  onOpenWebcam,
  pending,
  error,
  onClearError,
}: Omit<StudentCardProps, 'student' | 'onClear'>) {
  const api = useApi();
  const [manualCode, setManualCode] = useState('');

  const demoCards = useQuery({
    queryKey: queryKeys.demoCards,
    queryFn: () => api.dev.demoCards(),
    enabled: DEMO_TOOLS,
  });

  return (
    <div className="border-b border-border p-4">
      <div className="flex flex-col gap-3 rounded-[var(--ui-radius)] border border-dashed border-border-strong bg-paper-bg p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-medium text-ink-fg">
            <ScanLine className="size-5 text-ink-muted" />
            {pending ? 'Đang tìm học sinh…' : 'Quét thẻ học sinh'}
          </p>
          <Button
            variant="secondary"
            size="lg"
            leadingIcon={<Camera />}
            onClick={onOpenWebcam}
            disabled={pending}
          >
            Dùng camera
          </Button>
        </div>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void onLookup(manualCode);
          }}
        >
          <Field label="Nhập mã thẻ" className="min-w-0 flex-1">
            {(p) => (
              <Input
                {...p}
                value={manualCode}
                onChange={(e) => {
                  setManualCode(e.target.value);
                  onClearError();
                }}
                placeholder="Nhập mã thẻ"
                inputSize="lg"
                autoComplete="off"
                disabled={pending}
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            disabled={pending || manualCode.trim().length === 0}
          >
            Tìm
          </Button>
        </form>
        {DEMO_TOOLS && demoCards.data && demoCards.data.length > 0 && (
          <Field label="Thẻ demo">
            {(p) => (
              <Select
                {...p}
                defaultValue=""
                onChange={(e) => {
                  const code = e.target.value;
                  if (code) void onLookup(code);
                  e.target.value = '';
                }}
              >
                <option value="">Chọn thẻ demo</option>
                {demoCards.data.map((card) => (
                  <option key={card.cardCode} value={card.cardCode}>
                    {card.fullName} · {card.className}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </div>
    </div>
  );
}
