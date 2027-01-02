/**
 * lib/late-code.ts — 나눠 받는 코드를 받는 한 길
 *
 * 브라우저는 한 번 못 받은 코드를 기억해, 같은 주소를 다시 불러도 서버에 묻지 않고 실패한다. 창을 새로 읽어야 풀린다.
 * 그래서 못 받은 것을 여기에 적어 두고, 서버가 돌아오면 창을 새로 읽는다. 못 받은 것이 없으면 읽지 않는다(치던 글이 사라진다).
 * 호출자: 「문서」의 패널(components/panels/later), 설정과 「다듬기」(components/preloadable), 테마의 그림과 색(themes/theme-store).
 */
import { reloadPage } from './reconnect';

const missed = new Map<() => Promise<unknown>, unknown>();

/** load 는 부를 때마다 같은 함수여야 한다. 못 받은 것은 다시 부르지 않는다: Vite 는 못 받은 css 를 두 번째에는 받은 것으로 친다. */
export async function getCode<T>(load: () => Promise<T>): Promise<T> {
  if (missed.has(load)) throw missed.get(load);
  try { return await load(); } catch (error) { missed.set(load, error); throw error; }
}

/** 그리다 난 오류와 가른다. */
export const wasMissed = (error: unknown): boolean => [...missed.values()].includes(error);

/** 멈췄던 서버가 방금 답했을 때 부른다. */
export function rereadIfMissed(): void {
  if (missed.size > 0) reloadPage();
}
