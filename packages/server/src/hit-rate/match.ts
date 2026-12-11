/**
 * hit-rate/match.ts — 프롬프트 ↔ 문서 설명 겹침 점수 (HR3a 5.1, 기획 K3)
 *
 * 이 Mac 안에서 낱말·글자 조각 겹침만 본다. 임베딩·외부 전송 없음. 이 파일은 순수하다(DB·파일 없음).
 *
 * 조각 나누기(tokenize):
 *  - 한국어: 한글이 이어진 구간을 두 글자 조각으로 나눈다("커밋해줘" → 커밋·밋해·해줘). 한 글자 구간은 버린다.
 *    조사·어미가 붙어도 어간 조각이 남아 형태소 분석기 없이 맞는다.
 *  - 영어·숫자: 낱말 단위(소문자). `orca-workflow`·`git:commit` 처럼 이어 쓴 이름은 통째와 부분 둘 다 조각으로 넣는다.
 *  - 흔한 말(STOP_WORDS — 해줘·하다·the 등)과 숫자만인 낱말은 버린다.
 *
 * 점수(scorePrompt): 겹친 조각마다 문서 쪽 희소도 idf = ln(1 + N/df) 를 더한 raw 를 raw/(raw+K) 로 0~1 에 눌러 담는다.
 *   여러 문서 설명에 다 나오는 말("사용"·"요청"·"상황")은 idf 가 낮아 점수를 거의 못 만든다.
 *   이름이 프롬프트에 그대로 나오면(name_hit) 가장 강한 신호로 따로 표시한다(기획 1절 3번 조건 1).
 *   설명이 빈 문서는 색인에 넣지 않는다(조건 2 — 점수를 내지 않음).
 *
 * 겹친 말(overlapSpans): 겹친 조각이 덮은 프롬프트 글자를 이어 붙인 **원문 그대로의 부분 문자열**. 화면이 발췌 안에서
 *   그대로 찾아 강조한다(두 글자 조각을 그대로 주면 "밋해" 같은 조각이 강조된다 — 계약 합의 3번).
 *
 * @module server/hit-rate/match
 */

/**
 * 문서 쪽 희소도의 기준 문서 수 하한. 문서가 몇 개뿐인 카탈로그는 ln(1 + N/df) 가 작아(문서 1개면 0.69) 문턱을 넘기 어렵다.
 * 문서가 적어도 이만큼 있는 것처럼 잰다 — 운영 사본(스킬·에이전트 140개)에는 영향이 없다.
 */
export const IDF_MIN_DOCS = 50;

/** 0~1 로 누르는 상수 — raw 가 K 이면 0.5. 희소한 조각 2~3개(idf 2~3)가 겹치면 0.5 근처가 된다. */
export const SCORE_K = 6;

/** 버리는 흔한 말. 한국어는 두 글자 조각 단위로 적는다(어미·조사·지시어·높임). */
const STOP_WORDS: ReadonlySet<string> = new Set([
  // 한국어 두 글자 조각
  '해줘', '해주', '주세', '세요', '하고', '하는', '하다', '한다', '합니', '니다', '습니', '입니', '됩니', '되는', '된다',
  '하면', '해서', '했어', '했는', '했다', '하지', '해야', '해보', '봐줘', '보자', '있는', '있어', '있다', '없는', '없어',
  '이거', '그거', '저거', '이걸', '그걸', '이것', '그것', '여기', '거기', '그리', '그럼', '그래', '근데', '그냥', '이제',
  '지금', '으로', '에서', '에게', '까지', '부터', '처럼', '같은', '같이', '이런', '그런', '저런', '어떻', '떻게', '어떤',
  '뭐야', '무엇', '않아', '않고', '않는', '좋아', '이다', '이야', '거야', '는데', '은데', '인데', '라고', '다고', '하게',
  '하여', '해요', '줘요', '주고', '주면', '알려', '려줘', '다시', '좀더', '정도', '모두', '전부', '때문', '대해', '관련',
  // 영어
  'the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'as', 'is', 'are',
  'was', 'were', 'be', 'been', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'you', 'we', 'me', 'my', 'your',
  'please', 'can', 'could', 'would', 'should', 'will', 'do', 'does', 'did', 'not', 'no', 'yes', 'if', 'then', 'so',
  'use', 'used', 'using', 'when', 'what', 'how', 'why', 'which', 'who', 'all', 'any', 'some', 'into', 'about', 'via',
]);

export interface Token {
  /** 정규화한 조각(소문자). */
  t: string;
  /** 원문 안 위치 [start, end). 위치를 믿을 수 없으면(소문자로 바꾸며 길이가 변함) -1. */
  start: number;
  end: number;
}

