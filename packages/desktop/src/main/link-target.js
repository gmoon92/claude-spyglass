/**
 * link-target.js — 누른 링크나 놓은 파일의 주소가 갈 곳을 정한다(순수).
 *
 * 우리 주소는 같은 창에서, 바깥 http(s) 는 브라우저로 연다. 그 밖(file:·다른 앱 주소)은 어디로도 보내지 않는다 —
 * 창에 놓은 파일이 다른 앱으로 열리지 않게.
 *
 * 호출 흐름: main.js will-navigate·setWindowOpenHandler → linkTarget
 */

/**
 * @param {string} url
 * @param {string | null} serverOrigin
 * @returns {{ kind: 'ours', route: string } | { kind: 'external' } | { kind: 'blocked' }}
 */
export function linkTarget(url, serverOrigin) {
  if (!URL.canParse(url)) return { kind: 'blocked' };
  const { protocol, origin, pathname, search, hash } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') return { kind: 'blocked' };
  if (serverOrigin !== null && origin === new URL(serverOrigin).origin) return { kind: 'ours', route: pathname + search + hash };
  return { kind: 'external' };
}
