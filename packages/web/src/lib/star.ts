/** lib/star.ts — GitHub 저장소를 열고, 별 카드를 보인 횟수를 서버에 남긴다(server routes/notice-star.ts). 별 카드와 설정이 쓴다. */
import { REPO_URL } from '@spyglass/types/release-notes';

type Did = 'open' | 'show' | 'later' | 'star';

/** 답이 없으면 빈 값이다. 그러면 카드를 띄우지 않는다. */
export async function tellStar(did: Did): Promise<{ due?: boolean; turn?: number | null }> {
  try {
    const res = await fetch('/api/notice/star', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ did }) });
    const json = res.ok ? (await res.json()) as { data?: { due?: boolean; turn?: number | null } } : null;
    return json?.data ?? {};
  } catch {
    return {};
  }
}

/** 저장소 페이지를 브라우저로 연다. 별은 사용자가 그 페이지에서 누른다. */
export function openRepo(): void {
  window.open(REPO_URL, '_blank', 'noopener');
  void tellStar('star');
}
