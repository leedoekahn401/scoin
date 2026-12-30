'use client';

import type { IScannerControls } from '@zxing/browser';
import { Button, Modal, Notice } from '@schoolcoin/ui';
import { Camera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface WebcamScanDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called once with the decoded card code; the dialog stops the camera first. */
  onCode: (code: string) => void;
}

type CameraState = 'starting' | 'scanning' | 'error';

function cameraErrorMessage(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Trình duyệt chưa được phép dùng camera. Hãy cho phép camera rồi thử lại.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'Không tìm thấy camera trên máy này.';
  }
  if (name === 'NotReadableError') {
    return 'Camera đang được ứng dụng khác sử dụng.';
  }
  return 'Không mở được camera. Hãy dùng máy quét hoặc nhập mã thẻ.';
}

/**
 * Reads the QR on a student card with the laptop webcam (FR-POS-03, SRS: @zxing/browser).
 * The camera runs only while the dialog is open and stops as soon as a code is read.
 */
export function WebcamScanDialog({ open, onClose, onCode }: WebcamScanDialogProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [state, setState] = useState<CameraState>('starting');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let done = false;
    let controls: IScannerControls | null = null;
    setState('starting');
    setError(null);

    async function start() {
      const video = videoRef.current;
      if (!video) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera chỉ dùng được khi mở POS qua HTTPS hoặc localhost.');
        setState('error');
        return;
      }
      try {
        const { BrowserQRCodeReader } = await import('@zxing/browser');
        if (cancelled) return;
        const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 150 });
        const started = await reader.decodeFromVideoDevice(undefined, video, (result, _err, c) => {
          if (!result || done) return;
          done = true;
          c.stop();
          onCodeRef.current(result.getText());
        });
        if (cancelled) {
          started.stop();
          return;
        }
        controls = started;
        setState('scanning');
      } catch (err) {
        if (cancelled) return;
        setError(cameraErrorMessage(err));
        setState('error');
      }
    }

    void start();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [open, attempt]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Quét thẻ bằng camera"
      description="Đưa mã QR trên thẻ học sinh vào giữa khung hình."
      size="md"
      footer={
        <Button variant="ghost" size="lg" onClick={onClose}>
          Đóng
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[var(--ui-radius)] border border-border bg-surface-inset">
          <video
            ref={videoRef}
            aria-label="Hình từ camera"
            muted
            playsInline
            className="size-full -scale-x-100 object-cover"
          />
          {state === 'starting' && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-ink-muted">
              <Camera className="size-5" />
              Đang mở camera…
            </div>
          )}
        </div>
        {state === 'error' && error && (
          <Notice
            tone="danger"
            action={
              <Button size="lg" onClick={() => setAttempt((n) => n + 1)}>
                Thử lại
              </Button>
            }
          >
            {error}
          </Notice>
        )}
      </div>
    </Modal>
  );
}
