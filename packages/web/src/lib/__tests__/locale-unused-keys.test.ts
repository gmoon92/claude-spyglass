/**
 * locale-unused-keys.test.ts — 언어리소스에 코드가 쓰지 않는 키가 남지 않게 지키는 가드 (ux-clarity D6)
 *
 * 배경: 기능이 빠지거나 문구가 바뀌면서 로케일에만 남은 키가 ui.json 의 1/3 가까이 쌓였다(2026-12-08 조사 230개).
 *   번역할 때 이미 없는 화면의 문구까지 손보게 되고, 같은 뜻의 키가 여럿이라 새 문구를 쓸 때 헷갈렸다.
 *
 * 판정(코드가 키를 "쓴다"):
 *   - 따옴표 안의 `ns:키`(예: 'ui:settings-view.title') — 템플릿 문자열 안의 t('…') 도 포함.
 *   - ns 없이 쓴 ui 키(defaultNS='ui', 예: tSafe(t, 'version-check.restart', …)) — 따옴표 안 토큰이 ui 키와 같을 때.
 *   - 동적 키: `ns:접두.${x}` 템플릿, 'ns:접두.' + x 이어 붙이기.
 *       알려진 접두는 dynamicValues() 가 실제 값 목록으로 펼친다(코드 상수·data-*-tooltip 속성 값에서 읽어 어긋나지 않게).
 *       목록이 없는 새 접두는 그 아래 전부를 쓰는 것으로 보되, "동적 접두는 모두 값 목록이 있다" 테스트가 실패해 알린다.
 *   - 묶음 경로 리터럴(`const K = 'ui:settings-view.sheet'` 처럼 잎이 아닌 경로):
 *       같은 파일의 `${K}.접미` 템플릿을 정확한 키로 푼다(`${K}.title` → 'ui:settings-view.sheet.title').
 *       K 를 다른 식으로도 쓰거나(인자 전달·이어 붙이기) const 가 아니면 풀 수 없으니 그 아래 전부를 쓰는 것으로 본다.
 *   파일 단위로 판정한다 — 같은 이름의 const(K 등)가 파일마다 다른 값을 가진다.
 *   - 복수형 접미(_one·_other 등)는 바탕 키를 쓰면 쓰는 것으로 본다.
 * 범위: packages/web/src 의 ts·tsx(테스트 제외). 테스트만 쓰는 키는 쓰지 않는 키다.
 *
 * 키를 일부러 남겨야 하면 KEEP 에 사유와 함께 적는다(새 키 대신 재사용할 예정 등).
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { FILTER_GROUPS } from '../../components/FilterBar';
import { DATE_RANGE_PRESETS } from '../../components/DateRangeDropdown';
import { HOME_PERIODS } from '../../app/browse/HomeHeading';
import { CACHE_SLICE_IDS } from '../../components/chart-data';
import { DIAGNOSTIC_LINE_KEYS, HINT_REASONS, KNOWN_REASONS } from '../../features/settings/sheet-logic';
import { TOOL_ORDERS } from '../../features/docs/panels/tool-groups';
import { FRICTION_CAUSE_KINDS } from '../friction-api';
import { TOOL_WORDS, WALL_HELP } from '../wall-words';
import { GLOSSARY } from '../../app/KeyboardHelpModal';
import { LANGS, loadLocale } from '../../test-support/locales';

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '../..');
const NAMESPACES = ['ui', 'common', 'badges', 'request', 'session'] as const;
type Ns = (typeof NAMESPACES)[number];

/** 일부러 남기는 키(`ns:키` → 사유). 비어 있는 것이 정상. */
/** 글이 화면보다 먼저 들어왔다. 화면에 거는 사람이 그 줄을 지운다. */
const KEEP: Record<string, string> = {
  'ui:unread.panel': '못 읽음',
  'ui:themes.landscape-line': '설정의 모양 고르기',
  'ui:themes.stone-line': '설정의 모양 고르기',
  'ui:themes.clock-line': '설정의 모양 고르기',
  'ui:themes.same': '설정의 모양 고르기',
};

/** i18next 복수형 접미. */
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function loadKeys(lang: string, ns: Ns): string[] {
  return Object.keys(loadLocale(lang, ns)); // 평평한 키(test-support/locales)
}

