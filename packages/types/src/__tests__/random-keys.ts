/**
 * random-keys.ts — 진짜 길이의 무작위 비밀번호와 키를 지어낸다. 씨앗이 같으면 값도 같다. 진짜 값은 하나도 없다.
 *
 * 쓰는 곳: hide-random.test.ts(가리는 함수), scripts/hide-check(서버의 모든 주소와 복사하는 글).
 * 종류를 더할 때는 MORE_HEADS 의 끝에 둔다. 씨앗이 차례로 정해져 가운데에 넣으면 뒤의 값이 모두 바뀐다.
 */
export const SEED = Number(process.env.RANDOM_SEED ?? 20270102);

/** secret 은 답에 남으면 안 되는 부분, text 는 그것이 든 글이다. */
export interface Made { kind: string; group: 'head' | 'named'; secret: string; text: string }
type Rand = () => number;
type Maker = (r: Rand, i: number) => { secret: string; text?: string };

export function rng(seed: number): Rand {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const DIGIT = '0123456789';
export const WORD = `${UPPER}abcdefghijklmnopqrstuvwxyz${DIGIT}`, HEX = `${DIGIT}abcdef`;
export const URL64 = `${WORD}-_`;
const BASE64 = `${WORD}+/`, DOTTED = `${URL64}.`, AWS_ID = `${UPPER}234567`;

export const chars = (r: Rand, set: string, n: number): string => Array.from({ length: n }, () => set[Math.floor(r() * set.length)]).join('');
const between = (r: Rand, a: number, b: number): number => a + Math.floor(r() * (b - a + 1));
const pick = <T>(list: readonly T[], i: number): T => list[i % list.length]!;
/** 첫 글자가 기호면 명령의 선택이나 경로로 읽힌다. 진짜 값도 거의 영숫자로 시작한다. */
const long = (r: Rand, set: string, a: number, b: number): string => chars(r, WORD, 1) + chars(r, set, between(r, a, b) - 1);
const jwt = (r: Rand): string => `${chars(r, URL64, 36)}.${chars(r, URL64, between(r, 80, 160))}.${chars(r, URL64, 43)}`;

/** 머리글자 뒤에 몸이 오는 키. */
const head = (start: string, body: (r: Rand) => string): Maker => (r) => {
  const secret = body(r);
  return { secret, text: start + secret };
};
/** 가운데에 늘 같은 글자가 든 키. */
const openAi = (n: number) => (r: Rand): string => `${chars(r, URL64, n)}T3BlbkFJ${chars(r, URL64, n)}`;
const anthropic = (r: Rand): string => `${chars(r, URL64, 93)}AA`;

const HEADS: Record<string, Maker> = {
  'sk-ant-api03': head('sk-ant-api03-', anthropic),
  'sk-ant-oat01': head('sk-ant-oat01-', anthropic),
  'sk-ant-admin01': head('sk-ant-admin01-', anthropic),
  'sk-proj': head('sk-proj-', openAi(74)),
  'sk-svcacct': head('sk-svcacct-', openAi(74)),
  'sk-admin': head('sk-admin-', openAi(74)),
  'sk-or-v1': head('sk-or-v1-', (r) => chars(r, HEX, 64)),
  'sk- 옛것': head('sk-', (r) => `${chars(r, WORD, 20)}T3BlbkFJ${chars(r, WORD, 20)}`),
  ...Object.fromEntries(['ghp', 'gho', 'ghu', 'ghs', 'ghr'].map((h) => [h, head(`${h}_`, (r) => chars(r, WORD, 36))])),
  'github_pat': head('github_pat_', (r) => `${chars(r, WORD, 22)}_${chars(r, WORD, 59)}`),
  'xoxb': head('xoxb-', (r) => `${chars(r, DIGIT, 12)}-${chars(r, DIGIT, 13)}-${chars(r, WORD, 24)}`),
  'xoxp': head('xoxp-', (r) => `${chars(r, DIGIT, 12)}-${chars(r, DIGIT, 12)}-${chars(r, DIGIT, 13)}-${chars(r, HEX, 32)}`),
  'xoxe': head('xoxe-', (r) => `1-${chars(r, WORD, 147)}`),
  'AKIA': head('AKIA', (r) => chars(r, AWS_ID, 16)),
  'ASIA': head('ASIA', (r) => chars(r, AWS_ID, 16)),
};

const NAMES = ['password', 'DB_PASSWORD', 'SECRET_KEY', 'api_key', 'ACCESS_TOKEN', 'clientSecret', 'X_API_KEY', 'passphrase'];
const SETS = [URL64, DOTTED, WORD, `${BASE64}=`, HEX, `${WORD}-_.~!#%^*`];
const named = (say: (name: string, value: string) => string): Maker => (r, i) => {
  const secret = long(r, pick(SETS, i), 40, 200);
  return { secret, text: say(pick(NAMES, i >> 1), secret) };
};
/** 값을 정해진 글 가운데 하나에 넣는다. */
const inOne = (sets: string[], a: number, b: number, ways: ((value: string) => string)[]): Maker => (r, i) => {
  const secret = long(r, pick(sets, i), a, b);
  return { secret, text: pick(ways, i)(secret) };
};
const address = (scheme: string) => (v: string): string => `${scheme}://app:${v}@db.example.test:5432/shop`;

const NAMED: Record<string, Maker> = {
  '.env 이름=값': named((n, v) => `${n}=${v}`),
  'export 이름="값"': named((n, v) => `export ${n}="${v}"`),
  'yaml 이름: 값': named((n, v) => `${n}: ${v}`),
  "코드 이름 = '값'": named((n, v) => `const ${n} = '${v}'`),
  'JSON 이름:값': named((n, v) => `{"${n}":"${v}","host":"db"}`),
  '이름=JWT': (r, i) => {
    const secret = jwt(r);
    return { secret, text: `${pick(NAMES, i)}=${secret}` };
  },
  'aws_secret_access_key': head('aws_secret_access_key = ', (r) => chars(r, BASE64, 40)),
  'Bearer 무작위': inOne([URL64, DOTTED, WORD, HEX], 20, 160, [(v) => `curl -H "Authorization: Bearer ${v}" https://api.example.test`]),
  'Bearer JWT': head('Bearer ', jwt),
  'Basic': (r) => {
    const secret = chars(r, BASE64, between(r, 24, 90));
    return { secret, text: `Authorization: Basic ${secret}==` };
  },
  'x-api-key 머리말': inOne([URL64, DOTTED, WORD, HEX], 32, 100, [(v) => `-H 'x-api-key: ${v}'`]),
  '주소의 비밀번호': inOne([URL64, DOTTED, WORD, `${WORD}-_.~!%*$`], 12, 80, ['postgres', 'mysql', 'redis', 'https', 'amqp', 'mongodb+srv'].map(address)),
  '--password 값': inOne([URL64, DOTTED, WORD], 16, 120, [
    (v) => `tool --password ${v} --host db`, (v) => `tool --password=${v}`, (v) => `tool --api-key "${v}"`, (v) => `tool --token '${v}'`,
  ]),
  'curl -u': inOne([URL64, DOTTED, WORD], 16, 120, [(v) => `curl -s -u admin:${v} https://api.example.test`]),
  'mysql -p, sshpass -p': inOne([URL64, WORD], 12, 60, [
    (v) => `mysql -u root -p${v} shop`, (v) => `sshpass -p ${v} ssh a@b`, (v) => `redis-cli -h db -a ${v} ping`,
  ]),
};

const MORE_HEADS: Record<string, Maker> = {
  'xapp(슬랙 앱)': head('xapp-1-', (r) => `A${chars(r, UPPER + DIGIT, 10)}-${chars(r, DIGIT, 13)}-${chars(r, HEX, 64)}`),
  'glpat(깃랩)': head('glpat-', (r) => chars(r, URL64, 20)),
  'AIza(구글)': head('AIza', (r) => chars(r, URL64, 35)),
  'GOCSPX(구글)': head('GOCSPX-', (r) => chars(r, URL64, 28)),
  'ya29(구글)': head('ya29.', (r) => `a0${chars(r, URL64, 160)}`),
  'npm_': head('npm_', (r) => chars(r, WORD, 36)),
  'hf_': head('hf_', (r) => chars(r, WORD, 34)),
  'sk_live_(스트라이프)': head('sk_live_', (r) => chars(r, WORD, 24)),
  'SG.(센드그리드)': head('SG.', (r) => `${chars(r, URL64, 22)}.${chars(r, URL64, 43)}`),
  // 앞의 eyJ 덩이는 어떻게 서명했는지일 뿐이라 남아도 된다.
  '이름 없는 JWT': (r) => {
    const [start, body, sign] = jwt(r).split('.');
    const secret = `${body}.${sign}`;
    return { secret, text: `eyJ${start}.eyJ${secret}` };
  },
  'sk_test_': head('sk_test_', (r) => chars(r, WORD, 24)),
  'rk_live_': head('rk_live_', (r) => chars(r, WORD, 24)),
};

const inGroup = (group: Made['group'], makers: Record<string, Maker>): [string, Made['group'], Maker][] =>
  Object.entries(makers).map(([kind, maker]) => [kind, group, maker]);
export const KINDS = [...inGroup('head', HEADS), ...inGroup('named', NAMED), ...inGroup('head', MORE_HEADS)];

/** 한 종류의 값 n 개. 종류마다 씨앗이 달라 하나만 다시 만들어도 같은 값이 나온다. */
export function make(at: number, n: number): Made[] {
  const [kind, group, maker] = KINDS[at]!;
  const r = rng(SEED + at * 7919);
  return Array.from({ length: n }, (_, i) => {
    const { secret, text = secret } = maker(r, i);
    return { kind, group, secret, text };
  });
}

/** 이보다 짧게 남은 것은 우연히 같은 글자와 가를 수 없어 세지 않는다. */
export const GRAM = 8;
/** 답에 가장 길게 이어져 남은 글자의 수. 여덟 글자가 안 되면 0. */
export function longestLeft(secret: string, answer: string): number {
  let most = 0;
  for (let i = 0; i + Math.max(GRAM, most + 1) <= secret.length; i++) {
    let n = Math.max(GRAM, most + 1);
    if (!answer.includes(secret.slice(i, i + n))) continue;
    while (i + n < secret.length && answer.includes(secret.slice(i, i + n + 1))) n++;
    most = n;
  }
  return most;
}
/** 값의 9할이 넘게 이어져 남았으면 통째로 보이는 것이다. */
export const isWhole = (left: number, secret: string): boolean => left >= secret.length * 0.9;
