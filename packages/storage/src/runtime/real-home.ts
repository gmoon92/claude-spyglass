/**
 * 이 사용자의 진짜 홈 폴더 — 환경변수 HOME 을 바꿔도 따라가지 않는다.
 *
 * Bun 의 os.homedir()·os.userInfo().homedir 은 프로세스가 시작할 때의 HOME 을 그대로 돌려준다(1.4.4 실측). 그 값으로는
 * HOME 을 임시 폴더로 바꿔 띄운 샌드박스를 진짜 홈으로 잘못 본다. 셸의 ~사용자 는 계정 정보에서 온다.
 *
 * 외부 노출: realUserHome
 * 호출자: ./live-data-guard — 운영 서버(main 체크아웃·컴파일한 앱)에서는 부르지 않는다. 처음 한 번 수십 ms 걸린다.
 */
import { homedir } from 'node:os';

let cached: string | null | undefined;

/** 알 수 없으면 null(계정 정보가 없는 컨테이너 등). */
export function realUserHome(): string | null {
  cached ??= lookUp();
  return cached;
}

function lookUp(): string | null {
  if (process.platform === 'win32') return homedir();
  try {
    const { stdout } = Bun.spawnSync(['/bin/sh', '-c', 'name=$(id -un) && eval "echo ~$name"'], { stderr: 'ignore' });
    const home = stdout.toString().trim();
    return home.startsWith('/') ? home : null;
  } catch {
    return null;
  }
}
