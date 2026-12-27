/**
 * useSSE — connect to /events, push records into feedStore, expose connection state.
 *
 * @see ${CLAUDE_PROJECT_DIR}/.claude/skills/ui-designer/references/tui/signature-pulse.md §6
 */

import { useEffect, useRef, useState } from 'react';
import { EventSource as NodeEventSource } from 'eventsource';
import { feedStore } from '../stores/feed-store';
import type { Request } from '../types';
import { createSilenceCheck } from '@spyglass/types';

export type SSEStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** Milliseconds of silence before connection is considered stale. */
export const STALE_MS = 2000;

export type UseSSEResult = {
  status: SSEStatus;
  eventsPerSec: number;
  lastEventAt: number | null;
  /** True for 400ms after the first event on a freshly-opened connection. */
  flashOk: boolean;
  /** 10s-bucketed token counts for the past 30 minutes. */
  pulseBuckets: readonly number[];
  /** 10s-bucketed request counts for the past 30 minutes (actual request count, not tokens). */
  requestBuckets: readonly number[];
};

const BUCKET_COUNT = 180;
const BUCKET_MS = 10_000;

/** 다시 붙었을 때 읽는 행 수와, 마지막 이벤트보다 더 거슬러 읽는 시간(도구 행의 시각은 시작 시각이라 끝난 때보다 이르다). */
const REFILL_LIMIT = 200;
const REFILL_LOOKBACK_MS = 10 * 60_000;

/** 이벤트 data 와 /api/requests 행은 같은 모양(NormalizedRequest)이다. */
function toRequest(data: any): Request {
  return {
    id: data.id,
    session_id: data.session_id,
    type: data.type,
    request_type: data.request_type,
    tool_name: data.tool_name,
    tool_detail: data.tool_detail,
    tool_use_id: data.tool_use_id,
    event_type: data.event_type,
    tokens_input: data.tokens_input,
    tokens_output: data.tokens_output,
    tokens_total: data.tokens_total,
    tokens_cache_read: data.tokens_cache_read ?? data.cache_read_tokens,
    tokens_cache_creation: data.tokens_cache_creation ?? data.cache_creation_tokens,
    duration_ms: data.duration_ms,
    model: data.model,
    timestamp: data.timestamp ?? Date.now(),
    payload: data.payload,
    status: data.status,
    arrivedAt: Date.now(),
  };
}

