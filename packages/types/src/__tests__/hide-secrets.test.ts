/** hide-secrets.test.ts — 값만 가리고 나머지는 글자까지 그대로인지. 모두 지어낸 값이다. */
import { describe, expect, it } from 'bun:test';
import { hideAndCut, hideLines, hideSecrets } from '../hide-secrets';

const H = '[가림]';
const KEY = 'Ab12'.repeat(8);

describe('가린다', () => {
  it.each([
    // 이름이 붙은 값
    ['DB_PASSWORD=made-up-1', `DB_PASSWORD=${H}`],
    ['export GITHUB_TOKEN=abcdef && run', `export GITHUB_TOKEN=${H} && run`],
    ['{"password": "made up one", "user": "kim"}', `{"password": "${H}", "user": "kim"}`],
    [String.raw`{\"apiKey\":\"made-up\",\"n\":1}`, String.raw`{\"apiKey\":\"${H}\",\"n\":1}`],
    [String.raw`{"password": "a\"b", "n": 1}`, `{"password": "${H}", "n": 1}`],
    ["clientSecret: 'made-up'", `clientSecret: '${H}'`],
    ['db:\n  password: letmein\n  port: 3306', `db:\n  password: ${H}\n  port: 3306`],
    ['passwd = made-up-1', `passwd = ${H}`],
    ['password: 123456', `password: ${H}`],
    ['api key: made-up-77', `api key: ${H}`],
    ['https://a.test/?access_token=made-up&page=2', `https://a.test/?access_token=${H}&page=2`],
    ['{"token": "cut-in-the-mid', `{"token": "${H}`],
    // 머리말
    ['Authorization: Basic bWFkZTp1cA==', `Authorization: Basic ${H}`],
    ['curl -H "Authorization: Bearer made.up.1234"', `curl -H "Authorization: Bearer ${H}"`],
    ['{"authorization":"made-up-1234"}', `{"authorization":"${H}"}`],
    // 머리글자로 아는 키
    [`key is sk-ant-api03-${KEY}.`, `key is ${H}.`],
    [`sk-${KEY}`, H],
    [`ghp_${KEY} github_pat_${KEY} xoxb-12-${KEY}`, `${H} ${H} ${H}`],
    ['AKIAABCDEFGHIJKLMNOP', H],
    // 주소
    ['postgres://kim:made-up@db.test:5432/shop', `postgres://kim:${H}@db.test:5432/shop`],
    ['redis://:p@ss@db.test', `redis://:${H}@db.test`],
    // 명령의 선택
    ['tool --password letmein --quiet', `tool --password ${H} --quiet`],
    ["tool --api-key='made-up' x", `tool --api-key='${H}' x`],
    ['mysql -h db.test -u kim -pmadeup shop', `mysql -h db.test -u kim -p${H} shop`],
    ['sshpass -p madeup ssh kim@a.test', `sshpass -p ${H} ssh kim@a.test`],
    ['curl -s -u kim:madeup https://a.test', `curl -s -u kim:${H} https://a.test`],
    ['redis-cli -h a.test -a madeup ping', `redis-cli -h a.test -a ${H} ping`],
    // 덩이
    [`-----BEGIN RSA PRIVATE KEY-----\n${KEY}\n${KEY}\n-----END RSA PRIVATE KEY-----\nend`, `-----BEGIN RSA PRIVATE KEY-----${H}-----END RSA PRIVATE KEY-----\nend`],
    [`-----BEGIN PRIVATE KEY-----\\n${KEY}\\nAb1`, `-----BEGIN PRIVATE KEY-----${H}`],
  ])('%s', (text, hidden) => {
    expect(hideSecrets(text)).toBe(hidden);
    expect(hideSecrets(hidden)).toBe(hidden);
  });

  describe('어디에서 잘려도 남기지 않는다', () => {
    const VALUE = 'mAde-Up-77x';
    it.each([
      ['echo sk-ant-api03-', KEY], ['echo sk-proj-', KEY], ['echo sk-', KEY], ['echo ghp_', KEY], ['echo github_pat_', KEY], ['echo xoxb-', KEY],
      ['DB_PASSWORD=', VALUE], ['{"password": "', VALUE], [String.raw`{\"apiKey\":\"`, VALUE], ['password: ', VALUE], ['passwd = ', VALUE], ['password:', VALUE], ['https://a.test/?access_token=', VALUE],
      ['Authorization: Basic ', 'B3WFkZTp1cA=='], ['curl -H "Authorization: Bearer ', VALUE], ['Bearer ', VALUE], ['{"authorization":"', VALUE],
      ['postgres://kim:', VALUE], ['redis://:', VALUE], ['tool --password ', VALUE], ["tool --api-key='", VALUE],
      ['mysql -u kim -p', VALUE], ['sshpass -p ', VALUE], ['curl -u kim:', VALUE], ['redis-cli -a ', VALUE],
      ['-----BEGIN PRIVATE KEY-----\n', `${KEY}\n${KEY}\nAb1Ab1\n-----END`], ['-----BEGIN PRIVATE KEY-----\\n', `${KEY}\\n${KEY}`],
    ])('%s', (head, secret) => {
      for (const mark of ['', '…', '...', ')', '…)']) {
        // 첫 글자가 소문자 하나면 낱말과 가릴 수 없어 둘째부터 본다.
        for (let n = 2; n <= secret.length; n++) {
          const out = hideSecrets(head + secret.slice(0, n) + mark);
          expect(out).toContain(H);
          expect(out).not.toContain(secret.slice(0, 2));
        }
      }
    });

    it('머리가 넉 자인 키는 두 글자부터', () => {
      for (let n = 6; n <= 20; n++) expect(hideSecrets(`echo ${'AKIAABCDEFGHIJKLMNOP'.slice(0, n)}`)).toBe(`echo ${H}`);
    });
  });
});

