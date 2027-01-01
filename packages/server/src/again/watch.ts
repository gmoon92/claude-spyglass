/**
 * again/watch.ts — 복사한 것이 문서에 들어갔는지 때맞춰 본다.
 *
 * 복사한 뒤 30분은 30초마다, 그 밖에는 10분마다. 기다리는 것이 없으면 표만 한 번 보고 파일은 읽지 않는다.
 * 창이 앞으로 왔을 때는 화면이 POST /api/again/look 으로 부른다.
 * 호출 흐름: lifecycle startServer → startAgainWatch / stopServer → 돌려받은 함수
 */
import type { Database } from 'bun:sqlite';
import { waitingMarks } from '@spyglass/storage';
import { broadcastUpdate } from '../sse';
import { look } from './door';

const SOON_MS = 30_000;
const SOON_FOR_MS = 30 * 60_000;
const LATER_MS = 10 * 60_000;

/** 보고, 바뀌었으면 화면에 알린다. */
export async function lookAndTell(db: Database): Promise<boolean> {
  const changed = await look(db);
  if (changed) broadcastUpdate({ type: 'again_update' });
  return changed;
}

let wake: (() => void) | null = null;
/** 방금 복사했다 — 다음에 볼 때를 당긴다. */
export const lookSoon = (): void => wake?.();

export function startAgainWatch(db: Database): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const plan = (ms: number): void => {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(step, ms);
    timer.unref?.();
  };
  const step = async (): Promise<void> => {
    try {
      await lookAndTell(db);
      plan(waitingMarks(db).some(({ mark }) => Date.now() - mark.copiedAt < SOON_FOR_MS) ? SOON_MS : LATER_MS);
    } catch (err) {
      if (stopped) return;
      console.warn('[Server] looking for copied lines failed:', err);
      plan(LATER_MS);
    }
  };
  wake = () => plan(SOON_MS);
  plan(SOON_MS);
  return () => {
    stopped = true;
    wake = null;
    clearTimeout(timer);
  };
}
