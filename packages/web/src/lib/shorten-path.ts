/** lib/shorten-path.ts — 화면에 보일 파일 경로를 줄인다(순수) */

/**
 * 경로 단축 — 홈(/Users/<이름>/·/home/<이름>/)을 ~/ 로 + 60자 초과 가운데 ….
 * 경로는 서버가 있는 기계의 것이라 보는 브라우저(UA)와 운영체제가 다를 수 있다 — 두 꼴을 모두 줄인다.
 * 사용자 이름이 화면에 남지 않게 하는 것이 목적이다(문서 건강 상세 시안 대조 #5).
 */
export function shortenPath(p: string | null | undefined): string {
  if (!p) return '';
  const m = /^(.*?)\/(?:Users|home)\/[^/]+(\/.*)?$/.exec(p);
  if (m && m[1] === '') return '~' + (m[2] ?? '');
  return p.length > 60 ? p.slice(0, 28) + '…' + p.slice(-30) : p;
}
