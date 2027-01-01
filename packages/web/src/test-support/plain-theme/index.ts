/** test-support/plain-theme — 시험에서만 밋밋한 테마를 목록에 더한다. 둘이 필요하면 name 을 바꿔 한 번 더 부른다. */
import { folders } from '../../themes/folders';

export function addPlainTheme(name = 'plain'): void {
  folders.pictures[`./${name}/pictures.js`] = async () => {
    await import('./pictures.js');
    window.SpyTheme![name] = { ...window.SpyTheme!.plain };
  };
  folders.tokens[`./${name}/tokens.css`] = () => import('./tokens.css');
}
