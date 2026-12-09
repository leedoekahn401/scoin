import { EventEmitter } from 'node:events';
import type { TopUpEvent } from '@schoolcoin/types';

/**
 * Fired once a top-up is paid or expires, for the parent's SSE stream (FR-TOP-05, NFR-PERF-02).
 * shortcut: in-process, so it only reaches streams on the same API instance; move to Postgres
 * LISTEN/NOTIFY if the API ever runs as more than one process.
 */
export const topUpEvents = new EventEmitter().setMaxListeners(0);

export function emitTopUpEvent(event: TopUpEvent): void {
  topUpEvents.emit('event', event);
}