describe('가운데에서 잘리고 뒤에 글이 이어진 키', () => {
  const AFTER = ['"}', '\\"}"', '\n다음 줄', ' 다음', '을 본다', '</out>'];
  const MARKS = ['… 다음', '…\n다음 줄', '\n\n... [1234 characters truncated] ...\n\n다음', '\\n\\n... [12 characters truncated] ...', ' [truncated] 다음', '\n[Output truncated]\n다음'];

  it.each(['AKIA', 'ASIA', 'glpat-', 'GOCSPX-', 'ya29.', 'AIza', 'sk_live_', 'sk_test_', 'rk_live_', 'xapp-1-'])('머리글자 뒤가 다섯 자면 가린다: %s', (head) => {
    for (const piece of ['QWMZB', 'QW3ZB7T']) for (const after of [...AFTER, ...MARKS]) expect(hideSecrets(`앞 ${head}${piece}${after}`)).toBe(`앞 ${H}${after}`);
  });

  it.each(['sk-', 'npm_', 'hf_', 'SG.'])('이름에도 쓰는 머리글자는 이름처럼 읽히지 않을 때 가린다: %s', (head) => {
    for (const piece of ['qW3zB', 'kQzRt', 'b7Kx2mPq']) for (const after of [...AFTER, ...MARKS]) expect(hideSecrets(`앞 ${head}${piece}${after}`)).toBe(`앞 ${H}${after}`);
  });

  it.each(['Bearer ', 'Authorization: Basic ', 'password: ', 'x-api-key: ', 'aws_secret_access_key = '])('잘렸다는 표시가 있으면 낱말처럼 읽혀도 가린다: %s', (head) => {
    // 값에 바로 붙은 「…」는 함께 가려질 때가 있다.
    for (const after of MARKS) expect(hideSecrets(`앞\n${head}mAdeUpqZ${after}`).replace(`${H}…`, H)).toBe(`앞\n${head}${H}${after.replace(/^…/, '')}`);
  });

  it('표시가 있으면 한 낱말이나 숫자뿐이어도 가린다', () => {
    for (const after of MARKS) for (const [head, value] of [['Bearer ', 'qomadefup'], ['Authorization: Basic ', 'Qomadeup'], ['ACCESS_TOKEN=', '10203040']]) expect(hideSecrets(`앞\n${head}${value}${after}`)).not.toContain(value!);
  });

  it.each(['Bearer ', 'Authorization: Basic ', 'password: ', 'x-api-key: ', 'aws_secret_access_key = '])('표시가 없어도 낱말로 읽히지 않으면 가린다: %s', (head) => {
    for (const after of ['"}', '\\"}"', '\\n다음', ' 다음']) expect(hideSecrets(`앞\n${head}gLMzAlOgAsMIsmqK${after}`)).toBe(`앞\n${head}${H}${after}`);
  });

  const CUT_HEADS = ['AIzaQw7Er5Ty', 'AKIAQW7ER5TY', 'ASIAQW7ER5TY'];
  /** 지어낸 base64. 진짜처럼 대소문자와 숫자가 섞이고 「/」와 「+」가 든다. */
  const blob = (size: number, seed: number): string => Buffer.from(Uint8Array.from({ length: size }, (_, i) => (i * i * 31 + i * seed + (i >> 3) * 17) % 256)).toString('base64').replace(/=+$/, '');

  it.each(CUT_HEADS)('긴 base64 덩이 가운데에 우연히 온 머리글자는 그대로 둔다: %s', (key) => {
    for (const [before, after] of [['/', '/'], ['+', '+'], ['/', '+'], ['+', '/']]) {
      for (const text of [
        `${blob(60, 7)}${before}${key}${after}${blob(60, 11)}`, `data:image/png;base64,${blob(90, 5)}${before}${key}${after}${blob(300, 3)}`,
        `{"data":"${blob(60, 13)}${before}${key}"}`, `{"data":"iVBO${before}${key}${after}${blob(90, 9)}"}`,
      ]) expect(hideSecrets(text)).toBe(text);
    }
  });

  it.each(CUT_HEADS)('보통 자리의 잘린 키는 가린다: %s', (key) => {
    for (const [head, tail] of [
      ['https://api.example.com/v1/maps?key=', ' 를 연다'], ['https://api.example.com/v1/', '/list 를'], ['files/', '/b.txt'], ['{"k":"', '","n":1}'], ['GOOGLE=', '\nB=1'], ["'", "' 다"], ["'a'+", "+'b'"], ['a+"', '"+b'],
      ['/Users/kim/work/Projects/private/mapservice/packages/server/config/', '/b'], ['x '.repeat(50), ' y'],
    ]) expect(hideSecrets(`${head}${key}${tail}`)).toBe(`${head}${H}${tail}`);
  });

  it('대문자와 밑줄로 된 값도 설정에 적힌 것이면 가린다', () => {
    for (const text of ['API_KEY=QWZB_TKXR_MNPV', '{"secret": "QWZB_TKXR_MNPV"}', 'password: QWZB_TKXR_MNPV\nport: 1', 'token = "QWZB_TKXR_MNPV"']) expect(hideSecrets(text)).not.toContain('QWZB');
  });

  it('이름 붙은 값 안에 잘린 키처럼 생긴 조각이 있어도 값을 통째로 가린다', () => {
    for (const inner of ['glpat-QW3ZB7T', 'AKIAQW3ZB', 'sk-qW3zB', 'Bearer mAdeUpqZxW', 'npm_qW3zB']) {
      expect(hideSecrets(`{"password": "one ${inner} two", "n": 1}`)).toBe(`{"password": "${H}", "n": 1}`);
      expect(hideSecrets(`secret = 'one ${inner} two' 를`)).toBe(`secret = '${H}' 를`);
      if (!inner.startsWith('Bearer')) expect(hideSecrets(`"Authorization": "${inner}[qwzbtkxrmnpv를`)).not.toContain('qwzb');
      // 표의 칸에 담겨 닫는 따옴표 뒤에 한글이 붙은 것
      expect(hideSecrets(`\`"token": "${inner}"를\` | \`src/app/start-up.ts\` 가`)).not.toContain(inner.slice(-5));
    }
  });

  it.each([
    'sk-learn 을 쓴다', 'sk-circle12 { top: 0 }', '.sk-fading-circle .sk-circle3 {', 'lang="sk-SK"', '.sk-line--sm .sk-block--inline {', "['sk-or-v1-', 'sk-proj-', 'sk-admin-']", '`sk-sample-not-real-…` 처럼 적는다', 'npm_config_registry=x', 'value: "npm_xxxxxxxxxxxxxxxxxxxx" 로 적는다', 'npm_package_version 과 npm_token 을 본다', 'hf_hub_download(repo)', 'hf_gpt2 와 hf_model3 을 쓴다', 'SG.value, SG.getItem(x)', 'ASIAPACIFIC 지역', 'ASIAN 과 ASIA2024 를 본다', 'AKIA 로 시작한다',
    'exports.adjustTokenSVGAttrs = adjustTokenSVGAttrs;', 'Bearer authentication… 을 본다', 'SG.userId 와 SG.isOn 을 본다', 'token: MAX_RETRY_COUNT, next', 'secret: DEFAULT_SESSION_SECRET_NAME }', 'Authorization: PROXY_AUTH_HEADER, x', 'sk-work-tree 와 sk-back-trace 를 쓴다', 'token: 12345 까지', 'token: parseJSONToken, secret: readXMLSecret }', 'password: getURLParams }', 'Bearer userAccessToken 을', 'const token = innerHTMLToken;', 'token: refreshing the page [see below]', 'login({ token: authStore.currentUserID })', 'const token = [...list];', 'secret: string, ...rest',
  ])('이름과 코드는 그대로 둔다: %s', (text) => {
    for (const whole of [text, `앞\n${text}\n뒤`, JSON.stringify({ out: text })]) expect(hideSecrets(whole)).toBe(whole);
  });
});