/** 잎 키 목록 → 잎이 아닌 묶음 경로(`ns:a`, `ns:a.b` …). */
function groupPaths(ns: string, keys: string[]): string[] {
  return keys.flatMap((k) => {
    const parts = k.split('.');
    return parts.slice(1).map((_, i) => `${ns}:${parts.slice(0, i + 1).join('.')}`);
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' || name === 'test-support' ? [] : sourceFiles(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

const isNs = (s: string): s is Ns => (NAMESPACES as readonly string[]).includes(s);

/**
 * 소스 파일 하나의 본문에서 쓰는 키와 동적 접두를 모은다.
 * @param uiKeys ns 없이 쓴 ui 키 판정용(잎 키).
 * @param groups 잎이 아닌 묶음 경로(`ns:경로`) — 리터럴이 묶음이면 `${K}.접미` 로 풀거나, 못 풀면 그 아래를 접두로 본다.
 */
export function collectUsage(
  text: string,
  uiKeys: ReadonlySet<string>,
  groups: ReadonlySet<string> = new Set(),
): { exact: Set<string>; prefixes: string[] } {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  // 키 모양 토큰만 — 템플릿 안에 든 t('…') 도 잡힌다.
  for (const [, tok] of text.matchAll(/['"`]([\w:.-]{1,200})['"`]/g)) {
    const m = /^(\w+):([\w.-]+)$/.exec(tok);
    if (m && isNs(m[1])) {
      exact.add(`${m[1]}:${m[2]}`);
      if (/[.-]$/.test(m[2])) prefixes.push(`${m[1]}:${m[2]}`); // 'ns:접두.' + x
    } else if (uiKeys.has(tok)) {
      exact.add(`ui:${tok}`);
    }
  }
  // 묶음 경로 리터럴 — const 로 두고 `${K}.접미` 로만 쓰면 정확한 키로, 아니면 그 아래 전부.
  for (const [, tok] of text.matchAll(/['"`]((\w+):[\w.-]+)['"`]/g)) {
    if (!groups.has(tok)) continue;
    const resolved = resolveGroupConst(text, tok);
    if (resolved) resolved.forEach((k) => (k.endsWith('*') ? prefixes.push(k.slice(0, -1)) : exact.add(k)));
    else prefixes.push(`${tok}.`);
  }
  // 키를 변수로 받아 접미만 붙임 — `${h.label}-title`: 이 파일의 정확한 키 + 접미를 쓰는 것으로 본다(D5 열 머리 툴팁).
  //   접미는 '-' 로 시작하는 것만 — `${K}.x` 묶음 상수 규칙과 섞이지 않게.
  const suffixes = [...text.matchAll(/`\$\{[\w.]+\}(-[\w.-]+)`/g)].map(([, sfx]) => sfx);
  for (const key of [...exact]) for (const sfx of suffixes) exact.add(`${key}${sfx}`);
  // `ns:접두.${x}` / ns 없이 쓴 `키.경로.${x}`
  for (const [, body] of text.matchAll(/`([^`\n]*?)\$\{/g)) {
    const m = /^(\w+):([\w.-]+)$/.exec(body);
    if (m && isNs(m[1])) prefixes.push(`${m[1]}:${m[2]}`);
    else if (/^[a-z][\w-]*\.[\w.-]*$/.test(body)) prefixes.push(`ui:${body}`);
  }
  return { exact, prefixes };
}

/**
 * `const K = '<group>'` 이고 K 를 `${K}.접미` 템플릿으로만 쓰면 그 키 목록(접미에 ${…} 가 이어지면 '접두*').
 * 그렇지 않으면 null(호출처가 그룹 전체를 접두로 본다).
 */
function resolveGroupConst(text: string, group: string): string[] | null {
  const esc = group.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const decl = new RegExp(`const\\s+(\\w+)\\s*=\\s*['"\`]${esc}['"\`]`).exec(text);
  if (!decl) return null;
  const name = decl[1];
  const uses = [...text.matchAll(new RegExp(`\\b${name}\\b`, 'g'))].length - 1;
  const tmpl = [...text.matchAll(new RegExp(`\\$\\{${name}\\}\\.([\\w.-]*)(\\$\\{|\`)`, 'g'))];
  if (tmpl.length === 0 || tmpl.length !== uses) return null;
  return tmpl.map(([, rest, end]) => (end === '`' ? `${group}.${rest}` : `${group}.${rest}*`));
}

const cross = (as: readonly string[], bs: readonly string[]): string[] => as.flatMap((a) => bs.map((b) => `${a}.${b}`));

/**
 * 동적 접두 → 그 아래 실제로 만들어지는 값(접두 뒤 나머지). src 는 테스트 제외 소스 전체 본문.
 * 값은 가능한 한 코드에서 읽는다 — 화면 코드가 값을 늘리면 여기도 따라 늘어난다.
 */
export function dynamicValues(src: string): Record<string, string[]> {
  // <x data-stat-tooltip="sessions"> · { 'data-stat-tooltip': 'avg-duration' } 형태의 값.
  const attr = (name: string): string[] =>
    [...src.matchAll(new RegExp(`data-${name}-tooltip['"]?\\s*[=:,]\\s*['"]([\\w-]+)['"]`, 'g'))].map((m) => m[1]);
  const statusIds = (m: Record<string, readonly string[]>): string[] => Object.entries(m).flatMap(([id, rs]) => rs.map((r) => `${id}.${r}`));
  return {
    // lib/anomaly-field.ts: stage warn|critical(+ awaiting) → anomaly-badges.tsx 가 .label/.tooltip/.modal(awaiting 은 modal 없음).
    'ui:anomaly.bloated-sys.': cross(['warn', 'critical'], ['label', 'tooltip', 'modal']),
    'ui:anomaly.context-saturation.': [...cross(['warn', 'critical'], ['label', 'tooltip', 'modal']), ...cross(['awaiting'], ['label', 'tooltip'])],
    // features/update/update-notice.ts: 실패의 까닭(UpdateFailReason), 메뉴에서 직접 확인한 결과(UpdateFound)
    'ui:update.failed.reason.': ['local-changes', 'pull-failed', 'install-failed', 'brew-failed', 'restart-timeout', 'other'],
    'ui:update.found.': ['latest', 'not-ready', 'not-ready-say', 'failed', 'failed-say'],
    // app/window/WindowHead.tsx: 기간(FRAME_RANGES)
    'ui:frame.': ['day', 'week', 'month'],
    // components/panels/talk-sift.ts: 도구의 종류(TOOL_GROUPS)
    'ui:panels.tool-group.': ['file', 'run', 'search', 'agent', 'linked'],
    // hooks/use-tooltip.tsx: data-*-tooltip 값 → <ns>.<값>.title/.desc
    'ui:cache-panel.': cross(attr('cache-panel'), ['title', 'desc']),
    'ui:stat-tooltip.': cross([...attr('stat'), ...attr('ctx')], ['title', 'desc']),
    // 미니 배지: badges.tsx AnomalyBadges 의 flags(lib/anomaly.ts flags.add) 중 키가 있는 것만 툴팁이 뜬다.
    'ui:stat-tooltip.badge.': [...attr('mini-badge'), ...[...src.matchAll(/flags\.add\('([\w-]+)'\)/g)].map((m) => m[1])],
    // use-tooltip.tsx pointHoverContent: ns='ui:stat-tooltip.point-hover' — compaction-trigger 는 서버 auto|manual, 없으면 unknown.
    'ui:stat-tooltip.point-hover.': [
      'title', 'accumulated-with-limit', 'accumulated', 'delta', 'model', 'compaction', 'compaction-pending',
      ...cross(['compaction-trigger'], ['auto', 'manual', 'unknown']),
    ],
    'ui:chart.label.': [...CACHE_SLICE_IDS],
    'ui:filter-bar.': FILTER_GROUPS.flatMap((g) =>
      g.items.flatMap((i) => {
        const seg = i.key.replace(/_/g, '-');
        return i.hasTitle ? [seg, `${seg}-title`] : [seg];
      }),
    ),
    // TimelineMeta.tsx groupText(kind, part): 기간이 있으면 -period.
    'ui:html.timeline-meta.': ['quality', 'volume'].flatMap((k) => ['label', 'aria'].flatMap((p) => [`${k}-group-${p}`, `${k}-group-${p}-period`])),
    'ui:main.date-filter.': cross(DATE_RANGE_PRESETS, ['label', 'title']),
    // features/docs: 묶음의 이름과 빈 말, 종류를 붙인 이름, 줄의 상태마다 다른 말.
    // features/talks: 찾은 것의 종류(types FIND_KINDS), 차례에서 한 일의 종류(TalkTurnStep 의 kind).
    'ui:talks.found.kind.': ['mine', 'answer', 'decision', 'file'],
    'ui:talks.sort.': ['recent', 'full'],
    'ui:talks.step.': ['read', 'search', 'edit', 'write', 'run', 'skill', 'agent', 'question', 'use'],
    // app/browse/HomeHeading.tsx 홈 머리 기간 단추(5.2 4b-3): t(`ui:home-period.${v}`).
    'ui:home-period.': [...HOME_PERIODS],
    // cache-stats ratioLabel — 읽기 70% 이상 stable, 아니면 building.
    'ui:cache-panel.ratio.': ['stable', 'building'],
    'ui:status.': statusIds(KNOWN_REASONS),
    'ui:settings-view.sheet.hint.': statusIds(HINT_REASONS),
    'ui:settings-view.sheet.level.': ['ok', 'warn', 'error'],
    // sheet-logic.ts diagnosticLines: 수집기 자기 진단 줄(4.17 F11).
    'ui:settings-view.sheet.diag.': [...DIAGNOSTIC_LINE_KEYS],
    // FrictionRemedy.tsx 처방 문구와 MetaDocsBlockedCard.tsx 까닭 이름.
    'session:session-detail.friction.remedy.': cross(FRICTION_CAUSE_KINDS, ['label', 'what', 'why', 'todo', 'ask']),
    // lib/wall-words.ts: 막힌 것의 이름, 뜻, 할 일(do)이나 문서에 넣을 줄(line). 풀이가 없으면 도구의 이름.
    'ui:again.wall.': Object.entries(WALL_HELP).flatMap(([k, help]) => ['name', 'means', ...(help ? [help] : [])].map((part) => `${k}-${part}`)),
    'ui:docs-panels.order-': [...TOOL_ORDERS],
    'ui:docs-panels.tools-': ['builtin', 'docs'],
    'ui:docs-panels.tool-': ['calls', 'failures', 'usual', 'slow', 'tokens'],
    'ui:again.tool.': [...Object.values(TOOL_WORDS), 'browser', 'connection', 'other'],
    ...Object.fromEntries(['recent', 'cause', 'prevents'].map((part) => [`ui:again.ask.${part}-`, ['1', '2', '3']])), // 남은 원문의 수
    // KeyboardHelpModal [용어](5.0.1 F09): 묶음 이름과 용어마다 term·desc.
    'ui:help.glossary.section.': GLOSSARY.map((g) => g.section),
    'ui:help.glossary.': GLOSSARY.flatMap((g) => g.terms.flatMap((k) => [`${k}.term`, `${k}.desc`])),
  };
}

/** 스캔한 접두 중 값 목록이 있는 것은 정확한 키로 바꾸고, 없는 것은 접두로 남긴다. */
export function expandDynamic(
  usage: { exact: Set<string>; prefixes: string[] },
  values: Record<string, string[]>,
): { exact: Set<string>; prefixes: string[]; unlisted: string[] } {
  const exact = new Set(usage.exact);
  const prefixes: string[] = [];
  for (const p of new Set(usage.prefixes)) {
    if (values[p]) values[p].forEach((v) => exact.add(`${p}${v}`));
    else prefixes.push(p);
  }
  return { exact, prefixes, unlisted: prefixes };
}

export function isUsed(full: string, usage: { exact: Set<string>; prefixes: string[] }): boolean {
  const base = full.replace(PLURAL_SUFFIX, '');
  return usage.exact.has(full) || usage.exact.has(base) || usage.prefixes.some((p) => full.startsWith(p));
}

describe('판정 규칙', () => {
  const ui = new Set(['version-check.restart', 'a.b']);
  it('키를 변수로 받아 접미만 붙이면(`${h.label}-title`) 그 파일의 키 + 접미를 쓴다', () => {
    const src = "const H = [{ label: 'ui:a.col-x' }];\nconst tip = t(`${h.label}-title`);";
    const u = collectUsage(src, new Set());
    expect(u.exact.has('ui:a.col-x-title')).toBe(true);
    expect(u.exact.has('ui:a.col-y-title')).toBe(false);
  });

  it('ns 키·ns 없는 ui 키·템플릿 안 t()·동적 접두·이어 붙이기·복수형', () => {
    const u = collectUsage(
      [
        "t('ui:x.y')",
        "tSafe(t, 'version-check.restart', undefined, 'x')",
        "`${a} (${t('badges:renderers.extract.chars')})`",
        't(`ui:status.${id}.${reason}`)',
        "t('session:rows.' + kind)",
        "t('common:items')",
      ].join('\n'),
      ui,
    );
    expect(isUsed('ui:x.y', u)).toBe(true);
    expect(isUsed('ui:version-check.restart', u)).toBe(true);
    expect(isUsed('badges:renderers.extract.chars', u)).toBe(true);
    expect(isUsed('ui:status.hook.missing', u)).toBe(true);
    expect(isUsed('session:rows.empty', u)).toBe(true);
    expect(isUsed('common:items_other', u)).toBe(true);
    expect(isUsed('ui:a.b', u)).toBe(false); // 'a.b' 토큰이 없다
    expect(isUsed('ui:x.yz', u)).toBe(false); // 접두가 아니라 정확히 일치만
  });
  it('const 묶음 경로는 `${K}.접미` 를 정확한 키로 푼다', () => {
    const g = new Set(['ui:sheet']);
    const u = collectUsage("const K = 'ui:sheet';\nt(`${K}.title`); t(`${K}.row.${id}`);", new Set(), g);
    expect(isUsed('ui:sheet.title', u)).toBe(true);
    expect(isUsed('ui:sheet.row.hook', u)).toBe(true);
    expect(isUsed('ui:sheet.old-label', u)).toBe(false);
  });
  it('묶음 경로를 다른 식으로도 쓰면(풀 수 없음) 그 아래 전부', () => {
    const u = collectUsage("const base = 'ui:anomaly.x'; render(base); t(`${base}.label`)", new Set(), new Set(['ui:anomaly.x']));
    expect(isUsed('ui:anomaly.x.anything', u)).toBe(true);
    expect(isUsed('ui:anomaly.xy', u)).toBe(false);
  });
  it('값 목록이 있는 동적 접두는 그 값만 쓰는 것으로 본다', () => {
    const u = expandDynamic({ exact: new Set(), prefixes: ['ui:p.', 'ui:q.'] }, { 'ui:p.': ['a.title'] });
    expect(isUsed('ui:p.a.title', u)).toBe(true);
    expect(isUsed('ui:p.b.title', u)).toBe(false);
    expect(isUsed('ui:q.anything', u)).toBe(true); // 목록 없는 접두는 보수적으로 전부
    expect(u.unlisted).toEqual(['ui:q.']);
  });
  it('data-*-tooltip 속성 값을 읽는다', () => {
    const v = dynamicValues(`<b data-stat-tooltip="sessions" /> { 'data-stat-tooltip': 'p95' } <i data-obs-tooltip={x} />`);
    expect(v['ui:stat-tooltip.']).toEqual(['sessions.title', 'sessions.desc', 'p95.title', 'p95.desc']);
  });
  it('CSS 클래스 같은 점 없는 템플릿은 동적 키로 보지 않는다', () => {
    const u = collectUsage('const c = `v${n} is-${state}`;', new Set());
    expect(u.prefixes).toEqual([]);
  });
});

describe('언어리소스 미사용 키', () => {
  const uiKeys = new Set(LANGS.flatMap((l) => loadKeys(l, 'ui')));
  const groups = new Set(NAMESPACES.flatMap((ns) => LANGS.flatMap((l) => groupPaths(ns, loadKeys(l, ns)))));
  // 파일 단위로 모아 합친다(같은 이름 const 가 파일마다 다른 값).
  const scanned = { exact: new Set<string>(), prefixes: [] as string[] };
  const texts = sourceFiles(SRC_DIR).map((p) => readFileSync(p, 'utf8'));
  for (const text of texts) {
    const u = collectUsage(text, uiKeys, groups);
    u.exact.forEach((k) => scanned.exact.add(k));
    scanned.prefixes.push(...u.prefixes);
  }
  const usage = expandDynamic(scanned, dynamicValues(texts.join('\n')));

  it('동적 접두는 모두 값 목록이 있다(dynamicValues) — 없으면 그 아래 미사용 키를 못 가린다', () => {
    expect(usage.unlisted).toEqual([]);
  });

  it('4개 언어의 모든 키를 코드가 쓴다(KEEP 제외)', () => {
    const all = new Set(NAMESPACES.flatMap((ns) => LANGS.flatMap((l) => loadKeys(l, ns).map((k) => `${ns}:${k}`))));
    const unused = [...all].filter((k) => !isUsed(k, usage) && !(k in KEEP)).sort();
    expect(unused, `미사용 키 ${unused.length}개`).toEqual([]);
  });

  it('KEEP 에 적은 키는 실제로 로케일에 있다(낡은 예외 금지)', () => {
    const all = new Set(NAMESPACES.flatMap((ns) => LANGS.flatMap((l) => loadKeys(l, ns).map((k) => `${ns}:${k}`))));
    expect(Object.keys(KEEP).filter((k) => !all.has(k))).toEqual([]);
  });

  // 복수형 접미는 언어마다 다르다(en 은 _one·_other, ko 는 _other 만) — 바탕 키로 비교한다.
  const baseKeys = (lang: string, ns: Ns) => new Set(loadKeys(lang, ns).map((k) => k.replace(PLURAL_SUFFIX, '')));

  it.each(NAMESPACES)('%s — 4개 언어의 키 집합이 같다(복수형 접미 제외)', (ns) => {
    const ko = baseKeys('ko', ns);
    for (const l of LANGS) {
      const keys = baseKeys(l, ns);
      expect({ lang: l, extra: [...keys].filter((k) => !ko.has(k)), missing: [...ko].filter((k) => !keys.has(k)) }).toEqual({
        lang: l,
        extra: [],
        missing: [],
      });
    }
  });
});
