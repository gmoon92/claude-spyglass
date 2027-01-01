/**
 * features/talk-history/paths.ts — 대화 「자세히」의 주소
 *
 * /sessions/:id/all[/:turnId] 내가 한 부탁 · /raw 원본 · /full 대화 길이.
 * 부탁의 차례 번호는 새 부탁이 오면 밀리므로 쓰지 않는다. turnId 자리에는 턴이나 부탁의 id 가 온다.
 */
import { sessionPath } from '../../app/browse-route';

export type HistoryTab = 'all' | 'raw' | 'full';
export interface HistoryPlace { sessionId: string; tab: HistoryTab; turn: string | null }

/** 그 부탁을 펼친 자리. turnId 가 없으면 모두 접힌 채다. */
export const historyPath = (sessionId: string, turnId: string | null = null): string =>
  `${sessionPath(sessionId)}/all${turnId === null ? '' : `/${encodeURIComponent(turnId)}`}`;
export const rawPath = (sessionId: string): string => `${sessionPath(sessionId)}/raw`;
export const lengthPath = (sessionId: string): string => `${sessionPath(sessionId)}/full`;

const PLACE = /^\/sessions\/([^/]+)\/(?:(raw|full)|all(?:\/([^/]+))?)\/?$/;

/** 이 화면의 주소가 아니거나 깨졌으면 null. */
export function historyPlace(pathname: string): HistoryPlace | null {
  const m = PLACE.exec(pathname);
  if (!m) return null;
  try {
    return { sessionId: decodeURIComponent(m[1]), tab: (m[2] as 'raw' | 'full' | undefined) ?? 'all', turn: m[3] === undefined ? null : decodeURIComponent(m[3]) };
  } catch {
    return null;
  }
}