describe('글로 담긴 JSON 에서 칸의 이름을 보고 가린다', () => {
  const SHAPES: Array<[string, (v: string) => object]> = [
    ['쌍', (v) => [{ name: 'password', value: v }]], ['사이에 칸이 낀 쌍', (v) => [{ key: 'api_key', type: 'textbox', ref: 3, value: v }]], ['차례가 바뀐 쌍', (v) => [{ value: v, type: 'a', name: 'password' }]],
    ['목록', (v) => ({ password: [v, `${v}2`] })], ['비밀 이름 아래의 value', (v) => ({ secret: { id: 3, kind: 'x', value: v } })],
    ['머리말의 낱말', (v) => ({ Authorization: v })], ['Bearer 뒤의 낱말', (v) => ({ headers: { Authorization: `Bearer ${v}` } })], ['이름과 값', (v) => ({ db: { DB_PASSWORD: v } })],
  ];
  // 따옴표와 괄호, 줄 바꿈이 든 값도 끝까지 가려야 한다.
  it.each(SHAPES)('%s', (_name, make) => {
    for (const value of ['hunterhunter', 'mAde77Up88x', 'correct horse battery', 'ab1"cd2\\ef3"gh4', 'x1]y2{z3}', 'line1\nhunterhunter']) {
      for (const text of [JSON.stringify(make(value)), JSON.stringify(make(value), null, 2), JSON.stringify({ note: JSON.stringify(make(value)) })]) {
        const hidden = hideSecrets(text);
        expect(hidden).toContain(H);
        for (const piece of value.match(/[a-zA-Z0-9]{3,}/g) ?? []) expect(hidden).not.toContain(piece);
        expect(() => JSON.parse(hidden)).not.toThrow();
      }
    }
  });

  it('가운데서 잘려도 가린다', () => {
    for (const head of ['{"password":["', '{"password":["a","', '{"name":"password","value":"', '{"authorization":"', '{"secret":{"value":"']) {
      for (let n = 2; n <= 12; n++) for (const mark of ['', '…', '\\']) expect(hideSecrets(head + 'hunterhunter'.slice(0, n) + mark)).not.toContain('hu');
    }
  });

  it('잘린 글이 다른 글에 담겨 있어도 가리고, 바깥 글은 그대로 읽힌다', () => {
    for (const head of ['{"password":["', '{"password":["a","', '[{"name":"password","value":"', '{"api_key":"', '{"headers":{"Authorization":"Bearer ']) {
      for (const cut of ['hunterh', 'hunterhunter', 'hunterhunter…', 'hunterhunter\\']) {
        for (const note of [head + cut, JSON.stringify({ input: head + cut })]) {
          const row = { note, keep: 'stays' };
          for (const text of [JSON.stringify(row), JSON.stringify(row, null, 2), JSON.stringify([row, row])]) {
            const hidden = hideSecrets(text);
            expect(hidden).not.toContain('hunter');
            expect(JSON.stringify(JSON.parse(hidden)).split('stays')).toHaveLength(text.split('stays').length);
          }
        }
      }
    }
  });

  it('수는 글로 바꾼다. 토큰의 수는 그대로다', () => {
    expect(hideSecrets('{"password":731846201,"n":1}')).toBe(`{"password":"${H}","n":1}`);
    expect(hideSecrets('{"token":731846201}')).toBe('{"token":731846201}');
  });

  it('비밀이 아닌 이름, 자리만 잡은 값, 안내 글은 그대로다. 안내 글에 든 키는 가린다', () => {
    for (const body of [{ name: 'limit', value: 'password' }, { max_tokens: ['a'], tokens_source: 'hook' }, { Authorization: 'Bearer $TOKEN' }, { name: 'token', value: 'string' }, { secret: { id: 3 } }]) {
      expect(hideSecrets(JSON.stringify(body))).toBe(JSON.stringify(body));
    }
    expect(hideSecrets(`{"password":"배포용 ghp_${KEY}"}`)).toBe(`{"password":"배포용 ${H}"}`);
  });
});

