/**
 * runtime/last-answers.ts — 집계 조회의 마지막 답을 파일에 남긴다 (5.3.2)
 *
 * 왜 있나: 서버를 다시 켜거나 창을 새로 열면 화면에 보일 값이 없어, 디스크가 식어 있으면 몇 초를 기다렸다. 지난 답을 바로 주고 뒤에서 다시 센다.
 * 자리: DB 옆 state/last-answers.json. 답에는 프롬프트 글이 들 수 있다(토큰 많이 쓴 요청 등) — 나만 읽게 만들고, 기록을 정리하면 함께 지운다(clear).
 * 암호화를 켰으면(SPYGLASS_ENCRYPTION) 쓰지 않고 있던 파일도 지운다 — DB 안에서는 암호문인 글이 평문으로 남지 않게.
 * 버전이 다르면 읽지 않는다 — 응답 모양이 바뀌었을 수 있다.
 *
 * 호출 흐름: runtime/answer-cache.ts → load(켤 때) · save(값이 바뀌면 1분에 한 번) · saveNow(멈출 때) · clear
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { shouldEncrypt } from '@spyglass/storage';
import type { Asked } from './read-runner';

export interface LastAnswer { asked: Asked; body: ArrayBuffer }

interface Saved { version: string; answers: Array<{ asked: Asked; body: string }> }

export function createAnswerFile(dbPath: string, version: string) {
  const path = join(dirname(dbPath), 'state', 'last-answers.json');
  const temp = `${path}.tmp`;
  let cleared = 0;

  const encode = (answers: LastAnswer[]): string => {
    const text = new TextDecoder();
    const saved: Saved = { version, answers: answers.map((a) => ({ asked: a.asked, body: text.decode(a.body) })) };
    return JSON.stringify(saved);
  };
  const warn = (err: unknown): void => console.warn('[Server] last answers not saved:', err instanceof Error ? err.message : err);

  return {
    load(): LastAnswer[] {
      if (shouldEncrypt()) {
        this.clear();
        return [];
      }
      try {
        const saved = JSON.parse(readFileSync(path, 'utf8')) as Saved;
        if (saved.version !== version) return [];
        return saved.answers.map((a) => ({ asked: a.asked, body: new TextEncoder().encode(a.body).buffer as ArrayBuffer }));
      } catch {
        return []; // 처음이거나 깨진 파일 — 새로 계산하면 된다
      }
    },
    /** 훅·프록시를 멈추지 않게 비동기로 쓴다. */
    async save(answers: LastAnswer[]): Promise<void> {
      if (shouldEncrypt()) return;
      const mine = cleared;
      try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(temp, encode(answers), { mode: 0o600 });
        // 쓰는 사이 지우라고 했으면 되살리지 않는다.
        if (mine === cleared) await rename(temp, path);
        if (mine !== cleared) this.clear();
      } catch (err) {
        warn(err);
      }
    },
    saveNow(answers: LastAnswer[]): void {
      if (shouldEncrypt()) return;
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(temp, encode(answers), { mode: 0o600 });
        renameSync(temp, path);
      } catch (err) {
        warn(err);
      }
    },
    clear(): void {
      cleared++;
      rmSync(path, { force: true });
      rmSync(temp, { force: true });
    },
  };
}
