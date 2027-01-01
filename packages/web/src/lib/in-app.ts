/**
 * lib/in-app.ts — 데스크톱 앱 안인가. 브라우저로 열면 false 다.
 *
 * 앱에만 있는 것을 말하는 글을 가를 때 쓴다. 앱의 일을 시키는 곳은 저마다 제 다리(electronAPI.…)가 있는지를 본다.
 */
export const isInApp = (): boolean => 'electronAPI' in window;