describe('그대로 둔다', () => {
  it.each([
    '/Users/kim/work/secret-notes/token.ts:12',
    '/etc/passwd:12:root:x:0:0',
    'commit 49098d8313cbf0aa11bb22cc33dd44ee55ff6677',
    'session 0190f3c2-7b1e-7c11-9a55-0c2d4e6f8a10',
    '{"tokens_input": 1234, "tokens_output": 56, "token_count": 7, "token": 12}',
    'max_tokens=4096 max-token: 200k tokens: 3',
    'tokenizer: "cl100k"',
    'password: string;\n  token: string | null',
    'const token = await readToken();',
    'login(user, password=password, token=self.token)',
    '{ password: form.password, apiKey }',
    'if (token === other) return secret == null',
    'TOKEN="$GITHUB_TOKEN" PASSWORD=${DB_PASSWORD} SECRET=$(cat key)',
    'Authorization: Bearer $TOKEN',
    'the bearer authentication scheme',
    'tool --token-file ./key.txt --password-stdin',
    'use the --token option',
    '{"token": "토큰", "password": "비밀번호를 적으세요"}',
    'task-list, disk-usage, sk-learn, risk-free',
    'http://127.0.0.1:45399/a@b',
    'mail kim@example.test',
    'mysql -h db.test -p shop',
    'grep -rn "secret" src | head',
    '비밀 토큰을 어디에 두나요?',
    // 글의 끝에 왔지만 잘린 키가 아닌 것
    'pip install sk-learn',
    'http://127.0.0.1:45399',
    'http://localhost:3000…',
    'use bearer authentication',
    'Agent(Explain Bearer authentication)',
    'Agent(pip install sk-learn)',
    '(http://localhost:3000)',
    '{"authorization":"Bearer',
    '/etc/passwd:12',
    'a token',
  ])('%s', (text) => expect(hideSecrets(text)).toBe(text));
});

it('긴 글에서 오래 걸리지 않는다', () => {
  const shapes = ['token'.repeat(40_000), 'password '.repeat(20_000), '://a'.repeat(50_000), 'mysql '.repeat(30_000), 'mysql \\\n'.repeat(30_000), `curl ${'\\'.repeat(200_000)}`, 'curl -u '.repeat(25_000), '\\'.repeat(200_000) + 'token', '-----BEGIN PRIVATE KEY-----'.repeat(7_000), `| token | ${'a'.repeat(20_000)}#1 |\n`.repeat(4), `비밀번호: ${'a'.repeat(20_000)}1b\n`.repeat(4), 'secret="'.repeat(25_000), 'sk-'.repeat(60_000), 'bearer '.repeat(28_000), '--a-'.repeat(50_000),
    `${'aB1'.repeat(21)}\\n`.repeat(4_000), `-----BEGIN PRIVATE KEY-----${'1 '.repeat(100_000)}!`, `${'aB1'.repeat(20)} ${'1 '.repeat(100_000)}!`, 'Proc-Type: '.repeat(20_000)];
  for (const text of shapes) {
    const from = performance.now();
    hideSecrets(text);
    expect({ text: text.slice(0, 12), slow: performance.now() - from > 1_000 }).toEqual({ text: text.slice(0, 12), slow: false });
  }
});