const HANGUL_RUN = /[가-힣]+/g;
const LATIN_WORD = /[a-z0-9]+(?:[-_:.][a-z0-9]+)*/g;
const PART_SPLIT = /[-_:.]/;

function keep(t: string): boolean {
  return t.length >= 2 && !STOP_WORDS.has(t) && !/^\d+$/.test(t);
}

/** 원문 → 조각 목록(위치 포함). */
export function tokenize(text: string): Token[] {
  const lower = text.toLowerCase();
  // 몇몇 문자(İ 등)는 소문자가 되며 길이가 바뀐다 — 그때는 위치를 버리고 조각만 쓴다.
  const aligned = lower.length === text.length;
  const out: Token[] = [];
  const push = (t: string, start: number, end: number): void => {
    if (keep(t)) out.push({ t, start: aligned ? start : -1, end: aligned ? end : -1 });
  };
  for (const m of lower.matchAll(HANGUL_RUN)) {
    const run = m[0];
    const base = m.index!;
    for (let i = 0; i + 2 <= run.length; i += 1) push(run.slice(i, i + 2), base + i, base + i + 2);
  }
  for (const m of lower.matchAll(LATIN_WORD)) {
    const word = m[0];
    const base = m.index!;
    push(word, base, base + word.length);
    if (PART_SPLIT.test(word)) {
      let offset = 0;
      for (const part of word.split(PART_SPLIT)) {
        push(part, base + offset, base + offset + part.length);
        offset += part.length + 1;
      }
    }
  }
  return out;
}

export interface MatchDocInput {
  /** 호출처가 정하는 문서 키(예: `skill\0commit`). */
  key: string;
  name: string;
  description: string | null;
}

export interface MatchIndex {
  /** 색인에 든 문서 수(설명이 있는 문서). */
  size: number;
  /** 조각 무게 — 문서 쪽 희소도 × 프롬프트 쪽 희소도(buildMatchIndex). */
  idf: ReadonlyMap<string, number>;
  /** 문서 키 → 조각 집합. 설명이 빈 문서는 없다. */
  docTokens: ReadonlyMap<string, ReadonlySet<string>>;
  /** 문서 키 → 이름(name_hit 판정용). */
  names: ReadonlyMap<string, string>;
  /** 조각 → 그 조각을 가진 문서 키들(점수 계산을 프롬프트 조각 수에 비례하게). */
  postings: ReadonlyMap<string, readonly string[]>;
}

/** 옛 파싱이 여러 줄 YAML 기호만 남긴 값('|'·'>')과 빈 값은 설명이 없는 것 — docs-health/overview hasDescription 과 같은 기준. */
export function isEmptyDescription(d: string | null): boolean {
  const t = (d ?? '').trim();
  return t === '' || t === '|' || t === '>' || t === '|-' || t === '>-';
}

/**
 * 문서 목록 → 색인. 이름 조각도 설명 조각과 같이 넣는다(이름 부분이 프롬프트에 나오면 겹침).
 *
 * 조각 무게 = 문서 쪽 희소도 ln(1 + max(N, IDF_MIN_DOCS)/df) × 프롬프트 쪽 희소도 ln(1 + P/pdf) / ln(1 + P).
 *   프롬프트 쪽은 같은 기간 사람 프롬프트 P 개 중 그 조각이 나온 수 pdf 로 잰다. 사용자가 늘 쓰는 말(작업·문서·워커)과
 *   두 글자 조각 잡음(하거나 → 거나, 테스트 → 스트)은 프롬프트 대부분에 나와 무게가 작아진다. 한 번만 나온 말은 1 배.
 *   prompts 를 주지 않으면 문서 쪽 희소도만 쓴다.
 */
export function buildMatchIndex(docs: ReadonlyArray<MatchDocInput>, prompts: ReadonlyArray<ReadonlyArray<Token>> = []): MatchIndex {
  const docTokens = new Map<string, Set<string>>();
  const names = new Map<string, string>();
  for (const d of docs) {
    if (isEmptyDescription(d.description)) continue;
    const set = new Set<string>();
    for (const tok of tokenize(`${d.name} ${d.description}`)) set.add(tok.t);
    docTokens.set(d.key, set);
    names.set(d.key, d.name);
  }
  const df = new Map<string, number>();
  const postings = new Map<string, string[]>();
  for (const [key, set] of docTokens) {
    for (const t of set) {
      df.set(t, (df.get(t) ?? 0) + 1);
      const list = postings.get(t);
      if (list) list.push(key);
      else postings.set(t, [key]);
    }
  }
  const pdf = new Map<string, number>();
  for (const toks of prompts) for (const t of new Set(toks.map((x) => x.t))) if (df.has(t)) pdf.set(t, (pdf.get(t) ?? 0) + 1);
  const n = docTokens.size;
  const p = prompts.length;
  const idf = new Map<string, number>();
  for (const [t, c] of df) {
    const promptSide = p > 0 ? Math.log(1 + p / Math.max(1, pdf.get(t) ?? 1)) / Math.log(1 + p) : 1;
    idf.set(t, Math.log(1 + Math.max(n, IDF_MIN_DOCS) / c) * promptSide);
  }
  return { size: n, idf, docTokens, names, postings };
}

