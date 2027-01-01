/**
 * app/open-app.ts — 맥 앱을 연다. 떠 있으면 앞으로 온다.
 * 호출자: cli/open.ts(spyglass open)
 */
/** packages/desktop/electron-builder.yml 의 appId 와 같다. */
const APP_ID = 'com.spyglass.desktop';
/** 이 이름의 앱이 없을 때 open 이 적는 말. 맥의 언어와 상관없이 같다. */
const MISSING = 'LSCopyApplicationURLsForBundleIdentifier';

export type AppOpened = 'opened' | 'missing' | 'failed';

export async function openApp(): Promise<AppOpened> {
  try {
    const opening = Bun.spawn(['open', '-b', APP_ID], { env: process.env, stdout: 'ignore', stderr: 'pipe', timeout: 10_000 });
    const error = await new Response(opening.stderr).text();
    if (await opening.exited === 0) return 'opened';
    return error.includes(MISSING) ? 'missing' : 'failed';
  } catch {
    return 'failed';
  }
}