describe('여러 줄에 걸친 키를 글 하나로 볼 때', () => {
  const LINE = 'Zb2'.repeat(30).slice(0, 64);
  const PEM = ['-----BEGIN PRIVATE KEY-----', LINE, LINE, LINE, LINE.slice(0, 30), '-----END PRIVATE KEY-----'];
  const FORMS: Array<[how: string, lines: string[], between?: string]> = [
    ['그대로', PEM], ['줄 바꿈이 글자', PEM, '\\n'], ['줄 번호', PEM.map((l, i) => `     ${i + 1}\t${l}`)], ['줄 번호와 화살', PEM.map((l, i) => `     ${i + 1}→${l}`)],
    ['한 줄로 이은 것', PEM.map((l, i) => `${i + 1} ${l}`), ' '], ['더한 줄', PEM.map((l) => `+${l}`)], ['주석', PEM.map((l) => `# ${l}`)], ['코드에 적은 것', PEM.map((l) => `  "${l}\\n" +`)],
    ['암호를 건 것', [PEM[0]!, 'Proc-Type: 4,ENCRYPTED', 'DEK-Info: AES-128-CBC,0A1B2C3D', '', ...PEM.slice(1)]],
  ];
  const WRAPS: Array<[how: string, wrap: (text: string) => string]> = [
    ['글', (text) => text], ['JSON', (text) => JSON.stringify({ a: { command: text }, b: 1 })], ['JSON 안의 JSON', (text) => JSON.stringify({ a: JSON.stringify({ c: text }) })],
    ['줄의 목록', (text) => JSON.stringify({ lines: text.split('\n').map((l) => ` ${l}`) })],
  ];
  const left = (text: string): boolean => /(?:Zb2){2}/.test(hideSecrets(text));

  it.each(FORMS)('%s: 끝이 어디서 잘려도, 앞의 줄이 잘려 나가도 몸이 남지 않는다', (_how, lines, between = '\n') => {
    const text = lines.join(between);
    for (const [how, wrap] of WRAPS) {
      for (let n = 1; n <= text.length; n++) expect({ how, n, left: left(wrap(text.slice(0, n))) }).toEqual({ how, n, left: false });
      for (let from = 1; from < lines.length - 1; from++) expect({ how, from, left: left(wrap(lines.slice(from).join(between))) }).toEqual({ how, from, left: false });
    }
  });

  it('JSON 에 담긴 글은 가린 뒤에도 풀리고, 다음 칸의 이름과 값은 그대로 알아본다', () => {
    const json = JSON.stringify({ text: PEM.slice(0, 2).join('\n'), password: 'made-up-1', done: true });
    expect(JSON.parse(hideSecrets(json))).toEqual({ text: `${PEM[0]}${H}`, password: H, done: true });
  });

  it('JSON 에 담긴 글의 줄 첫머리에 온 키도 가린다', () => {
    for (const secret of [`sk-ant-api03-${KEY}`, `ghp_${KEY}`, 'AKIAABCDEFGHIJKLMNOP', 'Bearer made.up.1234', 'mysql -u kim -pmadeup9', 'sshpass -p madeup9', 'Authorization: Basic bWFkZTp1cA==']) {
      const hidden = JSON.parse(hideSecrets(JSON.stringify({ a: `첫 줄\n${secret}\n끝` }))) as { a: string };
      expect(hidden.a).toBe(`첫 줄\n${hideSecrets(secret)}\n끝`);
      expect(hidden.a).toContain(H);
    }
  });

  it('줄 끝의 「\\」로 다음 줄에 이은 명령의 비밀번호도 가린다. 다른 명령의 것은 아니다', () => {
    for (const [head, next, tail] of [
      ['curl -s \\', '  -u kim:', ' \\\n  https://a.test/b?x=1'], ['curl "https://a.test/?a=1&b=2" \\', '--user kim:', ''], ['mysql -h db.test \\', '  -u kim \\\n  -p', ' shop'], ['mysql -h db.test \\', '-p', ' shop'],
      ['redis-cli -h a.test \\', ' -a ', ' ping'], ['docker login \\', '  -u kim -p ', ' a.test'], ['sshpass \\', ' -p ', ' ssh kim@a.test'], ['deploy --password \\', '  ', ' now'],
    ] as const) {
      const [text, hidden] = ['madeup9', H].map((value) => `${head}\n${next}${value}${tail}`) as [string, string];
      expect(hideSecrets(text)).toBe(hidden);
      expect(JSON.parse(hideSecrets(JSON.stringify({ a: text })))).toEqual({ a: hidden });
      const flat = (t: string): string => t.replace(/\s+/g, ' ');
      expect(hideSecrets(flat(text))).toBe(flat(hidden));
    }
    for (const text of ['mysql -h db.test shop\nmkdir -pv a/b', 'curl https://a.test\ndate -u a:b']) expect(hideSecrets(text)).toBe(text);
  });

  it('긴 경로와 16진수 지문, 한 글자만 되풀이한 줄은 키가 아니다', () => {
    const path = `/Users/kim/Work2/${'shopFront/'.repeat(5)}src`;
    for (const text of [`${path}\n${path}`, `${'0a1b'.repeat(16)}\n${'ff00'.repeat(16)}`, '='.repeat(70), `${'A'.repeat(64)}\n${'B'.repeat(64)}`]) expect(hideSecrets(text)).toBe(text);
  });
});

describe('가린 뒤에 자르기', () => {
  it('어디서 잘라도 값이 남지 않고, 자른 글에만 꼬리를 붙인다', () => {
    const text = `접속은 postgres://app:${KEY}@db.example.test/shop 이다`;
    for (let max = 1; max <= text.length; max++) expect(hideAndCut(text, max)).not.toContain(KEY.slice(0, 4));
    expect(hideAndCut('가나다라', 2, '…')).toBe('가나…');
    expect(hideAndCut('가나', 2, '…')).toBe('가나');
  });
});

