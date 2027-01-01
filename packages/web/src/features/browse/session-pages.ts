/**
 * features/browse/session-pages.ts — 세션 목록을 500개씩 더 길게 읽는다
 *
 * 마지막 줄 다음부터가 아니라 처음부터 더 길게 다시 읽는다. 목록은 마지막 활동 순이라 읽는 사이 차례가 바뀌는데,
 * 늘 한 번에 읽은 목록이면 빠지거나 두 번 나오는 줄이 없고, 새 기록이 와서 다시 읽어도 펼친 만큼 그대로다.
 *
 * 펼친 길이는 view-store 에 둔다 — 다른 화면에 다녀와도 남고, 프로젝트를 바꾸면 resetPages 로 처음 길이가 된다.
 *
 * 호출 흐름: use-sessions-seed·project-sessions → useSessionPages(목록 열쇠) → BrowseSidebar 의 more
 */
import { useCallback, useState } from 'react';
import { putView, readView, useKept, viewKey } from '../../stores/view-store';

export const SESSIONS_PAGE = 500;
/** 서버가 한 번에 주는 상한(server routes/_shared.ts LIST_MAX_LIMIT 와 같다). */
export const SESSIONS_MAX = 5000;

/** 아직 받지 않은 세션이 있을 때만 있다. */
export interface MoreSessions {
  /** 받은 수와 모든 수. */
  received: number;
  total: number;
  state: 'idle' | 'loading' | 'failed';
  /** 더 부른다(실패했으면 다시 부른다). 상한까지 받았으면 null. */
  load: (() => void) | null;
}

const pagesKey = (list: string): string => viewKey('sessions-asked', list);

export const askedOf = (list: string): number => (readView(pagesKey(list))?.value as number | undefined) ?? SESSIONS_PAGE;
export const resetPages = (list: string): void => { if (askedOf(list) !== SESSIONS_PAGE) putView(pagesKey(list), SESSIONS_PAGE); };

/** 다시 읽은 목록에서 내용이 그대로인 줄은 앞서 받은 객체를 쓴다 — 바뀐 줄만 다시 그려진다. */
export function keepSameRows<T extends { id: string }>(before: readonly T[], rows: readonly T[]): T[] {
  const old = new Map(before.map((s) => [s.id, s]));
  return rows.map((s) => {
    const was = old.get(s.id);
    return was && JSON.stringify(was) === JSON.stringify(s) ? was : s;
  });
}

export interface SessionPages {
  /** 서버에 청할 줄 수. */
  asked: number;
  /** 다시 부를 때마다 바뀐다 — asked 와 함께 읽는 effect 의 의존성에 넣는다. */
  attempt: number;
  more: (received: number, total: number | null | undefined, failed: boolean) => MoreSessions | null;
}

export function useSessionPages(list: string): SessionPages {
  const [kept, putAsked] = useKept<number>(pagesKey(list));
  const asked = kept ?? SESSIONS_PAGE;
  const [attempt, setAttempt] = useState(0);
  const more = useCallback<SessionPages['more']>((received, total, failed) => {
    if (total == null || total <= received) return null;
    const waiting = asked > received;
    return {
      received,
      total,
      state: !waiting ? 'idle' : failed ? 'failed' : 'loading',
      load: received >= SESSIONS_MAX ? null : () => (waiting ? setAttempt((n) => n + 1) : putAsked(Math.min(asked + SESSIONS_PAGE, SESSIONS_MAX))),
    };
  }, [asked, putAsked]);
  return { asked, attempt, more };
}
