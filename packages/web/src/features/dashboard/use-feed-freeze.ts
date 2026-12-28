/**
 * features/dashboard/use-feed-freeze.ts — 최근 요청 표를 마우스가 올라가 있는 동안 멈춰 두는 훅 (A10)
 *
 * 책임:
 *   - 표 위에 포인터가 있는 동안 보이는 행의 순서·개수를 고정한다. 새 요청이 위에 끼어들어
 *     누르려던 행이 밀리고 다른 행이 펼쳐지는 문제를 막는다.
 *   - 멈춘 동안 이미 보이는 행의 내용(진행 중 → 완료 같은 갱신)은 최신 값으로 바꿔 그린다.
 *     최신 목록에서 사라진 행은 마지막으로 본 값으로 자리를 지킨다(위쪽 행이 빠져 아래가 당겨지지 않게).
 *   - 멈춘 동안 새로 들어온 행 수(newCount)를 돌려주고, jumpToLatest 로 그 자리에서 최신 목록을 다시 고정한다.
 *   - 빈 표에서 멈추면(첫 로드 전 등) 지킬 행이 없으므로 들어오는 행을 그대로 보이고 그 행으로 다시 고정한다.
 *
 * 의존성: React 훅만. 행은 id 로 식별한다(id 가 없는 행은 멈춘 동안 표시하지 않고 풀리면 다시 보인다).
 *
 * 호출 흐름: BrowseLayout 최근 요청 표 — filteredFeedRows → useFeedFreeze(rows, resetKey)
 *   → 반환 rows 로 <RequestRow> 렌더, bind 를 .feed-body 에 연결, newCount>0 이면 scroll-lock 배너 표시.
 *   resetKey(필터·검색) 가 바뀌면 멈춘 상태라도 바뀐 목록으로 다시 고정한다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWhenHidden } from '../../lib/screen-visible';

interface Identified {
  id?: unknown;
}

function idOf(r: Identified): string | null {
  return r.id == null ? null : String(r.id);
}

/**
 * 고정된 id 순서에 최신 행을 입힌다.
 * @returns rows — 고정 순서대로의 행(최신 값 우선, 없으면 lastKnown), newCount — 고정 이후 새로 들어온 행 수.
 */
export function projectFrozenRows<T extends Identified>(
  frozenIds: readonly string[],
  latest: readonly T[],
  lastKnown: ReadonlyMap<string, T>,
): { rows: T[]; newCount: number } {
  const latestById = new Map<string, T>();
  for (const r of latest) {
    const id = idOf(r);
    if (id != null) latestById.set(id, r);
  }
  const frozen = new Set(frozenIds);
  const rows: T[] = [];
  for (const id of frozenIds) {
    const r = latestById.get(id) ?? lastKnown.get(id);
    if (r) rows.push(r);
  }
  let newCount = 0;
  for (const id of latestById.keys()) if (!frozen.has(id)) newCount += 1;
  return { rows, newCount };
}

export interface FeedFreeze<T> {
  rows: T[];
  newCount: number;
  paused: boolean;
  bind: { onMouseEnter: () => void; onMouseLeave: () => void };
  jumpToLatest: () => void;
}

export function useFeedFreeze<T extends Identified>(rows: T[], resetKey: string): FeedFreeze<T> {
  const [frozenIds, setFrozenIds] = useState<string[] | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const lastKnownRef = useRef(new Map<string, T>());

  const snapshot = useCallback(
    () => rowsRef.current.map(idOf).filter((id): id is string => id != null),
    [],
  );

  // 빈 표에서 멈춘 경우(첫 로드 전·필터 결과 0건에 포인터가 올라가 있음)는 지킬 행이 없다.
  //   빈 목록을 그대로 고정하면 첫 로드 행 전부가 '새 요청' 으로 보류돼 표는 비고 배너만 뜬다.
  //   → 고정된 행이 없으면 최신 목록을 그대로 보이고, 행이 들어오면 그 행으로 다시 고정한다.
  const projected = useMemo(() => {
    if (!frozenIds || frozenIds.length === 0) return { rows, newCount: 0 };
    return projectFrozenRows(frozenIds, rows, lastKnownRef.current);
  }, [frozenIds, rows]);

  useEffect(() => {
    if (frozenIds && frozenIds.length === 0) {
      const ids = snapshot();
      // id 있는 행이 하나도 없으면 그대로 둔다(같은 빈 배열을 다시 넣어 렌더가 반복되지 않게).
      if (ids.length > 0) setFrozenIds(ids);
    }
  }, [frozenIds, rows, snapshot]);

  useEffect(() => {
    if (!frozenIds) {
      lastKnownRef.current = new Map();
      return;
    }
    for (const r of projected.rows) {
      const id = idOf(r);
      if (id != null) lastKnownRef.current.set(id, r);
    }
  }, [frozenIds, projected.rows]);

  const resetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (resetKeyRef.current === resetKey) return;
    resetKeyRef.current = resetKey;
    setFrozenIds((cur) => (cur ? snapshot() : cur));
  }, [resetKey, snapshot]);

  const onMouseEnter = useCallback(() => setFrozenIds(snapshot()), [snapshot]);
  const onMouseLeave = useCallback(() => setFrozenIds(null), []);
  useWhenHidden(onMouseLeave); // 포인터를 올린 채 화면을 옮기면 mouseleave 가 오지 않는다
  const jumpToLatest = useCallback(() => setFrozenIds((cur) => (cur ? snapshot() : cur)), [snapshot]);

  return {
    rows: projected.rows,
    newCount: projected.newCount,
    paused: frozenIds != null,
    bind: { onMouseEnter, onMouseLeave },
    jumpToLatest,
  };
}
