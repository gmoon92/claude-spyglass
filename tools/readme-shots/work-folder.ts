/**
 * tools/readme-shots/work-folder.ts — 지어낸 대화가 일한 폴더를 만들고 지운다
 *
 * 그 폴더의 이름은 그림에 보이므로 흔한 이름이다. 남이 쓰는 같은 이름의 폴더일 수 있어, 이 도구의 표시 파일이 있을 때만 지운다.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MARK = '.readme-shots';
const mine = (dir: string): boolean => existsSync(join(dir, MARK));

/** 빈 폴더를 새로 만든다. 표시가 없는 것이 이미 있으면 아무것도 지우지 않고 멈춘다. */
export function freshWork(dir: string): void {
  if (existsSync(dir) && !mine(dir)) throw new Error(`${dir} 가 이미 있고 ${MARK} 표시가 없다. 이 도구가 만든 것이 아닐 수 있어 지우지 않는다. 그 폴더를 옮긴 뒤 다시 부른다`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MARK), '');
}

export function removeWork(dir: string): void {
  if (mine(dir)) rmSync(dir, { recursive: true, force: true });
}
