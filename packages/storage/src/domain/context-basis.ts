/**
 * domain/context-basis.ts — 컨텍스트가 찬 몫을 무엇으로 나눌지(순수). Claude Code 의 상태줄과 같은 수를 내려는 것이다.
 *
 * 근거: code.claude.com/docs 의 model-config(자동 압축의 기준)와 statusline(used_percentage).
 * 모델의 한도는 model-limits.ts 가 정하고, 설정은 runtime/compact-rules.ts 가 읽는다.
 * 호출자: queries/usage/context-basis.ts
 */
import type { ContextBasis } from '@spyglass/types';

/** 설정 파일 하나에 적힌 것. 적히지 않은 것은 null. */
export interface CompactFile {
  enabled: boolean | null;
  window: number | null;
  /** 모델마다의 기준. auto 는 기본 기준으로 두라는 뜻이다. */
  models: ReadonlyMap<string, number | 'auto'>;
  env: ReadonlyMap<string, string>;
}

/** 이 대화에 걸리는 설정. files 는 이기는 것부터다. */
export interface CompactRules {
  files: readonly CompactFile[];
  /** 읽지 못한 파일이 있다. 정한 것이 없는지 알 수 없다. */
  unread: boolean;
}

export const COMPACT_ENV = [
  'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', 'CLAUDE_CODE_DISABLE_1M_CONTEXT',
] as const;

/** 상태줄이 자동 압축 기준으로 나누기 시작한 버전. */
const SINCE = [2, 1, 336] as const;
const DEFAULT_WINDOW = 400_000;
const SMALL_WINDOW = 200_000;
/** 이보다 작은 기준은 Claude Code 도 쓰지 않는다. */
export const LEAST_WINDOW = 100_000;
/** 기본 기준이 40만인 모델과 그 첫 버전. 여기 없는 모델은 모델의 한도에서 압축한다. */
const EARLY_MODELS: Record<string, readonly [number, number]> = { fable: [0, 0], sonnet: [5, 0], haiku: [5, 5], opus: [4, 7] };

interface ModelName { family: string; major: number; minor: number }

/** 날짜, [1m], 제공자의 앞말이 붙어도 같은 모델이다. */
function modelName(id: string): ModelName | null {
  const m = /claude-(opus|sonnet|haiku|fable)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/i.exec(id);
  return m && { family: m[1]!.toLowerCase(), major: Number(m[2]), minor: Number(m[3] ?? 0) };
}

/** 설정과 호출에 적힌 이름이 같은 모델인지 견주는 꼴. */
export const modelKey = (id: string): string => {
  const n = modelName(id);
  return n ? `${n.family}-${n.major}-${n.minor}` : id.replace(/\[1m\]/i, '').toLowerCase();
};

const isBefore = ([a, b]: readonly [number, number], n: ModelName): boolean => n.major < a || (n.major === a && n.minor < b);

/** 모르는 모양이면 null. 사용량 수집의 이름표(claude-cli/2.1.358 …)와 대화 기록의 버전(2.1.358)을 모두 읽는다. */
export function claudeVersion(text: string | null): string | null {
  return /^(?:claude-cli\/)?(\d+\.\d+\.\d+)/.exec(text ?? '')?.[1] ?? null;
}

function dividesByCompact(version: string): boolean {
  const own = version.split('.').map(Number);
  const i = SINCE.findIndex((n, k) => n !== own[k]);
  return i < 0 || own[i]! > SINCE[i]!;
}

/** 200000, 200_000, 2e5, 200k, 1M. 못 읽으면 null. */
function windowOf(text: string | undefined): number | null {
  const m = /^\s*(\d[\d_]*(?:\.\d+)?(?:e\d+)?)([km])?\s*$/i.exec(text ?? '');
  const n = m ? Number(m[1]!.replaceAll('_', '')) * ({ k: 1_000, m: 1_000_000 }[m[2]?.toLowerCase() ?? ''] ?? 1) : 0;
  return Number.isFinite(n) && n > 0 ? Math.max(LEAST_WINDOW, n) : null;
}

/**
 * @param limit.own 이 모델의 한도. 관측으로 올리지 않은 값이다 — 다른 대화가 컸다고 이 대화의 기준이 바뀌면 안 된다.
 * @param limit.full 모델의 한도로 나눌 때의 값(getModelMaxTokens).
 */
export function basisOf(call: { model: string; version: string | null }, limit: { own: number; full: number }, rules: CompactRules): ContextBasis {
  const env = (name: (typeof COMPACT_ENV)[number]): string | undefined => rules.files.find((f) => f.env.has(name))?.env.get(name);
  const on = (name: (typeof COMPACT_ENV)[number]): boolean => /^(1|true|yes|on)$/i.test(env(name)?.trim() ?? '');

  const small = on('CLAUDE_CODE_DISABLE_1M_CONTEXT');
  const model: ContextBasis = { max: small ? Math.min(limit.full, SMALL_WINDOW) : limit.full, why: 'model' };
  if (call.version !== null && !dividesByCompact(call.version)) return model;
  // 설정과 환경 변수 가운데 하나라도 끄면 꺼진 것이다.
  if (rules.files.find((f) => f.enabled !== null)?.enabled === false || on('DISABLE_AUTO_COMPACT') || on('DISABLE_COMPACT')) return model;

  const key = modelKey(call.model);
  const inFiles = rules.files.map((f) => f.models.get(key) ?? f.window).find((w) => w !== null);
  const set = windowOf(env('CLAUDE_CODE_AUTO_COMPACT_WINDOW')) ?? inFiles;
  if (typeof set === 'number') return { max: Math.min(set, small ? SMALL_WINDOW : Infinity, limit.own), why: 'set' };

  if (call.version === null || rules.unread || call.model === '') return { max: limit.full, why: 'unknown' };
  const name = modelName(call.model);
  const early = name && EARLY_MODELS[name.family];
  if (!early || isBefore(early, name)) return model;
  if (small) return { max: SMALL_WINDOW, why: 'default' };
  return { max: (env('CLAUDE_AUTOCOMPACT_PCT_OVERRIDE') ?? '') === '' ? DEFAULT_WINDOW : limit.own, why: 'default' };
}
