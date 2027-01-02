/**
 * app/hit-path.ts — 그림에서 누른 것을 주소로 바꾼다. 세 장면과 모든 테마가 이 하나를 쓴다.
 *
 * 호출 흐름: <Picture onOpen> → hitPath(누른 것, 어느 그림) → navigate.
 */
import type { FrameRange } from '../components/frame/frame-store';
import type { PictureItem } from '../components/picture/items';
import { historyPath } from '../features/talk-history/paths';
import { sessionPath } from './browse-route';
import { dayPath, hourPath } from './today-route';

/** 누른 것이 있는 그림. */
export type HitFrom = { picture: 'day'; range: FrameRange } | { picture: 'talk'; talkId: string };

/** 요청을 알면 그 요청이 펼쳐진 대화, 모르면 대화의 첫 화면. */
export const talkPath = (talkId: string, turnId: string | null | undefined): string => (turnId ? historyPath(talkId, turnId) : sessionPath(talkId));

/** 요청을 아는 표시는 늘 그 요청으로 간다. 그 밖에는 한 주와 30일에서 무엇을 눌러도 그날이다. */
export function hitPath(hit: Pick<PictureItem, 'kind' | 'id' | 'at' | 'talkId' | 'turnId'>, from: HitFrom): string {
  if (from.picture === 'talk') return historyPath(from.talkId, hit.kind === 'turn' ? String(hit.id) : null);
  if ((hit.kind === 'mark' || hit.kind === 'sky') && hit.talkId) return talkPath(hit.talkId, hit.turnId);
  if (hit.kind === 'talk' && hit.turnId) return talkPath(String(hit.id), hit.turnId);
  if (hit.kind === 'clear') return `/docs?again=${encodeURIComponent(hit.id)}`;
  if (from.range !== 'day') return dayPath(hit.at);
  return hourPath(hit.at, hit.kind === 'talk' ? String(hit.id) : undefined);
}
