import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 문구 파일 내용으로 만든 짧은 값. 문구를 읽는 주소에 붙어, 브라우저가 옛 빌드의 문구를 꺼내 쓰지 않게 한다.
 * 판 번호를 쓰지 않는 까닭: 같은 판을 다시 빌드해도 문구가 바뀌었으면 값이 달라야 한다.
 */
export function localeVersion(localesDir: string): string {
  const hash = createHash('sha256');
  const files = readdirSync(localesDir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .sort();
  for (const name of files) {
    hash.update(name).update('\0').update(readFileSync(join(localesDir, name))).update('\0');
  }
  return hash.digest('hex').slice(0, 10);
}
