/**
 * scripts/structure/rules.ts — 코드의 구조를 지키는 규칙. 설명은 docs/architecture/packages.md.
 *
 * 규칙 하나는 파일 하나를 읽고 어긴 줄을 답한다. 글자로만 보므로 설치하지 않은 저장소에서도 돈다.
 * 규칙마다 어긴 예(breaks)와 맞는 예(fine)를 함께 둔다. structure.test.ts 가 둘을 돌려 규칙이 제대로 보는지 먼저 본다.
 */
import { dirname, join } from 'node:path/posix';
import { HIDDEN } from '../../packages/types/src/hide-secrets';

export interface Source { path: string; text: string }
export interface Found { line: number; what: string }
export interface Rule {
  name: string;
  /** 걸렸을 때의 한 줄: 무엇이 왜 안 되고 어디를 쓰라. */
  say: string;
  find: (source: Source) => Found[];
  breaks: Source[];
  fine: Source[];
}

/** 꾸러미가 부를 수 있는 꾸러미. 여기 없는 방향은 모두 거스르는 것이다. */
export const PACKAGES: Record<string, readonly string[]> = {
  types: [],
  storage: ['types'],
  'storage-graph': ['storage', 'types'],
  metrics: ['storage', 'types'],
  'meta-docs': ['storage', 'types'],
  server: ['meta-docs', 'metrics', 'storage', 'storage-graph', 'types'],
  tui: ['types'],
  web: ['types'],
  desktop: [],
};

/** 테마의 이름. 폴더와 같은지는 structure.test.ts 가 본다. */
export const THEMES = ['clock', 'landscape', 'stone', 'tree'];

/** 화면의 층. 제 층이거나 더 낮은 층만 부른다. */
const LAYERS: Record<string, number> = { schema: 0, lib: 0, api: 1, stores: 1, hooks: 2, themes: 2, components: 3, features: 4, app: 5, menubar: 6, main: 6 };

/** 주석을 지운다. 줄 수는 그대로다. 글 속의 별표 길(glob)을 주석으로 보지 않게 앞이 빈칸인 것만 지운다. */
const bare = (text: string): string => text
  .replace(/(^|[\s{(,])\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|\s)\/\/.*$/gm, '$1');

const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length;

/** 어긴 자리마다 하나. 한 줄에 둘이면 둘로 센다. */
function hits(text: string, pattern: RegExp): Found[] {
  const code = bare(text);
  return [...code.matchAll(pattern)].map((m) => ({ line: lineAt(code, m.index), what: m[0].replace(/\s+/g, ' ').trim() }));
}

const IMPORT = /\b(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"\n]+)\1|\bimport\s*\(?\s*(['"])([^'"\n]+)\3|\brequire\(\s*(['"])([^'"\n]+)\5/g;

interface Import extends Found { to: string; typeOnly: boolean }

/** to 는 저장소 안의 길이거나 꾸러미 이름이다. */
function importsOf({ path, text }: Source): Import[] {
  const code = bare(text);
  return [...code.matchAll(IMPORT)].map((m) => {
    const what = m[2] ?? m[4] ?? m[6];
    return { what, to: what.startsWith('.') ? join(dirname(path), what) : what, line: lineAt(code, m.index), typeOnly: /^(?:import|export)\s+type\b/.test(m[0]) };
  });
}

const within = (path: string, ...roots: string[]): boolean => roots.some((root) => path.startsWith(root));
const packageOf = (path: string): string | null => /^packages\/([^/]+)\//.exec(path)?.[1] ?? null;
const webPart = (path: string): string[] | null => (within(path, 'packages/web/src/') ? path.slice('packages/web/src/'.length).replace(/\.[jt]sx?$/, '').split('/') : null);

/** 세는 수가 아니라 글자를 자르는 상수의 이름. 목록은 ROWS_MAX 처럼 겹친 말이라 걸리지 않는다. */
const TEXT_LIMIT = String.raw`\w*(?:CHARS|(?:TEXT|LINE|NAME|TITLE|PREVIEW|EXCERPT|DID|SAID|LABEL|RAW|COMMAND|SAMPLE|PART|FIRST|REST|ERROR)_(?:MAX|LEN)\w*)(?:\s*-\s*\d+)?`;
/** 수로 적은 길이. 작은 수는 식별자의 앞자리다. */
const TEXT_NUMBER = String.raw`(?:[4-9]\d|[\d_]{3,})`;
const CUT = new RegExp(String.raw`\.(?:slice|substring|substr)\(\s*0\s*,\s*(?:${TEXT_LIMIT}|${TEXT_NUMBER})\s*\)|(?<!instr\()\bsubstr\(\s*[\w.]+\s*,\s*1\s*,\s*${TEXT_NUMBER}\s*\)`, 'gi');

