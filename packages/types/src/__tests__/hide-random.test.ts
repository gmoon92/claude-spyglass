/**
 * hide-random.test.ts — 진짜 길이의 무작위 값을 여러 글에 넣고 얼마나 남는지 잰다. 값은 random-keys.ts 가 지어낸다.
 * 흔히 붙여 넣는 주소(random-links.ts)는 거꾸로 한 글자도 바뀌지 않아야 한다.
 *
 * 온전한 값은 여덟 글자도 남지 않는다. 가운데에서 잘린 값은 앞이 조금 남을 수 있고, 얼마까지인지가 PIECES 다.
 * 가리지 못하는 글은 STILL_SHOWN 에 적는다. 거기서 떨어지면 좋아진 것이니 표에서 지운다.
 * 서버의 모든 주소와 복사하는 글까지 도는 것은 scripts/hide-check 를 손으로 부른다.
 */
import { describe, expect, it } from 'bun:test';
import { hideFields } from '../hide-fields';
import { hideSecrets } from '../hide-secrets';
import { isWhole, KINDS, longestLeft, make } from './random-keys';
import { LINK_KINDS, makeLinks } from './random-links';

const COUNT = 60;
const json = JSON.stringify;

/** 온전한 값을 둘러싼 글. */
const AROUND: Record<string, (text: string) => string> = {
  '그대로': (t) => t,
  '문장 안': (t) => `설정을 고쳤다.\n이 값으로 해 줘: ${t}\n되면 알려 줘`,
  '명령 안': (t) => `cd /work/shop && ${t} && ls -la`,
  '조사가 붙음': (t) => `${t}을 쓴다`,
  '다른 나라 글이 붙음': (t) => `${t}。次を見る`,
  '터미널 색': (t) => `\u001b[32m${t}\u001b[0m`,
  '`글`': (t) => `\`${t}\`을 쓴다`,
  '**글**': (t) => `**${t}**을 쓴다`,
  '__글': (t) => `앞 __${t} 뒤`,
  '목록과 인용': (t) => `- ${t}\n> ${t}\n1. ${t}`,
  '표': (t) => `| ${t} | 메모 |`,
  '줄 번호': (t) => `     1→첫 줄\n     2→${t}\n     3→끝`,
  'diff': (t) => `@@ -1 +1 @@\n-old\n+${t}\n ctx`,
  'grep 줄': (t) => `src/a.env:12:${t}`,
  '줄 바꿈이 글자': (t) => `앞\\n${t}\\n뒤`,
  '두 번 담은 JSON': (t) => json(json({ out: t })),
};
/** 잘린 자리 바로 뒤에 오는 글. */
const AFTER_CUT = ['', '…', '"}', '\\"}"', '\n다음 줄', '\\n다음', ' 다음', '을 본다', '</stdout>', '\n\n... [1234 characters truncated] ...\n'];

/** 가운데에서 잘리고 뒤에 글이 이어질 때 지금 남는 글자 수. 늘면 떨어진다. 줄면 표도 줄인다. 기본 씨앗의 값이라 RANDOM_SEED 를 바꾸면 조금 넘을 수 있다. */
const PIECES: Record<string, number> = {
  // 표시가 없으면 낱말이나 코드의 이름과 가를 수 없는 것이 남는다.
  'aws_secret_access_key': 19, 'Basic': 13, 'yaml 이름: 값': 9, 'Bearer JWT': 9, 'Bearer 무작위': 8,
};