describe('머리글자나 모양으로 아는 키', () => {
  const body = (n: number): string => 'Ab3dEf9hIj7'.repeat(20).slice(0, n);
  const PART = `eyJ${body(17)}`;
  it.each([
    ['glpat', `-${body(20)}`], ['glpat', `-${body(27)}.01.${body(9)}`], ['AI', `za${body(35)}`], ['GOCSPX', `-${body(28)}`], ['ya29', `.${body(60)}`],
    ['npm', `_${body(36)}`], ['hf', `_${body(34)}`], ['sk', `_live_${body(24)}`], ['rk', `_live_${body(24)}`], ['sk', `_test_${body(24)}`], ['rk', `_test_${body(24)}`], ['SG', `.${body(22)}.${body(43)}`], ['xapp', `-1-${body(11)}-123456-${body(64)}`],
    [PART, `.eyJ${body(90)}.${body(43)}`], [PART, `.eyJ${body(90)}`], [PART, '.eyJ'],
  ])('%s', (head, rest) => {
    for (const around of [(v: string) => v, (v: string) => `x ${v} 끝`, (v: string) => JSON.stringify({ out: `first\n${v}\nlast` })]) expect(hideSecrets(around(head + rest))).toBe(around(H));
  });

  it.each([['glpat', `-${body(15)}`], ['AI', `za${body(20)}`], ['GOCSPX', `-${body(12)}`], ['ya29', `.${body(9)}`], ['npm', `_${body(20)}`], ['hf', `_${body(8)}`], ['sk', `_live_${body(9)}`], ['SG', `.${body(9)}`], ['SG', '.mAdeUpqZxW'], ['xapp', `-1-${body(6)}`]])('글의 끝에서 잘려도 앞이 남지 않는다: %s', (head, rest) => {
    for (const end of ['', '…', '...']) expect(hideSecrets(`x ${head}${rest}${end}`)).toBe(`x ${H}${end}`);
  });

  it('터미널 색이나 「_」 바로 뒤에 와도 가린다', () => {
    for (const before of ['\u001b[32m', '\u001b[01;31m\u001b[K', '\\u001b[32m', '__', 'my_']) {
      expect(hideSecrets(`${before}ghp_${body(36)} x`)).toBe(`${before}${H} x`);
      expect(hideSecrets(`${before}curl -u me:mAde77Up x`)).toBe(`${before}curl -u me:${H} x`);
    }
  });

  it.each(['npm_config', 'npm_package_json', 'hf_hub', 'SG.js', 'SG.length', 'AIzawa', 'glpat-example', 'my_sk-learn'])('글의 끝에 온 보통 낱말은 그대로 둔다: %s', (text) => {
    expect(hideSecrets(`token ${text}`)).toBe(`token ${text}`);
  });

  it.each(['npm_config_registry=x', 'hf_hub_download(repo)', 'SG.test', 'MSG.someLongPropertyNameHere', 'xapp-main', 'eyJhbGciOi', 'AIzawa', 'ya29.x', 'glpat-example'])('보통 낱말은 그대로 둔다: %s', (text) => {
    expect(hideSecrets(`${text} token sk-`)).toBe(`${text} token sk-`);
  });
});

it('따옴표가 안 닫힌 값은 뒤에 한글이 와도 가린다. 그 글은 남는다', () => {
  expect(hideSecrets('password="mAde77Up 다음 말')).toBe(`password="${H} 다음 말`);
  expect(hideSecrets(JSON.stringify({ out: 'cut {"token":"correct horse 까지' }))).toBe(JSON.stringify({ out: `cut {"token":"${H} 까지` }));
  for (const guide of ['password="비밀번호를 적는 곳', 'password="my 비밀번호" x', 'token: "$TOKEN 을 쓴다']) expect(hideSecrets(guide)).toBe(guide);
});

describe('값 바로 뒤에 한글, 가나, 한자가 붙은 글', () => {
  it.each<(v: string) => string>([
    (v) => `DB_PASSWORD=${v}`, (v) => `password: ${v}`, (v) => `tool --password ${v}`, (v) => `curl -u me:${v}`, (v) => `mysql -p${v}`, (v) => `x-api-key: ${v}`,
    (v) => `Authorization: Basic ${v}`, (v) => `Bearer ${v}`, (v) => `postgres://me:${v}`,
  ])('그 앞까지 가린다: %s', (around) => {
    for (const after of ['을 써 줘', '이야', 'を使う', '。次', '→다음', '(운영)']) expect(hideSecrets(around(`mAde77Up9z${after}`))).toBe(around(`${H}${after}`));
  });

  it.each([
    'password: 비밀번호를 넣어 주세요', 'password: 8자 이상', 'PASSWORD=20자', 'password: 8~64자로', 'token: 3개', 'password: string이고', 'password=$DB_PASSWORD를', '--password 값을', 'password: md5(비밀번호)', 'token: getToken(사용자)',
    '「password: letmein」은 설정이다', 'Authorization: Bearer를 쓴다', 'http://localhost:8080을 연다', 'http://localhost:3000(운영)', 'http://host:port를', `--password ${H}을`, `http://me:${H}을`,
  ])('안내 글은 그대로 둔다: %s', (text) => {
    for (const whole of [text, `앞\n${text} 그리고\n`, JSON.stringify({ out: `a\n${text}\nb` })]) expect(hideSecrets(whole)).toBe(whole);
  });
});