/** 이름이 낱말로 그대로 나오나 — `git:commit` 같은 이름은 `:` 뒤 부분도 본다. 세 글자 미만 이름은 보지 않는다. */
export function nameAppears(promptLower: string, name: string): boolean {
  const variants = new Set([name.toLowerCase()]);
  const colon = name.lastIndexOf(':');
  if (colon >= 0) variants.add(name.slice(colon + 1).toLowerCase());
  for (const v of variants) {
    if (v.length < 3) continue;
    let from = 0;
    for (;;) {
      const at = promptLower.indexOf(v, from);
      if (at < 0) break;
      const before = at === 0 ? '' : promptLower[at - 1]!;
      const after = promptLower[at + v.length] ?? '';
      if (!/[a-z0-9_-]/.test(before) && !/[a-z0-9_-]/.test(after)) return true;
      from = at + 1;
    }
  }
  return false;
}

export interface DocScore {
  key: string;
  /** 0~1. */
  score: number;
  /** 겹친 서로 다른 조각들. */
  shared: string[];
  name_hit: boolean;
}

/** 길이 보정 기준 — 서로 다른 조각이 이보다 많은 프롬프트는 raw 를 √(조각 수 / 이 값) 로 나눈다. */
export const LENGTH_BASE = 15;

/**
 * 한 프롬프트의 문서별 점수 — 겹친 조각이 하나라도 있거나 이름이 나온 문서만. 점수 높은 순.
 * 긴 프롬프트(여러 일을 한꺼번에 말한 잡담형)는 우연히 겹치는 조각이 많아 raw 를 길이로 눌러 준다(LENGTH_BASE).
 */
export function scorePrompt(index: MatchIndex, text: string, tokens: Token[] = tokenize(text)): DocScore[] {
  const promptSet = new Set(tokens.map((x) => x.t));
  const lengthDiv = Math.sqrt(Math.max(1, promptSet.size / LENGTH_BASE));
  const acc = new Map<string, { raw: number; shared: string[] }>();
  for (const t of promptSet) {
    const keys = index.postings.get(t);
    if (!keys) continue;
    const w = index.idf.get(t) ?? 0;
    for (const key of keys) {
      const a = acc.get(key);
      if (a) {
        a.raw += w;
        a.shared.push(t);
      } else acc.set(key, { raw: w, shared: [t] });
    }
  }
  const lower = text.toLowerCase();
  const out: DocScore[] = [];
  for (const [key, name] of index.names) {
    const a = acc.get(key);
    const nameHit = nameAppears(lower, name);
    if (!a && !nameHit) continue;
    const norm = (a?.raw ?? 0) / lengthDiv;
    out.push({ key, score: norm / (norm + SCORE_K), shared: a?.shared ?? [], name_hit: nameHit });
  }
  return out.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
}

/**
 * 겹친 조각이 덮은 원문 구간 — 이어지거나 겹친 조각은 하나로 합친다. 긴 구간 먼저, 같은 말은 한 번, 최대 limit 개.
 * 위치를 믿을 수 없는 조각만 있으면 조각 문자열 그대로 준다.
 */
export function overlapSpans(text: string, tokens: Token[], shared: ReadonlyArray<string>, limit = 5): string[] {
  const want = new Set(shared);
  const ranges = tokens.filter((x) => want.has(x.t) && x.start >= 0).map((x) => [x.start, x.end] as [number, number]);
  if (ranges.length === 0) return [...want].slice(0, limit);
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const seen = new Set<string>();
  const spans: string[] = [];
  for (const [s, e] of merged) {
    const span = text.slice(s, e);
    const k = span.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    spans.push(span);
  }
  return spans.sort((a, b) => b.length - a.length).slice(0, limit);
}

/** 발췌 — 공백을 한 칸으로 줄이고, 첫 겹친 말 앞 40자부터 max 자. 앞뒤가 잘리면 '…'. */
export function excerptAround(text: string, firstSpan: string | undefined, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const at = firstSpan ? flat.toLowerCase().indexOf(firstSpan.toLowerCase()) : -1;
  const start = at > 40 ? Math.min(at - 40, flat.length - max) : 0;
  const body = flat.slice(start, start + max);
  return `${start > 0 ? '…' : ''}${body}${start + max < flat.length ? '…' : ''}`;
}
