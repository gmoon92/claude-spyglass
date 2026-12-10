/**
 * runtime/dir-size.ts — 디렉토리 안 모든 파일 크기 합(재귀).
 *
 * 책임: 그래프 캐시·압축 보관·로그 폴더 크기를 잰다. 없는 폴더는 0, 권한·경합으로 못 읽은 파일은 건너뛴다.
 * 의존성: node:fs/promises.
 * 호출 흐름: routes/settings.ts(/api/settings/diag 그래프 캐시) · runtime/storage-usage.ts(/api/settings/storage).
 *   예전에는 settings.ts 안에만 있었다 — 저장 공간 표시(4.17 F30)가 같은 계산을 쓰려고 꺼냈다.
 */
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** 디렉토리 안의 모든 파일 사이즈 합산 — 재귀. 큰 디렉토리는 늦을 수 있다. */
export async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    const p = join(dir, name);
    try {
      const st = await stat(p);
      if (st.isDirectory()) total += await dirSizeBytes(p);
      else if (st.isFile()) total += st.size;
    } catch {
      // skip 권한/race 에러.
    }
  }
  return total;
}