describe('꾸민 이름, 표, 다른 말의 이름', () => {
  it.each<(v: string) => string>([
    (v) => `**password**: ${v}`, (v) => `**password:** ${v}`, (v) => `**\`password\`**: \`${v}\``, (v) => `| DB_PASSWORD | ${v} |`, (v) => `| 1 | \`DB_PASSWORD\` | \`${v}\` | x |`, (v) => `|password|${v}|`, (v) => `| 비밀번호 | ${v}`,
    (v) => `비밀번호: ${v}`, (v) => `비밀번호：${v}이야`, (v) => `パスワード：${v}`, (v) => `密码: ${v}`, (v) => `"비밀번호": "${v}"`, (v) => `DB_PASS=${v}`, (v) => `DB_PASS: "${v}"`,
  ])('값을 가린다: %s', (around) => {
    for (const wrap of [(t: string) => t, (t: string) => `앞\n${t}\n뒤`, (t: string) => JSON.stringify({ out: t }), (t: string) => JSON.stringify(JSON.stringify({ out: t }))]) expect(hideSecrets(wrap(around('mAde77Up')))).toBe(wrap(around(H)));
  });

  it.each([
    '비밀번호: 8자 이상이어야 합니다', '비밀번호: 필수', '비밀번호: 아래 참고', '密码: 必填', 'パスワード: 必須', '비밀번호：8자 이상', '비밀번호: SHA-256', '"비밀번호": "Password"', '비밀번호: $DB_PASSWORD', '비밀번호: 2026-01-02',
    '| password | VARCHAR(255) |', '| token | sha256 | 설명 |', '| api_key | X-Api-Key |', '| 비밀번호 | 8자 이상 |', '| secret | k8s-secret-1 |', '| token_count | 12345abcd9 |', '| DB_PASSWORD | ./secrets/db2.txt |',
    '**password**: 8자 이상', '**token**: string', '**secret**: see-below', 'TEST_PASS=12', 'first_pass=true', 'render_pass: depthOnly', '토큰: 12345abcd9', 'pwd=/work/shop2/src',
  ])('설명은 그대로 둔다: %s', (text) => {
    for (const whole of [text, `앞\n${text}\n뒤`, JSON.stringify({ out: text })]) expect(hideSecrets(whole)).toBe(whole);
  });
});

it('숫자가 없는 Bearer 값도 16자부터 가린다. 낱말은 그대로 둔다', () => {
  expect(hideSecrets('Bearer mAdeUpqZxWvBTaRq x')).toBe(`Bearer ${H} x`);
  for (const text of ['Bearer authentication x', 'Bearer userAccessToken x']) expect(hideSecrets(text)).toBe(text);
});

describe('「@」 앞에서 잘린 주소', () => {
  it('뒤에 닫는 표나 「/」가 와도 가린다. 포트 뒤의 경로는 그대로 둔다', () => {
    for (const after of ['</stdout>', '/next']) for (const value of ['mAde77Up', 'mAdeUpqZx']) expect(hideSecrets(`postgres://me:${value}${after}`)).toBe(`postgres://me:${H}${after}`);
    for (const text of ['http://localhost:3000/next', 'http://host:port/a', 'webpack://app:main/a', 'http://localhost:4000|path->/a']) expect(hideSecrets(text)).toBe(text);
  });

  it.each(['mAde77Up', 'correcthorse', '12345678', '77ab', '12$ab9', '%x9mAde', '%h!mAde7'])('뒤에 글이 이어져도 비밀번호가 남지 않는다: %s', (value) => {
    for (const after of ['', '…', ' 다음', '\n다음', '"', "'", '`', '\\n다음', '\\"}']) {
      const [cut, want] = [`postgres://me:${value}${after}`, `postgres://me:${H}${after === '…' ? '' : after}`];
      expect(hideSecrets(cut)).toBe(want);
    }
    const body = JSON.stringify({ stdout: JSON.stringify({ url: `redis://:${value}` }).slice(0, -2), n: 1 });
    expect(hideSecrets(body)).not.toContain(value);
    expect(JSON.parse(hideSecrets(body))).toMatchObject({ n: 1 });
  });

  it.each(['3000', '45277.', '3000)', '8080,', '8080?a=1', '8080#top', '8080</a>', '8080${path}', '8080$QUERY', 'port', 'PORT', '{port}', '${PORT}', '$PORT', '%d', '<port>', '포트', '*'])('포트는 그대로 둔다: %s', (port) => {
    for (const after of ['', ' 다음', '\n다음', '"', '\\n다음']) for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const text = `http://${host}:${port}${after}`;
      expect(hideSecrets(text)).toBe(text);
    }
  });
});

describe('영숫자가 길게 이어진 값', () => {
  const RUN = 'Ab3dEf9h'.repeat(8);
  const LONG = `head7Q-${RUN}_tail9Z.${RUN}-last5W`;

  it.each([`sk-ant-api03-${LONG.replace('.', '-')}`, `sk-proj-${LONG.replace('.', '_')}`])('머리글자로 아는 키는 앞뒤가 남지 않는다: %s', (key) => {
    expect(hideSecrets(`x ${key} 끝`)).toBe(`x ${H} 끝`);
  });

  it.each<(v: string) => string>([
    (v) => `export API_TOKEN=${v}\nPORT=8080`, (v) => JSON.stringify({ content: `API_TOKEN=${v}\nPORT=8080` }), (v) => `curl -H "Authorization: Bearer ${v}" a.test`,
    (v) => `login --password ${v} --yes`, (v) => `curl -u me:${v} a.test`, (v) => `git clone https://me:${v}@a.test/b`,
  ])('이름 뒤에 온 값은 통째로 가린다: %s', (around) => {
    expect(hideSecrets(around(LONG))).toBe(around(H));
  });

  it('이름이 붙은 잘린 덩이는 짧은 마지막 줄까지 가린다', () => {
    expect(hideSecrets(`SERVER_SECRET=${RUN}\nshort7Zq`)).not.toMatch(/Ab3d|short7/);
    expect(hideSecrets(`password: ${RUN}\n${RUN}\nshort7Zq`)).not.toMatch(/Ab3d|short7/);
  });
});