const HIDER = 'packages/types/src/hide-secrets.ts';
const DESKTOP_WORDS = 'packages/desktop/src/main/desktop-text.js';
const STATE = 'packages/storage/src/queries/session-state.ts';

export const RULES: Rule[] = [
  {
    name: 'package-direction',
    say: '이 꾸러미는 저 꾸러미를 부르지 않는다. 화면과 앱은 서버의 답만 읽고, 함께 쓰는 것은 @spyglass/types 에 둔다',
    find: (source) => {
      const from = packageOf(source.path);
      if (!from) return [];
      return importsOf(source).filter(({ to }) => {
        const target = /^@spyglass\/([^/]+)/.exec(to)?.[1] ?? packageOf(to);
        return target !== null && target !== from && !(PACKAGES[from] ?? []).includes(target);
      });
    },
    breaks: [
      { path: 'packages/web/src/lib/a.ts', text: `import { getNow } from '@spyglass/storage';` },
      { path: 'packages/storage/src/a.ts', text: `import {\n  x,\n} from '../../server/src/b';` },
      { path: 'packages/desktop/src/main/a.js', text: `const s = require('@spyglass/server');` },
    ],
    fine: [
      { path: 'packages/server/src/a.ts', text: `import { getNow } from '@spyglass/storage';` },
      { path: 'packages/web/src/lib/a.ts', text: `// import x from '@spyglass/storage'\nimport type { Talk } from '@spyglass/types';` },
    ],
  },
  {
    name: 'package-inside',
    say: '다른 꾸러미의 안쪽 파일을 길로 파고들지 않는다. 그 꾸러미의 index.ts 에서 드러내고 @spyglass/<이름> 으로 부른다',
    find: (source) => importsOf(source).filter(({ to }) => {
      const target = packageOf(to);
      return (target !== null && target !== packageOf(source.path)) || /^@spyglass\/[^/]+\/src\//.test(to);
    }),
    breaks: [
      { path: 'packages/web/src/lib/a.ts', text: `import { hideSecrets } from '../../../types/src/hide-secrets';` },
      { path: 'packages/server/src/a.ts', text: `import x from '@spyglass/storage/src/queries/now';` },
    ],
    fine: [{ path: 'packages/web/src/features/a/b.ts', text: `import { x } from '../../lib/x';\nimport { y } from '@spyglass/types';` }],
  },
  {
    name: 'web-layer',
    say: '화면의 아래층이 위층을 부른다(lib · schema → api · stores → hooks · themes → components → features → app). 함께 쓰는 것을 아래층으로 내린다',
    find: (source) => {
      const from = webPart(source.path);
      if (!from || !(from[0] in LAYERS)) return [];
      return importsOf(source).filter(({ to, typeOnly }) => {
        const target = webPart(to);
        if (!target || !(target[0] in LAYERS) || LAYERS[target[0]] <= LAYERS[from[0]]) return false;
        // 테마의 계약(themes/types.ts)은 그림의 뼈대가 주는 것의 모양을 적는다
        return !(typeOnly && from.join('/') === 'themes/types' && within(target.join('/'), 'components/picture/'));
      });
    },
    breaks: [
      { path: 'packages/web/src/components/a.tsx', text: `import { b } from '../features/b/b';` },
      { path: 'packages/web/src/lib/a.ts', text: `import { b } from '../stores/b';` },
      { path: 'packages/web/src/themes/types.ts', text: `import { seatLabels } from '../components/picture/seats';` },
    ],
    fine: [
      { path: 'packages/web/src/features/a/a.tsx', text: `import { b } from '../../components/b';` },
      { path: 'packages/web/src/themes/types.ts', text: `import type { seatLabels } from '../components/picture/seats';` },
    ],
  },
  {
    name: 'feature-inside',
    say: '한 기능이 다른 기능의 안쪽을 부른다. 둘이 쓰는 것은 components 나 lib 로 옮겨 거기서 부른다',
    find: (source) => {
      const from = webPart(source.path);
      if (from?.[0] !== 'features') return [];
      return importsOf(source).filter(({ to }) => { const target = webPart(to); return target?.[0] === 'features' && target[1] !== from[1]; });
    },
    breaks: [{ path: 'packages/web/src/features/a/a.tsx', text: `import { b } from '../b/b';` }],
    fine: [{ path: 'packages/web/src/features/a/detail/a.tsx', text: `import { b } from '../b';` }],
  },
  {
    name: 'theme-alone',
    say: '테마 폴더는 아무것도 들이지 않는다. 함께 쓰는 것은 그림의 뼈대가 PictureOptions 로 넘긴다(themes/types.ts)',
    find: (source) => (/^packages\/web\/src\/themes\/[^/]+\/.+\.js$/.test(source.path) ? importsOf(source) : []),
    breaks: [{ path: 'packages/web/src/themes/stone/pictures.js', text: `import { sky } from '../clock/pictures.js';` }],
    fine: [{ path: 'packages/web/src/themes/stone/pictures.js', text: `(window.SpyTheme ??= {}).stone = {};` }],
  },
  {
    name: 'theme-name',
    say: '화면이 테마를 이름으로 가른다. 테마를 더하거나 바꾸면 여기만 어긋난다. 다른 것은 그 테마의 tokens.css 에 값으로 둔다',
    find: ({ path, text }) => {
      const part = webPart(path);
      if (!part || (part[0] === 'themes' && part.length > 2)) return [];
      return hits(text, new RegExp(String.raw`\bdata-theme\s*=\s*["']?(?:${THEMES.join('|')})\b|\btheme(?:\.name|Name)?\s*[!=]==\s*['"](?:${THEMES.join('|')})\b`, 'g'));
    },
    breaks: [
      { path: 'packages/web/src/features/a/a.css', text: `.a[data-theme=landscape] { color: red; }` },
      { path: 'packages/web/src/features/a/a.tsx', text: `if (theme.name === 'stone') return null;` },
    ],
    fine: [
      { path: 'packages/web/src/themes/stone/tokens.css', text: `[data-theme=stone] { --x: 1; }` },
      { path: 'packages/web/src/features/a/a.css', text: `.a[data-theme] { color: var(--x); }` },
      { path: 'packages/web/src/features/a/a.tsx', text: `<ShellIcon name="clock" />; const icon = busy ? 'clock' : 'folder';` },
    ],
  },
  {
    name: 'server-door',
    say: '서버의 안쪽이 바깥을 부른다. routes 는 부르기만 하고 불리지 않으며, domain 은 domain 만 부른다. 함께 쓰는 것은 domain 에 둔다',
    find: (source) => {
      const root = 'packages/server/src/';
      if (!within(source.path, root)) return [];
      const from = source.path.slice(root.length);
      return importsOf(source).filter(({ to }) => {
        if (!within(to, root)) return false;
        const target = to.slice(root.length);
        if (within(from, 'domain/')) return !within(target, 'domain/');
        return within(target, 'routes/') && from.includes('/') && !within(from, 'routes/', 'runtime/');
      });
    },
    breaks: [
      { path: 'packages/server/src/docs-health/a.ts', text: `import { b } from '../routes/b';` },
      { path: 'packages/server/src/domain/a.ts', text: `import { b } from '../hook/b';` },
    ],
    fine: [
      { path: 'packages/server/src/runtime/a.ts', text: `import { b } from '../routes/b';` },
      { path: 'packages/server/src/routes/a.ts', text: `import { b } from '../domain/b';` },
    ],
  },
  {
    name: 'sql-outside-storage',
    say: 'SQL 은 저장소 꾸러미에만 적는다. packages/storage/src/queries 에 함수를 두고 부른다',
    find: ({ path, text }) => (within(path, 'packages/') && !within(path, 'packages/storage/', 'packages/storage-graph/')
      ? hits(text, /\.(?:query|prepare|run|exec)(?:<[^()]*>)?\(\s*[`'"]\s*(?:SELECT|INSERT|UPDATE|DELETE|WITH|REPLACE|CREATE|ALTER|DROP)\b/g) : []),
    breaks: [{ path: 'packages/server/src/routes/a.ts', text: 'db.query<Row, []>(`\n  SELECT 1`).all();' }],
    fine: [
      { path: 'packages/storage/src/queries/a.ts', text: 'db.query(`SELECT 1`)' },
      { path: 'packages/server/src/routes/a.ts', text: `getNow(db); url.query('select');` },
    ],
  },
  {
    name: 'answer-door',
    // 지금 지나치는 둘(known.json): sessions.ts 의 turnsResponse 는 hideBody 를 지난 턴을 이어 붙인다.
    // settings.ts 의 그래프 DB 설치는 설치 프로그램의 진행 글을 한 줄씩 흘려보낸다. 대화의 기록은 싣지 않는다.
    say: '화면으로 나가는 답을 따로 만들면 비밀 키를 가리는 문을 지나지 않는다. routes/_shared.ts 의 jsonResponse 를 쓴다',
    find: ({ path, text }) => (within(path, 'packages/server/src/routes/') && path !== 'packages/server/src/routes/_shared.ts'
      ? hits(text, /\bnew Response\(|\bResponse\.json\(/g) : []),
    breaks: [{ path: 'packages/server/src/routes/a.ts', text: `return Response.json(rows);` }, { path: 'packages/server/src/routes/a.ts', text: `return new Response(JSON.stringify(rows));` }],
    fine: [{ path: 'packages/server/src/routes/a.ts', text: `return jsonResponse(rows);` }],
  },
  {
    name: 'text-cut',
    say: '글을 여기서 자르면 잘린 비밀 키를 알아보지 못해 새어 나간다. @spyglass/types 의 hideAndCut 으로 가린 뒤에 자른다(목록이면 상수를 ROWS_MAX 처럼 적는다)',
    find: ({ path, text }) => (within(path, 'packages/storage/src/', 'packages/server/src/', 'packages/metrics/src/', 'packages/meta-docs/src/', 'packages/types/src/') && path !== HIDER ? hits(text, CUT) : []),
    breaks: [
      { path: 'packages/storage/src/queries/a.ts', text: `return hideSecrets(text).slice(0, NAME_MAX);` },
      { path: 'packages/server/src/hook/a.ts', text: `return cmd.slice(0, 80);` },
      { path: 'packages/server/src/hook/a.ts', text: `return text.substring(0, MAX_COMMAND_CHARS);` },
      { path: 'packages/storage/src/queries/a.ts', text: 'db.query(`SELECT substr(r.preview, 1, 200) FROM r`)' },
    ],
    fine: [
      { path: 'packages/storage/src/queries/a.ts', text: `rows.slice(0, ROWS_MAX); lines.slice(0, HEAD_LINES); id.slice(0, 8); rows.slice(0, page.limit);` },
      { path: 'packages/storage/src/queries/a.ts', text: 'substr(cwd, 1, ?) = ? AND instr(substr(system_preview, 1, 300), ?)' },
      { path: 'packages/storage/src/queries/a.ts', text: `return hideAndCut(text, NAME_MAX);` },
    ],
  },
  {
    name: 'text-hide',
    say: '비밀 키를 가리는 일을 따로 한다. 무엇이 비밀인지는 types/src/hide-secrets.ts 만 정하고, 화면은 서버가 이미 가린 글을 그대로 쓴다',
    find: ({ path, text }) => {
      if (path === HIDER || !within(path, 'packages/')) return [];
      // 맥 앱은 묶지 않은 채로 나가 types 를 부르지 못한다. 바꿀 말을 적는 한 줄만, types 의 값과 같을 때 지나친다.
      const seen = path === DESKTOP_WORDS ? text.replace(`hidden: '${HIDDEN}',`, '') : text;
      const own = hits(seen, /\[가림\]|PRIVATE KEY|\bgithub_pat_|\bpassw(?:or)?d\|/g);
      return within(path, 'packages/web/', 'packages/desktop/', 'packages/tui/') ? [...own, ...hits(text, /\b(?:hideSecrets|hideLines|hideAndCut)\(/g)] : own;
    },
    breaks: [
      { path: 'packages/server/src/a.ts', text: `const KEY = /password|token/;` },
      { path: 'packages/web/src/lib/a.ts', text: `return hideSecrets(text);` },
      { path: DESKTOP_WORDS, text: `hidden: '[가림]',\nreturn text.replace(KEY, '[가림]');` },
      { path: 'packages/desktop/src/main/tray.js', text: `hidden: '[가림]',` },
    ],
    fine: [
      { path: 'packages/storage/src/queries/a.ts', text: `return hideSecrets(text);` },
      { path: DESKTOP_WORDS, text: `hidden: '[가림]',` },
    ],
  },
  {
    name: 'talk-state',
    say: '대화의 보일 상태를 여기서 다시 정하면 화면마다 말이 달라진다. storage/src/queries/now.ts 의 shownStates 가 정한 것을 받아 쓴다',
    find: ({ path, text }) => {
      if (within(path, 'packages/storage/src/', 'packages/server/src/')) {
        return path === STATE ? [] : hits(text, /\blistSessionStates\(|\.state\s*[!=]==\s*'(?:silent|resting)'|\.last\s*[!=]==\s*'(?:waiting|resting|running)'/g);
      }
      return within(path, 'packages/web/src/') ? hits(text, /\blive_state\s*(?:\|\||\?\?|[!=]==?)|\bended_at\s*(?:\?(?![.:])|[!=]==?)/g) : [];
    },
    breaks: [
      { path: 'packages/storage/src/queries/a.ts', text: `const over = s.state === 'silent';` },
      { path: 'packages/server/src/routes/a.ts', text: `listSessionStates(db, { now }).filter((s) => s.state !== 'ended');` },
      { path: 'packages/web/src/features/a/a.ts', text: `const live = s.ended_at == null;` },
    ],
    fine: [
      { path: STATE, text: `if (s.state === 'resting') {}` },
      { path: 'packages/server/src/domain/a.ts', text: `if (shown.state === 'waiting') {}` },
      { path: 'packages/web/src/schema/a.ts', text: `interface S { ended_at?: number; live_state?: string }` },
    ],
  },
  {
    name: 'read-in-render',
    say: '숨긴 화면의 요소는 떼어져 있어, 그리는 중에 ref 의 요소를 읽으면 돌아올 때 화면이 깨진다. useBeforePaint 안에서 읽고 값은 상태로 둔다',
    // 두 칸 들여 쓴 줄이 훅과 컴포넌트의 몸이다. 화살표가 있으면 나중에 도는 일이고, useMemo 만 그리는 중에 돈다.
    find: ({ path, text }) => (within(path, 'packages/web/src/') ? hits(text, /^ {2}(?! )(?:(?!=>)[^\n])*\.current!\.|\buseMemo\(\s*\(\)\s*=>[^;]*?\.current!\./gm) : []),
    breaks: [
      { path: 'packages/web/src/features/a/A.tsx', text: `  const wide = box.current!.clientWidth > 200;` },
      { path: 'packages/web/src/features/a/A.tsx', text: `  const short = useMemo(() => size !== null && !fits(box.current!.querySelector('input')!, full), [size, full]);` },
    ],
    fine: [
      { path: 'packages/web/src/features/a/A.tsx', text: `  useBeforePaint(() => {\n    setWide(box.current!.clientWidth > 200);\n  }, []);` },
      { path: 'packages/web/src/features/a/A.tsx', text: `  const go = (): void => box.current!.focus();` },
    ],
  },
  {
    name: 'page-reload',
    say: '서버가 꺼져 있을 때 화면을 다시 부르면 빈 창이 된다. lib/reconnect.ts 의 useReconnect 를 쓴다',
    find: ({ path, text }) => (within(path, 'packages/web/src/') && path !== 'packages/web/src/lib/reconnect.ts' ? hits(text, /\blocation\s*\??\.\s*reload\b/g) : []),
    breaks: [
      { path: 'packages/web/src/features/a/A.tsx', text: `onClick={() => window.location.reload()}` },
      { path: 'packages/web/src/app/a.ts', text: `(globalThis as { location?: Location }).location?.reload();` },
    ],
    fine: [
      { path: 'packages/web/src/lib/reconnect.ts', text: `location.reload();` },
      { path: 'packages/web/src/features/a/A.tsx', text: `const { asking, ask } = useReconnect();` },
    ],
  },
  {
    name: 'late-code',
    say: '따로 받는 코드는 한 번 못 받으면 서버가 돌아와도 오지 않는다. 패널은 later, 화면은 preloadable, 그 밖은 lib/late-code.ts 의 getCode 로 받는다',
    // 모양만 빌리는 import('…').T 는 앞에 화살표도 await 도 없다.
    find: ({ path, text }) => (within(path, 'packages/web/src/') ? hits(text, /(?<!\b(?:later|preloadable|getCode)\(\(\) )=>\s*import\(|\bawait\s+import\(/g) : []),
    breaks: [
      { path: 'packages/web/src/features/a/A.tsx', text: `const A = lazy(() => import('./B'));` },
      { path: 'packages/web/src/features/a/a.ts', text: `const { run } = await import('./run');` },
    ],
    fine: [
      { path: 'packages/web/src/app/App.tsx', text: `const A = preloadable(() => import('../features/a/A').then((m) => m.A));` },
      { path: 'packages/web/src/features/a/a.ts', text: `type B = import('./types').B;` },
    ],
  },
  {
    name: 'picture-seat',
    say: '그림의 글자 자리를 테마가 따로 정하면 다른 글과 겹친다. 뼈대가 넘기는 seat(components/picture/seats.ts)에 자리를 물어 그린다',
    find: ({ path, text }) => (/^packages\/web\/src\/themes\/[^/]+\/pictures\.js$/.test(path) ? hits(text, /\.(?:fillText|strokeText|measureText)\(/g) : []),
    breaks: [{ path: 'packages/web/src/themes/clock/pictures.js', text: `g.fillText(t, x, y); const w = g.measureText(t).width;` }],
    fine: [{ path: 'packages/web/src/themes/clock/pictures.js', text: `const at = o.seat(area, held, labels, measure);` }],
  },
];