describe.each(KINDS.map(([kind], at) => ({ kind, values: make(at, COUNT) })))('$kind', ({ kind, values }) => {
  it('온전한 값은 어떤 글 안에서도 남지 않는다', () => {
    const left = Object.entries(AROUND).filter(([, put]) =>
      values.some(({ text, secret }) => longestLeft(secret, hideSecrets(put(text))) > 0)).map(([where]) => where);
    expect(left).toEqual([]);
    const inFields = values.filter(({ text, secret }) =>
      longestLeft(secret, json(hideFields({ tool_input: { query: text }, tool_response: [{ type: 'text', text: json({ out: text }) }] }))) > 0);
    expect(inFields).toEqual([]);
  });

  it('잘린 값은 통째로 남지 않고, 남는 앞부분도 표보다 길지 않다', () => {
    let most = 0;
    const whole = new Set<string>();
    for (const [i, { text, secret }] of values.entries()) {
      const from = text.indexOf(secret);
      for (let n = 8 + (i % 5); n < secret.length; n += 5) {
        for (const after of AFTER_CUT) {
          const left = longestLeft(secret, hideSecrets(`앞 글\n${text.slice(0, from + n)}${after}`));
          if (isWhole(left, secret)) whole.add(after);
          most = Math.max(most, left);
        }
      }
    }
    expect([...whole]).toEqual([]);
    expect(most).toBeLessThanOrEqual(PIECES[kind] ?? 0);
  });
});

/** 코드의 이름에도 쓰는 머리글자(sk-learn, npm_token, hf_model, SG.value). 이름처럼 읽히는 앞 조각은 남는다. 200개에 다섯까지다. */
const ALSO_NAMES = ['sk- 옛것', 'npm_', 'hf_', 'SG.(센드그리드)'];
const HEADS = KINDS.map(([kind, group], at) => ({ kind, group, at })).filter(({ group }) => group === 'head');
it.each(HEADS)('머리글자 뒤로 다섯 자가 남지 않는다: $kind', ({ kind, at }) => {
  const left = (after: string): number => make(at, 200).filter(({ text, secret }) => {
    const from = text.indexOf(secret);
    return [5, 6, 8, 11].some((n) => hideSecrets(`앞 ${text.slice(0, from + n)}${after}`).includes(secret.slice(0, n)));
  }).length;
  for (const after of ['"}', '\n다음 줄', ' 다음', '을 본다']) expect(left(after)).toBeLessThanOrEqual(ALSO_NAMES.includes(kind) ? 5 : 0);
  for (const after of ['… 다음', '\n\n... [1234 characters truncated] ...\n', ' [truncated]\n']) expect(left(after)).toBe(0);
});

/** 이름과 값이 : 나 = 로 이어지지 않거나 모르는 이름이다. 막으면 보통 글까지 가린다. */
const STILL_SHOWN: Record<string, (value: string) => string> = {
  '말로 적은 것': (v) => `the password is ${v}`,
  '빈칸으로 나눈 것': (v) => `machine db.example.test login app password ${v}`,
  '모르는 이름': (v) => `credential=${v}`,
  '빈칸 표시처럼 적은 것': (v) => `password: <${v}>`,
  '잘린 주소에서 셸 변수처럼 생긴 비밀번호': (v) => `postgres://app:$${v.replace(/[^A-Za-z0-9]/g, 'x')} 다음`,
};
it.each(Object.entries(STILL_SHOWN))('지금은 보인다: %s', (_, put) => {
  const { secret } = make(KINDS.findIndex(([kind]) => kind === '.env 이름=값'), 3)[2]!;
  const text = put(secret);
  expect(hideSecrets(text)).toBe(text);
});

describe.each(LINK_KINDS.map((kind) => ({ kind, links: makeLinks(kind, COUNT) })))('주소는 가리지 않는다: $kind', ({ links }) => {
  it('어떤 글 안에서도 그대로다', () => {
    const broken = Object.entries(AROUND).filter(([, put]) => links.some((link) => hideSecrets(put(link)) !== put(link))).map(([where]) => where);
    expect(broken).toEqual([]);
    const input = { tool_input: { url: links[0], prompt: links.join('\n') }, tool_response: [{ type: 'text', text: json({ links }) }] };
    expect(hideFields(input)).toEqual(input);
  });

  it('가운데에서 잘려도 그대로다', () => {
    const broken = links.filter((link, i) => {
      const cut = link.slice(0, link.length - 1 - (i % 40));
      return ['', '…', '"}', '\n다음 줄', ' 다음'].some((after) => hideSecrets(`앞 글\n${cut}${after}`) !== `앞 글\n${cut}${after}`);
    });
    expect(broken).toEqual([]);
  });
});
