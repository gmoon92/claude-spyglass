/**
 * this-computer/running-talks.ts — 지금 도는 대화와 그 프로세스 번호
 *
 * Claude Code 가 설정 폴더의 sessions/<pid>.json 에 도는 대화를 적는다. 읽기만 하고, 쓰는 칸은 pid·sessionId·procStart·status 넷뿐이다.
 * 공개된 약속이 아니라 판마다 바뀔 수 있다. 모르는 모양이면 0 이 아니라 「알 수 없음」(null)이다.
 * 꺼진 대화의 파일이 남고 번호는 다시 쓰이므로, 믿기 전에 시작한 때를 프로세스와 맞춘다(processes.ts).
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ComputerTalkState } from '@spyglass/types';

export interface RunningTalk {
  pid: number;
  sessionId: string;
  startedAt: number;
  state: ComputerTalkState | null;
}

/** shell 은 대화 창에서 직접 친 명령이 도는 동안이다. */
const STATES: Record<string, ComputerTalkState> = { busy: 'working', shell: 'working', waiting: 'waiting', idle: 'idle' };

/** procStart 는 시간대 없이 UTC 로 적혀 있다(`Fri Jan  1 00:00:00 2027`). */
export const parseStart = (text: string): number => Date.parse(`${text.trim().replace(/\s+/g, ' ')} UTC`);

function toTalk(text: string): RunningTalk | null {
  let raw: { pid?: unknown; sessionId?: unknown; procStart?: unknown; status?: unknown } | null;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!raw || typeof raw.pid !== 'number' || typeof raw.sessionId !== 'string' || typeof raw.procStart !== 'string') return null;
  const startedAt = parseStart(raw.procStart);
  if (Number.isNaN(startedAt)) return null;
  return { pid: raw.pid, sessionId: raw.sessionId, startedAt, state: (typeof raw.status === 'string' && STATES[raw.status]) || null };
}

/**
 * @param homes Claude Code 의 설정 폴더들
 * @returns 적힌 대화 모두(꺼진 것도 있다). 폴더가 하나도 없거나 파일이 있는데 하나도 못 읽으면 null.
 */
export async function readRunningTalks(homes: readonly string[]): Promise<RunningTalk[] | null> {
  const folders = await Promise.all(homes.map(async (home) => {
    const dir = join(home, 'sessions');
    try { return (await readdir(dir)).filter((f) => /^\d+\.json$/.test(f)).map((f) => join(dir, f)); } catch { return null; }
  }));
  if (folders.every((f) => f === null)) return null;
  const files = folders.flatMap((f) => f ?? []);
  // 읽는 사이에 꺼진 대화의 파일은 사라진다.
  const texts = (await Promise.all(files.map((f) => readFile(f, 'utf8').catch(() => null)))).filter((t) => t !== null);
  const talks = texts.map(toTalk).filter((t) => t !== null);
  return talks.length === 0 && texts.length > 0 ? null : talks;
}
