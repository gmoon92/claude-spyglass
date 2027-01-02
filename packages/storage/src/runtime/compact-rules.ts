/**
 * runtime/compact-rules.ts — 자동 압축에 걸리는 Claude Code 설정을 읽는다. 읽기만 하고 고치지 않는다.
 *
 * 자동 압축의 것만 꺼낸다. 설정 파일에는 열쇠도 들어 있어 나머지는 담지도 적지도 않는다.
 * 터미널에서 직접 준 환경 변수와 시작할 때의 --autocompact 는 남는 곳이 없어 모른다.
 * 맥이 허락을 묻는 폴더에서 연 대화는 그 폴더의 설정을 보지 않는다. 목록과 알림이 스스로 읽어, 아무것도 누르지 않았는데 창이 뜬다.
 * 호출자: queries/usage/context-basis.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { COMPACT_ENV, LEAST_WINDOW, modelKey, type CompactFile, type CompactRules } from '../domain/context-basis';
import { fileState } from './file-state';
import { projectRoot } from './project-root';

/** 목록은 대화 수백 개를 한 번에 묻는다. */
const KEEP_MS = 5_000;
const MANAGED: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/Library/Application Support/ClaudeCode', linux: '/etc/claude-code', win32: 'C:\\Program Files\\ClaudeCode',
};

type Read = CompactFile | 'none' | 'unread';

const kept = new Map<string, { at: number; value: unknown }>();

function keep<T>(key: string, run: () => T): T {
  const now = Date.now();
  const hit = kept.get(key);
  if (hit && now - hit.at < KEEP_MS) return hit.value as T;
  const value = run();
  kept.set(key, { at: now, value });
  return value;
}

const mayOpen = (path: string): boolean => fileState(path) === 'here';
const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '');
const fieldsOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const windowIn = (v: unknown): number | null => (typeof v === 'number' && v >= LEAST_WINDOW ? v : null);

function readRules(path: string): Read {
  let all: Record<string, unknown>;
  try {
    all = fieldsOf(JSON.parse(readFileSync(path, 'utf8')));
  } catch (e) {
    return isMissing(e) ? 'none' : 'unread';
  }
  const env = fieldsOf(all.env);
  const models = Object.entries(fieldsOf(all.modelSettings)).flatMap(([name, own]): Array<[string, number | 'auto']> => {
    const { autoCompactWindow: w } = fieldsOf(own);
    const window = w === 'auto' ? w : windowIn(w);
    return window === null ? [] : [[modelKey(name), window]];
  });
  return {
    enabled: typeof all.autoCompactEnabled === 'boolean' ? all.autoCompactEnabled : null,
    window: windowIn(all.autoCompactWindow),
    models: new Map(models),
    env: new Map(COMPACT_ENV.filter((name) => ['string', 'number', 'boolean'].includes(typeof env[name])).map((name) => [name, String(env[name])])),
  };
}

/** 회사가 나눠 둔 파일은 이름이 뒤인 것이 이긴다. */
function managedPaths(folder: string): string[] {
  let parts: string[] = [];
  try {
    parts = readdirSync(join(folder, 'managed-settings.d')).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().reverse();
  } catch {
    // 나눠 두지 않았다
  }
  return [...parts.map((n) => join(folder, 'managed-settings.d', n)), join(folder, 'managed-settings.json')];
}

/**
 * @param openedIn 대화를 연 폴더. 모르면 null 이고 프로젝트의 설정은 보지 않는다.
 * @param home 그 대화의 Claude Code 설정 폴더. 모르면 null 이고 이 컴퓨터의 것을 본다.
 */
export function compactRules(openedIn: string | null, home: string | null): CompactRules {
  const user = home ?? (process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'));
  return keep(`${openedIn}\n${user}`, () => {
    const cwd = openedIn !== null && mayOpen(openedIn) ? openedIn : null;
    const managed = MANAGED[process.platform];
    const root = cwd === null ? null : projectRoot(cwd, homedir(), mayOpen);
    const paths = [
      ...(managed ? managedPaths(managed) : []),
      // 혼자 쓰는 설정은 본래 저장소의 것이 이기고, 함께 쓰는 설정은 연 폴더의 것이다.
      ...[
        ...[root, cwd].flatMap((dir) => (dir === null ? [] : [join(dir, '.claude', 'settings.local.json')])),
        ...(cwd === null ? [] : [join(cwd, '.claude', 'settings.json')]),
      ].filter(mayOpen),
      join(user, 'settings.json'),
    ];
    const read = [...new Set(paths)].map((path) => keep(path, () => readRules(path)));
    return { files: read.filter((r) => typeof r !== 'string'), unread: read.includes('unread') };
  });
}
