/**
 * features/docs-health/frame-height.ts — 값이 오기 전 틀의 높이를 지난번 높이로 잡는다
 *
 * 손볼 문서·연계 흐름은 행 수를 알아야 높이가 정해진다. 창을 새로 열면 지난 값(view-store)도 비어 있어,
 * 값이 올 때 아래 목록이 밀렸다. 값을 그린 높이를 기억해 두고 다음에 읽는 동안 그 높이를 쓴다.
 *
 * 의존성: react, localStorage(못 쓰면 메모리만). 호출 흐름: 절 → useFrameHeight(이름, 값이 왔나) → [ref, 읽는 동안의 높이].
 */
import { useEffect, useRef, type RefObject } from 'react';

const STORAGE_KEY = 'spyglass:docs-health:frame';
/** 기억하는 틀의 수 — 프로젝트·기간 조합이 늘어도 저장소가 커지지 않게. */
const MAX_FRAMES = 40;

let frames: Map<string, number> | null = null;

function load(): Map<string, number> {
  if (frames) return frames;
  frames = new Map();
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (Array.isArray(raw)) {
      for (const e of raw) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number' && e[1] > 0) frames.set(e[0], e[1]);
    }
  } catch {
    // 저장소를 못 읽으면 이번 창에서 잰 높이만 쓴다.
  }
  return frames;
}

export function rememberFrame(name: string, height: number): void {
  const all = load();
  const h = Math.round(height);
  if (h <= 0 || all.get(name) === h) return;
  all.delete(name);
  all.set(name, h);
  for (const old of [...all.keys()].slice(0, Math.max(0, all.size - MAX_FRAMES))) all.delete(old);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...all]));
  } catch {
    // 저장하지 못해도 이번 창에서는 메모리의 높이를 쓴다.
  }
}

/** @returns [틀에 붙일 ref, 읽는 동안 쓸 높이(px) — 값이 왔거나 잰 적이 없으면 undefined] */
export function useFrameHeight<E extends HTMLElement>(name: string, ready: boolean): [ref: RefObject<E>, height: number | undefined] {
  const ref = useRef<E>(null);
  useEffect(() => {
    const el = ref.current;
    if (!ready || !el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => rememberFrame(name, el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [name, ready]);
  return [ref, ready ? undefined : load().get(name)];
}