describe('주소 안의 긴 번호', () => {
  const SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let seed = 7;
  const pick = (from: string, size: number): string => Array.from({ length: size }, () => from[(seed = (seed * 48_271) % 2_147_483_647) % from.length]).join('');
  const LINKS: Array<(id: string) => string> = [
    (id) => `https://docs.google.com/spreadsheets/d/${id}/edit?gid=0#gid=0`, (id) => `https://docs.google.com/document/d/${id}/edit`,
    (id) => `https://docs.google.com/presentation/d/${id}/edit#slide=id.p`, (id) => `https://docs.google.com/spreadsheets/u/0/d/${id}/edit`,
    (id) => `https://calendar.google.com/calendar/event?eid=${id}${id.slice(0, 24)}`, (id) => `https://docs.google.com/spreadsheets/d/${id}/ed…`,
  ];
  const AROUND: Array<(url: string) => string> = [
    (url) => url, (url) => `[시트](${url}) 를 본다`, (url) => `| 표 | ${url} |`, (url) => JSON.stringify({ text: `${url}\n다음 줄` }), (url) => `${url}\n${url}\n`,
  ];

  it.each([['글자와 숫자', SAFE], ['- 와 _ 가 섞인', `${SAFE}-_`]])('시트, 문서, 슬라이드, 달력의 주소는 그대로 둔다: %s 번호', (_, from) => {
    for (let i = 0; i < 50; i++) for (const link of LINKS) for (const around of AROUND) {
      const text = around(link(pick(from, 44)));
      expect(hideSecrets(text)).toBe(text);
      expect(hideLines(text.split('\n'))).toEqual(text.split('\n'));
    }
  });

  it('주소에 든 비밀번호와 키는 가린다', () => {
    const id = pick(SAFE, 44);
    const url = LINKS[1]!(id);
    expect(hideSecrets(`${url}?token=${pick(SAFE, 64)}&a=1`)).toBe(`${url}?token=${H}&a=1`);
    expect(hideSecrets(`${url}?k=sk-${KEY}`)).toBe(`${url}?k=${H}`);
    const login = pick(SAFE, 64);
    expect(hideSecrets(`git clone https://${login}@a.test/b.git`)).not.toContain(login);
    expect(hideSecrets(`https://kim:${pick(SAFE, 64)}@a.test/d/${id}/edit`)).toBe(`https://kim:${H}@a.test/d/${id}/edit`);
  });

  it.each(['\n', '\\n'])('주소 바로 뒤의 줄에서 시작한 키는 가린다: %j', (line) => {
    const url = LINKS[0]!(pick(SAFE, 44));
    const body = [pick(SAFE, 64), pick(SAFE, 64), `${pick(SAFE, 20)}7==`];
    expect(hideSecrets([url, ...body].join(line))).toBe(`${url}${line}${H}`);
  });
});

describe('줄로 나눈 글', () => {
  const BODY = [1, 2, 3, 4].map((n) => `${n}${'Ab1c'.repeat(16)}`.slice(0, 64));
  const LAST = 'Zz9yXw==';
  const PEM = ['-----BEGIN PRIVATE KEY-----', ...BODY, LAST, '-----END PRIVATE KEY-----'];
  const CODE = ['const a = 1;', '', 'return a;'];
  const leaks = (lines: string[]): string[] => hideLines(lines).filter((l) => [...BODY, LAST].some((b) => l.includes(b.slice(0, 8))));

  it('여러 줄에 걸친 키는 몸의 줄마다 가리고, 줄의 수와 둘레의 줄은 그대로다', () => {
    expect(hideLines([...CODE, ...PEM, ...CODE])).toEqual([...CODE, PEM[0]!, H, H, H, H, H, PEM.at(-1)!, ...CODE]);
  });

  it('머리나 꼬리가 잘려 나가도 몸이 남지 않는다', () => {
    for (let from = 0; from < PEM.length; from++) {
      for (let to = from + 1; to <= PEM.length; to++) {
        const cut = PEM.slice(from, to);
        if (cut.length === 1 && cut[0] === LAST) continue; // 여덟 글자만으로는 키인지 알 수 없다
        expect({ cut: [from, to], leaks: leaks(cut) }).toEqual({ cut: [from, to], leaks: [] });
      }
    }
  });

  it('코드에 글로 적은 것, 주석에 든 것, 암호를 건 것, 지운 줄과 더한 줄이 섞인 것도 가린다', () => {
    const quoted = PEM.map((l) => `  "${l}\\n" +`);
    const locked = [PEM[0]!, 'Proc-Type: 4,ENCRYPTED', '', ...PEM.slice(1)];
    const mixed = [PEM[0]!, BODY[0]!, BODY[1]!, '새로 적는 줄', BODY[2]!, PEM.at(-1)!];
    for (const lines of [quoted, quoted.slice(0, 4), quoted.slice(2), PEM.map((l) => `# ${l}`), locked, locked.slice(0, 5), mixed]) expect(leaks(lines)).toEqual([]);
    expect(leaks([`${PEM[0]}${BODY[0]}`, BODY[1]!, `${LAST}${PEM.at(-1)}`])).toEqual([]);
  });

  it('키가 아닌 줄은 그대로 둔다', () => {
    const plain = ['a1b2c3d4'.repeat(8), 'packages/storage/src/queries/code-history.ts', "if (text.includes('-----BEGIN PRIVATE KEY-----')) {", 'found', '}', 'else', "  '',"];
    expect(hideLines(plain)).toEqual(plain);
  });

  it('긴 글에서 오래 걸리지 않는다', () => {
    const from = performance.now();
    hideLines(['+'.repeat(200_000) + '!', `${' '.repeat(200_000)}!`, `"${'A'.repeat(200_000)}"${' '.repeat(100_000)}!`, ...Array.from({ length: 5_000 }, () => PEM[0]!)]);
    expect(performance.now() - from).toBeLessThan(1_000);
  });
});