export function useSSE(apiUrl: string): UseSSEResult {
  const [status, setStatus] = useState<SSEStatus>('connecting');
  const [eventsPerSec, setEventsPerSec] = useState(0);
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [flashOk, setFlashOk] = useState(false);
  const [pulseBuckets, setPulseBuckets] = useState<number[]>(() => Array(BUCKET_COUNT).fill(0));
  const [requestBuckets, setRequestBuckets] = useState<number[]>(() => Array(BUCKET_COUNT).fill(0));
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const buckets = useRef<number[]>(Array(BUCKET_COUNT).fill(0));
  const reqBuckets = useRef<number[]>(Array(BUCKET_COUNT).fill(0));
  const bucketStartRef = useRef<number>(Math.floor(Date.now() / BUCKET_MS) * BUCKET_MS);
  const eventCounter = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 1000;
    // 끊긴 동안의 이벤트는 서버가 다시 보내지 않는다 — 다시 붙으면 마지막으로 받은 이벤트부터 읽어 피드를 채운다.
    // 받은 시각이 아니라 서버가 보낸 시각이다(멈췄다 깨어나면 소켓에 남은 옛 이벤트가 뒤늦게 온다).
    let lastSentAt = Date.now();
    let lost = false;
    // 마지막으로 무엇이든(핑 포함) 받은 때.
    let heardAt = Date.now();
    const lose = () => {
      if (cancelled) return;
      setStatus('reconnecting');
      lost = true;
      es?.close();
      es = null;
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15_000);
    };
    const checkSilence = createSilenceCheck(`${apiUrl}/health`, () => ({ source: es, heardAt }), lose);
    const refill = async () => {
      try {
        const res = await fetch(`${apiUrl}/api/requests?limit=${REFILL_LIMIT}&from=${lastSentAt - REFILL_LOOKBACK_MS}`);
        if (!res.ok) return;
        const body = (await res.json()) as { data?: unknown[] };
        if (!cancelled) feedStore.fill((body.data ?? []).map(toRequest));
      } catch {
        // 다음 재연결 때 다시 읽는다
      }
    };

    const tick = () => {
      void checkSilence();
      // Roll bucket if needed.
      const now = Date.now();
      const startedAt = bucketStartRef.current;
      const elapsed = now - startedAt;
      const slots = Math.floor(elapsed / BUCKET_MS);
      if (slots > 0) {
        for (let i = 0; i < slots; i++) {
          buckets.current.shift();
          buckets.current.push(0);
          reqBuckets.current.shift();
          reqBuckets.current.push(0);
        }
        bucketStartRef.current = startedAt + slots * BUCKET_MS;
        setPulseBuckets(buckets.current.slice());
        setRequestBuckets(reqBuckets.current.slice());
      }
      setEventsPerSec(eventCounter.current);
      eventCounter.current = 0;
    };

    const interval = setInterval(tick, 1000);

    const connect = () => {
      if (cancelled) return;
      try {
        // Bun does not expose globalThis.EventSource — use the node `eventsource` package.
        es = new NodeEventSource(`${apiUrl}/events`) as unknown as EventSource;
        heardAt = Date.now();
        setStatus('connecting');

        const markOpen = () => {
          if (cancelled) return;
          heardAt = Date.now();
          setStatus('open');
          retryDelay = 1000;
          if (lost) {
            lost = false;
            void refill();
          }
          setFlashOk(true);
          if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
          flashTimerRef.current = setTimeout(() => setFlashOk(false), 400);
        };

        es.addEventListener('open', markOpen);
        // Fallback: some Node EventSource implementations only fire onopen, not addEventListener('open').
        (es as unknown as { onopen?: () => void }).onopen = markOpen;
        // Final fallback: readyState polling (1 = OPEN).
        const readyCheck = setInterval(() => {
          if (cancelled || !es) {
            clearInterval(readyCheck);
            return;
          }
          if ((es as unknown as { readyState?: number }).readyState === 1) {
            markOpen();
            clearInterval(readyCheck);
          }
        }, 250);
        // Stop polling once we know the answer either way.
        setTimeout(() => clearInterval(readyCheck), 5000);

        es.addEventListener('error', lose);

        es.addEventListener('new_request', (ev: MessageEvent) => {
          // Receiving any data implies the connection is open.
          markOpen();
          handleEvent(ev);
        });
        es.addEventListener('session_update', (ev: MessageEvent) => {
          markOpen();
          void ev;
        });
        es.addEventListener('ping', () => {
          // Server emits a ping immediately on connect — use it as an open signal.
          markOpen();
        });
        // Generic 'message' listener as final fallback (some EventSource impls route untyped events here).
        es.addEventListener('message', () => markOpen());
      } catch (err) {
        setStatus('reconnecting');
        retryTimer = setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 15_000);
      }
    };

    const handleEvent = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data);
        const data = parsed.data ?? parsed;
        const r = toRequest(data);
        feedStore.push(r);
        lastSentAt = parsed.timestamp ?? Date.now();
        eventCounter.current += 1;
        setLastEventAt(Date.now());

        // Update pulse bucket (token amounts).
        const idx = BUCKET_COUNT - 1;
        const tokenCount = r.tokens_total ?? 0;
        buckets.current[idx] = (buckets.current[idx] ?? 0) + tokenCount;
        // Update request count bucket.
        reqBuckets.current[idx] = (reqBuckets.current[idx] ?? 0) + 1;
      } catch {
        // ignore
      }
    };

    connect();

    return () => {
      cancelled = true;
      clearInterval(interval);
      if (retryTimer) clearTimeout(retryTimer);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      if (es) es.close();
    };
  }, [apiUrl]);

  return { status, eventsPerSec, lastEventAt, flashOk, pulseBuckets, requestBuckets };
}

