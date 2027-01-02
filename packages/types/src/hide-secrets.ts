/**
 * hide-secrets.ts — 글에 섞인 비밀번호와 키의 값만 「[가림]」으로 바꾼다. 이름과 둘레의 글은 그대로 둔다.
 *
 * 모양으로만 찾으므로 모르는 모양의 키는 남는다. 반대로 수를 세는 칸(tokens_input), 경로, 커밋 번호, 코드의 형 이름은 건드리지 않는다.
 * 기록할 때나 읽을 때 이미 자른 글이 많다. 글의 끝에 걸린 값은 잘린 것으로 보고, 앞의 한 글자만 남았어도 가린다.
 * 앞이 잘린 글은 거의 알아볼 수 없다(여러 줄의 키만 몸의 모양으로 안다) — 가운데를 떼어 내는 곳은 먼저 가리고 자른다.
 * 글을 줄로 나누어 내보내는 곳은 줄마다 hideSecrets 를 부르지 않고 hideLines 를 쓴다 — 여러 줄에 걸친 키는 한 줄만 보아서는 알 수 없다.
 * JSON 으로 만든 글 전체가 아니라 글자 값 하나하나에 쓴다 — 통째로 바꾸면 따옴표가 어긋날 수 있다.
 *
 * 의존성: 없음(서버와 웹 번들에 함께 들어간다).
 */

export const HIDDEN = '[가림]';

/** 아래 모양이 하나라도 있을 때만 자세히 본다 — 거의 모든 글은 여기서 끝난다. */
const MAYBE = /passw|비밀번호|パスワード|密码|_pass(?![a-z])|passphrase|--pass|secret|token|api[-_ ]?key|bearer|authorization|sk-|gh[pousr]_|github_pat_|xox[a-z]-|A[KS]IA|glpat-|AIza|GOCSPX-|ya29\.|[sr]k_(?:live|test)_|xapp-|\.eyJ|:\/\/[^\s/@"'`]{0,300}@|:\/\/[^\s/@"'`:]{0,100}:(?!\d{1,5}(?:[\s/"'`]|$))[^\s/@"'`]|private key|sshpass|mysql|mariadb|redis-cli|curl|docker login|[a-z0-9+/=]{60}/i;
/** 대소문자까지 보아야 하는 것. 위에 함께 두면 「msg.length」에도 걸린다. */
const MAYBE_CASED = /(?:npm|hf)_[A-Za-z0-9]|SG\.[\w-]/;

/** 낱말의 처음. JSON 에 담긴 글은 줄 바꿈이 글자 \n 이라, 그 뒤에 온 것도 줄의 처음이다. 「_」와 터미널 색(ESC[32m) 뒤도 처음으로 본다. */
const HEAD = String.raw`(?<![A-Za-z0-9](?<!\\[nrt]|\[[\d;]{0,12}[mK]))`;

const KEY_BLOCK = /(-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----)([\s\S]{1,20000}?)(-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----)/g;
/** 글의 끝. 자르고 붙인 줄임표와, 그것을 「Agent(…)」로 감싼 괄호까지 본다. isEnd 도 같은 것을 본다. */
const END = String.raw`(?=(?:…|\.{3})?\)?$)`;
/** 키의 줄과 줄 사이에 끼는 것: 줄 바꿈, 빈칸, 따옴표, 고침과 주석의 기호, 줄 번호, 암호를 건 키의 머리말. */
const BETWEEN = String.raw`(?:\\+["nrt]|[\s"'\x60,>#|*-]|\+(?=[\s"'\\-])|\d{1,6}(?:[\t→:| ]|(?=\\+t))|(?:Proc-Type|DEK-Info): [^\n\\"]{0,100})`;
/** JSON 에 담긴 글이 여기서 끝난다. 뒤에 「:」가 오면 글이 아니라 칸의 이름이다. */
const QUOTE = String.raw`(?=\\*["'\x60](?!\s*:))`;
/** 덩이의 짧은 마지막 줄. 숫자가 없으면 낱말과 가릴 수 없다. */
const LAST = String.raw`(?=[A-Za-z+/=]*\d)[A-Za-z0-9+/=]{4,80}${QUOTE}`;
/** 끝이 잘려 END 가 없는 덩이. */
const KEY_BLOCK_CUT = new RegExp(
  String.raw`(-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----)(?:(?:${BETWEEN}{0,24}[A-Za-z0-9+/=]{20,100})+(?:${BETWEEN}{1,24}(?:${LAST}|[A-Za-z0-9+/=]+(?:${BETWEEN}{1,24}(?:-[-A-Z ]*)?)?${END}))?` +
  String.raw`|${BETWEEN}{0,24}[A-Za-z0-9+/=]+${END}|(?:\\+[nrt]|\s|\d{1,6}(?=\\+t|\t)){1,24}[A-Za-z0-9+/=]+${QUOTE}|${BETWEEN}{1,24}${LAST})`, 'g');
/** 글자 \n 의 n 은 키의 글자가 아니다. */
const BODY_HEAD = String.raw`(?:(?<![A-Za-z0-9+/=\\])|(?<=\\[nrt]))`;
/** 머리가 잘려 나간 덩이. 키는 한 줄이 64자 안팎이다. 주소는 먼저 통째로 집어 건너뛴다 — 「com/spreadsheets/d/번호/edit」은 키의 한 줄과 모양이 같다. 「@」 앞에 온 긴 값은 비밀번호라 집지 않는다. */
const KEY_LINES = new RegExp(
  String.raw`([A-Za-z]\d?://(?![A-Za-z0-9+/=]{60,80}@)[^\s"'\x60<>|\\]*)|${BODY_HEAD}[A-Za-z0-9+/=]{60,80}(?![A-Za-z0-9+/=])(?:${BETWEEN}{1,24}[A-Za-z0-9+/=]{60,80}(?![A-Za-z0-9+/=]))*(?:${BETWEEN}{1,24}(?:${LAST}|[A-Za-z0-9+/=]{1,80}(?=${BETWEEN}{0,24}(?:-----END |(?:…|\.{3})?\)?$))))?`, 'g');
/** 여러 줄이 이어진 덩이인가. 한 낱말의 가운데에서 시작했으면 키의 줄이 아니라 이름 뒤에 온 값의 일부다(SERVER_SECRET= 의 「_」는 이름이다). */
const isKeyLines = (text: string, before: string): boolean =>
  /\n|\\[nr]/.test(text) && (/^[A-Za-z]+=/.test(text) || !/\w[-_.~]$/.test(before));
/** END 바로 앞의 줄. */
const KEY_TAIL_LINES = new RegExp(
  String.raw`${BODY_HEAD}[A-Za-z0-9+/=]{20,100}(?:${BETWEEN}{1,24}[A-Za-z0-9+/=]{1,80})?(?=${BETWEEN}{0,24}-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----)`, 'g');
/** 이어진 긴 경로와 16진수 지문은 키가 아니다. */
const isKeyText = (text: string): boolean =>
  /[a-z]/.test(text) && /[A-Z]/.test(text) && /\d/.test(text) && text.split('/').length * 16 < text.length + 16;

/** 숫자나 대문자가 든 것. npm_config 같은 이름이 아니다. */
const MIXED = String.raw`(?=[\w-]{0,40}[\dA-Z])`;
/** 머리글자로 아는 키. 글의 끝이면 짧아도 키로 본다 — 소문자뿐이면 sk-learn 같은 이름일 수 있어 둔다. */
const KNOWN_KEY = new RegExp(`${HEAD}(?:${[
  String.raw`sk-(?:ant|proj|svcacct|admin|or)-[\w-]{4,}`,
  String.raw`sk-(?=[\w-]{0,40}\d)[\w-]{16,}`,
  String.raw`sk-(?=[\w-]{0,40}[\dA-Z])[\w-]+${END}`,
  String.raw`(?:gh[pousr]|github_pat)_(?:[A-Za-z0-9_]{4,}|[A-Za-z0-9_]+${END})`,
  String.raw`xox[a-z]-(?:[\w-]{4,}|[\w-]+${END})`,
  String.raw`(?:AKIA|ASIA)(?:[0-9A-Z]{12,}|[0-9A-Z]{2,}${END})`,
  String.raw`glpat-(?:[\w-]{16,}(?:\.[\w-]{2,12}){0,2}|${MIXED}[\w-]+${END})`,
  String.raw`(?:AIza[\w-]{30,}|GOCSPX-[\w-]{20,}|ya29\.[\w-]{20,}|(?:AIza|GOCSPX-|ya29\.)${MIXED}[\w-]+${END})`,
  String.raw`(?:npm|hf)_(?:[A-Za-z0-9]{30,}|${MIXED}[A-Za-z0-9]+${END})`,
  String.raw`[sr]k_(?:live|test)_(?:[A-Za-z0-9]{16,}|${MIXED}[A-Za-z0-9]+${END})`,
  String.raw`SG\.(?:[\w-]{16,}(?:\.[\w-]+)?|(?=[\w-]{0,40}\d|[\w-]{9})[\w-]+${END})`,
  String.raw`xapp-\d-(?:[\w-]{16,}|[\w-]+${END})`,
  // JWT. 잘려서 서명이 없어도 본문은 남는다.
  String.raw`eyJ[\w-]{6,}\.eyJ[\w-]*(?:\.[\w-]+)?`,
].join('|')})`, 'g');

/*
 * 가운데에서 잘리고 뒤에 글이 이어진 키. 길이가 모자라 위의 무늬에 들지 않는다.
 * 다른 규칙이 다 끝난 뒤에 본다 — 이름 붙은 값의 가운데를 먼저 가리면 그 값의 나머지가 남는다.
 */
/** 여기서 잘랐다고 적은 글: 「…」, 「... [1234 characters truncated] ...」 */
const CUT_NOTE = String.raw`(?:…|(?:\s|\\{1,8}[nr]){0,8}(?:\.{3}\s?)?\[[^\]\n\\]{0,40}\b(?:truncated|omitted)\b)`;
/** 머리글자 뒤로 다섯 자. 안내에 적는 본보기(glpat-example, AIzaxxxxx)는 아니다. */
const piece = (char: string): string => String.raw`(?:(?!example|your[-_]|[xX]{5})${char}{5,}|${char}+(?=${CUT_NOTE}))`;
const KEY_PIECE = new RegExp(`${HEAD}(?:${[
  String.raw`(?:AKIA|ASIA)(?!PACIFIC)${piece('[0-9A-Z]')}`,
  String.raw`(?:glpat-|AIza|GOCSPX-|ya29\.|xapp-\d-)${piece(String.raw`[\w-]`)}`,
  String.raw`[sr]k_(?:live|test)_${piece('[A-Za-z0-9]')}`,
].join('|')})`, 'g');
/** 그림 같은 긴 base64 덩이의 가운데인가. 「/」와 「+」 뒤에 우연히 머리글자와 같은 글자가 온다. 경로는 소문자가 길게 이어져 아니다. */
function isInBase64(text: string, start: number, end: number): boolean {
  if (!/[/+]/.test(text.charAt(start - 1))) return false;
  const around = /[A-Za-z0-9+/]*$/.exec(text.slice(Math.max(0, start - 80), start))![0] + /^[A-Za-z0-9+/]*/.exec(text.slice(end, end + 80))![0];
  const lower = around.match(/[a-z]+/g) ?? [];
  return around.length >= 60 && lower.join('').length < lower.length * 3;
}
/** 코드의 이름에도 쓰는 머리글자(sk-learn, npm_token, SG.value). 이름처럼 읽히지 않을 때만 가린다. */
const MAYBE_KEY = new RegExp(String.raw`${HEAD}(?:(?:sk-|SG\.)([\w-]{5,})|(?:npm|hf)_([A-Za-z0-9]{5,})(?!\w))`, 'g');
/** 이름의 한 마디: learn, circle12, v1, SK */
const NAME_PART = /^(?:[a-z]+\d{0,3}|[A-Z]{2}|\d{1,3}[a-z]?)$/;
/** 객체의 속성: SG.value, SG.getItem, SG.user_id */
const PROPERTY = /^(?:[a-z]{3,}(?:_[a-z]{2,})*|(?:is|to|on|by|in|[a-z]{3,})(?:[A-Z][a-z]{2,}|Id|On|To|By|ID|JSON|URL)+)$/;
/** 소리 내어 읽을 수 없는 것: 자음이나 모음이 넷 이어진다. length, light, watch 는 읽힌다. */
const isUnreadable = (value: string): boolean => /[b-df-hj-np-tv-xz]{4}|[aeiou]{4}/i.test(value.replace(/ngth|ght|tch/g, 'a'));
const isName = (value: string, property: boolean): boolean => {
  if (/^x+$/i.test(value)) return true;
  const parts = value.replace(/[-_]+$/, '').split(/[-_]+/);
  if (parts.length === 1 && isUnreadable(value)) return false; // 낱말을 이은 이름(sk-work-tree)은 무작위 값에 없는 모양이다
  return property ? PROPERTY.test(value) : parts.every((part) => NAME_PART.test(part));
};
/** 코드의 이름에 흔한 줄임말. 자음뿐이지만 무작위 값이 아니다. */
const COMMON = /^(?:x?html?|https?|xhr|json[pl]?|sqls?|css|dtls)$/i;
/** 낱말로 읽히지 않는 것. 코드의 이름(parseJSONToken)은 나누면 낱말이 길고, 무작위 값은 한두 자마다 대소문자가 바뀐다. */
function isScrambled(value: string): boolean {
  if (value.length < 8 || !/^[\w-]+$/.test(value) || !/[a-z]/.test(value)) return false; // MAX_RETRY_COUNT 는 상수의 이름이다
  const words = value.slice(0, 80).match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];
  const odd = words.filter((word) => /^[A-Z]{6,}$/.test(word) || (word.length > 3 && !COMMON.test(word) && isUnreadable(word))).length;
  const mean = words.join('').length / words.length;
  return (words.length >= 4 && mean < 3) || odd >= 2 || (odd === 1 && words.length >= 3 && mean < 4);
}

const BEARER = new RegExp(String.raw`${HEAD}(Bearer\s+)([\w.~+/=-]{8,})`, 'gi');
const isBearer = (value: string): boolean => /\d/.test(value) || value.length >= 24 || (value.length >= 16 && isMixed(value));
const AUTHORIZATION = new RegExp(
  String.raw`(${HEAD}authorization\\*["'\x60]?\s*[:=]\s*\\*["'\x60]?)((?:Basic|Digest|Token|ApiKey|Negotiate)\s+)?([^\s"'\x60\\,;(){}<>]+)`, 'gi');

/** 잘린 값. 낱말인지는 부르는 곳에서 본다. */
const BEARER_PIECE = new RegExp(String.raw`${HEAD}(Bearer\s+)([\w.~+/=-]{5,})`, 'gi');
const BEARER_CUT = new RegExp(String.raw`${HEAD}(Bearer\s+)([\w.~+/=-]+)${END}`, 'gi');
/** 한 낱말로 된 말. 「Bearer authentication」 */
const PLAIN_WORD = /^[A-Za-z]?[a-z]*$/;
/** 잘렸다는 표시가 있어도 값이 아닌 말. 「Bearer authentication…」 */
const AUTH_WORD = /^(?:auth|authentication|authorization|tokens?|credentials?|headers?|scheme|access|realm|format|.{1,4})$/i;

const URL_PASSWORD = /(:\/\/[^\s:@/"'`]{0,100}:)([^\s/"'`]{1,300})@/g;
/** 한글, 한자, 가나. 비밀번호와 키에는 없다. */
const SCRIPT = String.raw`[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af]`;
const OTHER_SCRIPT = new RegExp(SCRIPT);
/** 잘린 값의 끝: 글의 끝, 빈칸, 따옴표, 글자 \n 과 바깥 글의 역슬래시, 닫는 표, 바로 붙은 한글(이미 가린 표식은 아니다). */
const CUT_AT = String.raw`(?:${END}|(?=[\s"'\x60\\]|</[a-z])|(?<!\[)(?=${SCRIPT}))`;
/** 「@」 앞에서 잘린 주소. 숫자뿐이면 포트이고, 「[」로 시작하면 IPv6 주소다. */
const URL_PASSWORD_CUT = new RegExp(
  String.raw`(://(?!\[)[^\s:@/"'\x60\\]{0,100}:)(?!\d{1,5}(?:[?#&<{]|\$\{|\$[A-Z_]+${CUT_AT}|[^\w\s"'\x60\\]{0,5}${CUT_AT}))((?:(?!${SCRIPT})[^\s/@"'\x60\\]){1,300})(?:${CUT_AT}|(?<!<)(?=/))`, 'g');
/** accessTokenProvider 같은 코드의 이름 */
const CAMEL = /^[A-Za-z]?[a-z]*(?:[.A-Z][a-z]{2,})*$/;
/** 숫자가 없어도 대문자와 소문자가 섞인 값. */
const isMixed = (value: string): boolean => !CAMEL.test(value) && /[a-z]/.test(value) && /.[A-Z]/.test(value);
/** 「/」 앞의 비밀번호. 짧거나 한 낱말이면 주소의 일부다. */
const isBeforePath = (value: string): boolean => value.length >= 8 && /[A-Za-z]/.test(value) && !/^\d{1,5}[|,;)]/.test(value) && (/\d/.test(value) || isMixed(value));
/** 포트의 자리에 적는 말: port, webPort, {port}, %d, * */
const PORT_WORD = /^(?:\{|%[a-z]\W{0,3}$|\*$|[\w-]*port\b)/i;

/**
 * 따옴표 안의 글자 하나. 값에 든 따옴표(한 번 더 담은 글이면 역슬래시 셋이 붙는다)에서 끝나지 않는다.
 * quote 는 여는 따옴표의 묶음 번호다.
 */
const charUntil = (quote: number): string => String.raw`(?:(?!${`\\${quote}`})(?:\\{4}|\\{3}"|\\(?!\\{3}|\\{2}")(?:.|$)|[^\n\\]))`;

/** 이름. 「토큰」은 이 앱에서 쓴 양의 말이라 넣지 않는다. DB_PASS 는 「_」 뒤에서만 본다. */
const NAMES = String.raw`pass(?:word|wd|phrase|(?<=_pass)(?![a-z]))|secret|token|api[-_ ]?key|비밀번호|パスワード|密码`;
/** 이름 뒤에 값이 오는 것. 앞에 붙은 이름(GITHUB_, access)은 바꾸지 않으므로 보지 않는다. 글로 담긴 값(\")은 잘렸어도 바깥 글의 따옴표에서 끝난다. */
const NAMED = new RegExp(
  String.raw`(${NAMES})([\w-]{0,40})(\\*["'\x60]\*{0,2}|\*{1,2})?(\s*(?:=>|:=|[:=：])(?![=>])(?:\*{1,2}(?=\s))?[^\S\n]*)` +
  String.raw`(?:(\\*["'\x60])((?<=\\")(?:(?!")${charUntil(5)}){1,4000}|(?<!\\")${charUntil(5)}{1,4000})|([^\s"'\x60&;,|<>(){}\[\]\\]+)(\()?)`, 'gi');
/** 표의 한 줄: | DB_PASSWORD | 값 | */
const IN_TABLE = new RegExp(
  String.raw`([|│][^\S\n]*(?:\*\*|\x60)?[\w.-]{0,60}?(?:${NAMES})([\w-]{0,40})(?:\*\*|\x60)?[^\S\n]*[|│][^\S\n]*(?:\*\*|\x60)?)` +
  String.raw`([^\s|│"\x60\\]{8,}?)(?=(?:\*\*|\x60)?[^\S\n]*(?:[|│"\\]|$))`, 'gim');
/** 명령의 말 사이. 줄 끝의 「\」로 다음 줄에 이은 것(한 줄로 이어 붙인 뒤에도)과 JSON 에 담긴 줄 바꿈도 사이다. */
const GAP = String.raw`(?:\s|\\{1,8}[nrt\s])`;
/** 명령 하나의 안. */
const IN_COMMAND = String.raw`(?:\\\r?\n|[^\n|;&])`;
/** 값을 받는 명령 선택: --password 값, --api-key=값 */
const OPTION = new RegExp(
  String.raw`(--(?:[a-z0-9]+-){0,4}(password|passwd|passphrase|pass|secret|token|api-?key)((?:-[a-z]+){0,3})(?:${GAP}+|=)(\\*["'\x60])?)([^\s"'\x60;|<>(){}\\-][^\s"'\x60;|<>(){}\\]*)`, 'gi');
/** 선택의 이름만으로는 비밀번호인지 알 수 없어 명령까지 본다. */
const COMMANDS: RegExp[] = [
  new RegExp(String.raw`(${HEAD}sshpass${GAP}+-p${GAP}*\\*["'\x60]?)([^\s"'\x60\\]+)`, 'g'),
  new RegExp(String.raw`(${HEAD}(?:mysql|mysqldump|mysqladmin|mariadb)\b${IN_COMMAND}{0,300}?${GAP}-p\\*["'\x60]?)([^\s"'\x60\\]+)`, 'g'),
  new RegExp(String.raw`(${HEAD}redis-cli\b${IN_COMMAND}{0,300}?${GAP}-a${GAP}+\\*["'\x60]?)([^\s"'\x60\\]+)`, 'g'),
  new RegExp(String.raw`(${HEAD}docker login\b${IN_COMMAND}{0,300}?${GAP}-p${GAP}*\\*["'\x60]?)([^\s"'\x60\\]+)`, 'g'),
  new RegExp(String.raw`(${HEAD}curl\b(?:&|${IN_COMMAND}){0,600}?${GAP}(?:-u|--user)${GAP}*\\*["'\x60]?[^\s:"'\x60\\]{1,100}:)([^\s"'\x60\\]+)`, 'g'),
];

/** 이름에 이런 말이 붙으면 값은 비밀이 아니라 그 수, 종류, 자리다. */
const ABOUT = /^(?:s(?![a-z])|s_|iz)|(?:^|[-_]|(?<=[a-z])(?=[A-Z]))(?:count|counts|limit|limits|usage|budget|weight|length|len|size|max|min|total|type|kind|name|names|label|title|hint|help|desc|description|placeholder|policy|rule|rules|field|input|output|file|path|dir|url|uri|endpoint|expires|expiry|expiration|ttl|age|at|stdin|env|var|unit|tooltip)(?![a-z])/;
/** 자리만 잡아 둔 값, 코드의 형 이름, 글에서 흔히 뒤따르는 말. */
const PLAIN = /^(?:null|none|nil|undefined|true|false|yes|no|string|str|number|int|integer|boolean|bool|bytes|any|unknown|object|never|void|required|optional|redacted|hidden|masked|option|flag|parameter|argument|value|is|are|to|for|and|or|the|a|an|in|as|was|with|not|from|x+|\*+|\.{2,}|…+)$/i;
/** 변수를 가리키는 말: $TOKEN, ${TOKEN}, $(…), %TOKEN%, <token>, {{token}} */
const REFERENCE = /^(?:\$(?:[A-Za-z_]\w*)?$|\$[{(]|%\w+%$|<|\{\{|@)/;
/** 값이 다른 변수다: password, self.token, user_password, accessToken */
const VARIABLE = /^(?:[A-Za-z_]+\.)*(?:[A-Za-z_]+_|[a-z]+(?=[A-Z]))?(?:password|passwd|passphrase|secret|token|api_?key)$/i;
const WORD = /^[A-Za-z_$]+(?:\.[A-Za-z_$]+)*$/;
/** 숫자가 든 함수의 이름: md5(값), base64Encode(값) */
const HASH_NAME = /md5|sha[-_]?\d+|b(?:ase)?64|aes\d+|utf8|bkdf2/gi;
const AMOUNT = /^[-+]?\d[\d.,_]*[kKmM%]?$/;

/** 머리말의 방식 이름. 뒤의 값이 잘려 이것만 남은 때가 있다. */
const SCHEME = /^(?:Basic|Bearer|Digest|Token|ApiKey|Negotiate)$/i;

/** 잘랐다는 표시. 글의 끝이라는 것만으로는 아니다. */
const NOTED = new RegExp(String.raw`^(?:${CUT_NOTE}|\.{3}\)?$)`);
const isEnd = (text: string, at: number): boolean => /^(?:…|\.{3})?\)?$/.test(text.slice(at, at + 5));
const notSecret = (value: string): boolean => value.includes(HIDDEN) || PLAIN.test(value) || REFERENCE.test(value) || OTHER_SCRIPT.test(value);

/** 이름만으로는 안내와 가를 수 없는 자리(표, 꾸민 이름, 「비밀번호:」)의 값. 낱말, SHA-256, k8s-secret-1, 날짜, 경로는 아니다. */
const looksSecret = (value: string): boolean =>
  /^(?=.*\d)(?=.*[A-Za-z])[^\s()]{8,}$/.test(value) && !/^(?:\d{4}-\d\d|\.{0,2}\/|[a-z]+:\/\/)/i.test(value)
  && !/^[A-Za-z]+(?:[-_.:/][A-Za-z]+)*[-_.:/]?\d{0,3}$/.test(value.replace(HASH_NAME, 'x')) && (value.length > 200 || !/^[a-z]+\d?[a-z]*(?:[-_.](?:[a-z]+\d?|\d{1,3}))+$/.test(value));
/** 「8자 이상」, 「8~64자」의 수. */
const FEW = /^\**\d{1,3}(?:[-~.]\d{1,3})?[%+]?$/;
/** 값과 한글 사이에 낀 것. */
const BEFORE_SCRIPT = /[(「」『』（）、。，：→”’]+$/;
/** 바로 붙은 한글은 값이 아니라 뒤에 이어진 글이다. 그 앞까지만 값으로 본다. 나눌 것이 없으면 통째로 돌려준다. */
function splitValue(value: string): [own: string, rest: string] {
  const at = value.replaceAll(HIDDEN, '-'.repeat(HIDDEN.length)).search(OTHER_SCRIPT);
  const own = value.slice(0, Math.max(at, 0)).replace(BEFORE_SCRIPT, '');
  return own.length > 1 && /[A-Za-z0-9]/.test(own) && !FEW.test(own) ? [own, value.slice(own.length)] : [value, ''];
}
/** 명령과 주소의 값을 가린 글. 가릴 것이 아니면 undefined. */
function hideOwn(value: string): string | undefined {
  const [own, rest] = splitValue(value);
  return notSecret(own) ? undefined : HIDDEN + rest;
}

/** 비밀번호나 키를 가리키는 이름. 뒤에 붙은 말은 ABOUT 이 본다. */
const SECRET = 'password|passwd|passphrase|secret|token|api[-_ ]?key|authorization';
const SECRET_NAME = new RegExp(String.raw`(${SECRET})([\w-]{0,40})$`, 'i');
/** 칸의 이름이 비밀번호나 키를 가리키나. tokens_input, token_count 처럼 수, 종류, 자리인 것은 아니다. */
export function isSecretName(name: string): boolean {
  const found = SECRET_NAME.exec(name);
  return found !== null ? !ABOUT.test(found[2]!) : /_PASS$/.test(name);
}

/** 비밀 칸에 든 글 하나. 자리만 잡아 둔 말이나 안내 글이면 이름으로는 가리지 않고, 그 안에 든 키만 본다. */
export function hideSecretValue(name: string, value: string, hide = hideSecrets): string {
  const [, scheme = '', rest = value] = /^((?:Basic|Bearer|Digest|Token|ApiKey|Negotiate)\s+)(.+)$/is.exec(value) ?? [];
  const plain = rest.trim() === '' || notSecret(rest.trim()) || SCHEME.test(rest.trim()) || (AMOUNT.test(rest) && /token/i.test(name));
  return plain ? hide(value) : scheme + HIDDEN;
}

/*
 * 글로 담긴 JSON 에서 칸의 이름을 보아야 아는 값. 아래 무늬의 1번은 값 앞까지, 2번은 따옴표다.
 * 글로 여러 번 담으면 따옴표에 역슬래시가 붙는다. 그 앞을 묶지 않으면 역슬래시가 긴 글에서 오래 걸린다.
 */
const Q = String.raw`((?<!\\)\\{0,8}")`;
/** 값의 글자 하나. 잘린 글이 다른 글에 담겼으면 바깥 글의 따옴표에서 끝난다. */
const CHAR = `(?:(?!")${charUntil(2)})`;
/** 값의 끝. JSON 의 글에는 줄 바꿈이 그대로 들지 않으므로 줄 끝도 끝이다. */
const SHUT = String.raw`(?:\2|(?=["\n])|$)`;
const SPACE = String.raw`(?:\s|\\{1,8}[nrt]){0,40}`;
const COLON = `${SPACE}:${SPACE}`;
const COMMA = `${SPACE},${SPACE}`;
const SECRET_KEY = String.raw`([\w -]{0,40}(?:${SECRET})[\w-]{0,40})`;
/** 비밀이 아닌 칸 하나. 이름과 값 사이에 끼기도 한다. */
const OTHER = String.raw`\2(?!value\2)[\w-]{1,40}\2${COLON}(?:\2${CHAR}{0,300}\2|[\w.+-]{1,40})`;
const NAME = String.raw`\2(?:name|key)\2${COLON}\2${SECRET_KEY}\2`;
const VALUE = String.raw`(${CHAR}{1,4000})`;

/** 아래 무늬가 맞으려면 비밀 이름 뒤에 따옴표가 온다. tokens_input 같은 이름뿐인 긴 글은 여기서 끝난다. */
const QUOTED_NAME = new RegExp(String.raw`(?:${SECRET})([\w-]{0,40})\\{0,8}"`, 'gi');
function hasSecretField(text: string): boolean {
  for (const [, about] of text.matchAll(QUOTED_NAME)) if (!ABOUT.test(about!)) return true;
  return false;
}
/** {"name":"password","value":"…"} */
const PAIR = new RegExp(String.raw`((?=${Q})${NAME}(?:${COMMA}${OTHER}){0,8}${COMMA}\2value\2${COLON}\2)${VALUE}`, 'gi');
/** {"value":"…","name":"password"} */
const PAIR_BACK = new RegExp(String.raw`((?=${Q})\2value\2${COLON}\2)${VALUE}(?=\2(?:${COMMA}${OTHER}){0,8}?${COMMA}${NAME})`, 'gi');
/** {"secret":{"value":"…"}} */
const UNDER = new RegExp(String.raw`((?=${Q})\2${SECRET_KEY}\2${COLON}(?:\[${SPACE})?\{${SPACE}(?:${OTHER}${COMMA}){0,8}\2value\2${COLON}\2)${VALUE}`, 'gi');
/** {"Authorization":"Bearer 낱말"}. 이름과 값이 모두 따옴표 안이면 낱말 하나여도 값이다. */
const HEADER = new RegExp(String.raw`((?=${Q})\2([\w-]{0,40}authorization)\2${COLON}\2)${VALUE}`, 'gi');
/** {"password":["…","…"]}. 가운데서 잘리면 닫는 따옴표와 괄호가 없다. */
const LIST = new RegExp(String.raw`((?=${Q})\2${SECRET_KEY}\2${COLON}\[)((?:${SPACE}(?:\2${CHAR}{0,4000}${SHUT}|[\w.+-]{1,40})${SPACE},?){1,200})`, 'gi');
/** 목록의 글 하나. */
const ITEM = new RegExp(String.raw`(${Q})${VALUE}(${SHUT})`, 'g');
/** {"password":123} */
const NUMBER = new RegExp(String.raw`((?=${Q})\2${SECRET_KEY}\2${COLON})-?\d[\d.]*(?=${SPACE}[,}\]]|${END})`, 'gi');

function hideJsonFields(text: string): string {
  const one = (all: string, head: string, _quote: string, name: string, value: string): string => (isSecretName(name) ? head + hideSecretValue(name, value, hideWhole) : all);
  return text
    .replace(PAIR, one)
    .replace(PAIR_BACK, (all, head: string, _quote, value: string, name: string) => (isSecretName(name) ? head + hideSecretValue(name, value, hideWhole) : all))
    .replace(UNDER, one)
    .replace(HEADER, one)
    .replace(LIST, (all, head: string, _quote, name: string, items: string) => (!isSecretName(name) ? all
      : head + items.replace(ITEM, (_, open: string, _quote, item: string, close: string) => open + hideSecretValue(name, item, hideWhole) + close)))
    .replace(NUMBER, (all, head: string, quote: string, name: string) => (isSecretName(name) && !/token/i.test(name) ? head + quote + HIDDEN + quote : all));
}

/** 글에 든 비밀번호와 키의 값을 가린다. 가릴 것이 없으면 받은 글을 그대로 돌려준다. */
export function hideSecrets(text: string): string {
  return MAYBE.test(text) || MAYBE_CASED.test(text) ? hidePieces(hideWhole(text)) : text;
}

/** 잘린 키의 앞 조각만 빼고 모두 가린다. */
function hideWhole(text: string): string {
  // 한 줄뿐인 긴 글은 이름 뒤에 온 값의 가운데일 수 있어 맨 뒤에 본다. 먼저 가리면 그 값의 앞뒤가 남는다.
  let later = false;
  // 칸의 이름을 보는 것이 먼저다. 값의 일부를 먼저 가리면 나머지가 남는다.
  let out = (hasSecretField(text) ? hideJsonFields(text) : text)
    .replace(KEY_BLOCK, `$1${HIDDEN}$3`)
    .replace(KEY_BLOCK_CUT, `$1${HIDDEN}`)
    .replace(KNOWN_KEY, HIDDEN)
    .replace(KEY_LINES, (all, url: string | undefined, at: number, whole: string) => {
      if (url || !isKeyText(all)) return all;
      if (isKeyLines(all, whole.slice(Math.max(0, at - 2), at))) return HIDDEN;
      later = true;
      return all;
    })
    .replace(KEY_TAIL_LINES, HIDDEN)
    .replace(URL_PASSWORD, (all, head: string, value: string) => (notSecret(value) ? all : `${head}${HIDDEN}@`))
    .replace(URL_PASSWORD_CUT, (all, head: string, value: string, at: number, whole: string) => {
      const next = whole.charAt(at + all.length);
      if (notSecret(value) || PORT_WORD.test(value) || (next === '/' && !isBeforePath(value))) return all;
      return head + HIDDEN + (OTHER_SCRIPT.test(next) ? BEFORE_SCRIPT.exec(value)?.[0] ?? '' : '');
    })
    .replace(BEARER, (all, head: string, value: string) => (isBearer(value) ? head + HIDDEN : all))
    .replace(BEARER_CUT, (all, head: string, value: string) => (PLAIN_WORD.test(value) ? all : head + HIDDEN))
    .replace(AUTHORIZATION, (all, head: string, scheme: string | undefined, found: string, at: number, whole: string) => {
      const [value, rest] = splitValue(found);
      const word = WORD.test(value) && !(isEnd(whole, at + all.length) && (scheme ? !PLAIN_WORD.test(value) : /["'`]$/.test(head) && !SCHEME.test(value)));
      return notSecret(value) || word ? all : `${head}${scheme ?? ''}${HIDDEN}${rest}`;
    })
    .replace(OPTION, (all, head: string, _name, about: string, _quote, value: string) =>
      (ABOUT.test(about) ? all : head + (hideOwn(value) ?? value)))
    .replace(NAMED, hideNamed)
    .replace(IN_TABLE, (all, head: string, about: string, value: string) => (ABOUT.test(about) || notSecret(value) || !looksSecret(value) ? all : head + HIDDEN));
  for (const command of COMMANDS) out = out.replace(command, (_, head: string, value: string) => head + (hideOwn(value) ?? value));
  return later ? out.replace(KEY_LINES, (all, url?: string) => (!url && isKeyText(all) ? HIDDEN : all)) : out;
}

/** 가운데에서 잘린 키의 앞부분. 낱말이나 코드의 이름으로 읽히는 것은 잘렸다고 적혀 있을 때만 가린다. */
function hidePieces(text: string): string {
  const noted = (whole: string, end: number): boolean => NOTED.test(whole.slice(end, end + 120));
  return text
    .replace(KEY_PIECE, (all, at: number, whole: string) => (isInBase64(whole, at, at + all.length) ? all : HIDDEN))
    .replace(MAYBE_KEY, (all, dashed: string | undefined, plain: string, at: number, whole: string) => {
      const sample = /^[a-z]+(?:-[a-z]+){2,}-*$/.test(dashed ?? ''); // sk-sample-not-real-…
      return isName(dashed ?? plain, all.startsWith('SG.')) && (sample || !noted(whole, at + all.length)) ? all : HIDDEN;
    })
    .replace(BEARER_PIECE, (all, head: string, value: string, at: number, whole: string) =>
      (isScrambled(value) || (noted(whole, at + all.length) && !AUTH_WORD.test(value)) ? head + HIDDEN : all))
    .replace(AUTHORIZATION, (all, head: string, scheme: string | undefined, found: string, at: number, whole: string) => {
      const [own, rest] = splitValue(found);
      const value = own.replace(/…$/, '');
      const cut = scheme && !AUTH_WORD.test(value) && noted(whole, at + all.length - rest.length - (own.length - value.length));
      return !notSecret(value) && (cut || isScrambled(value)) ? head + (scheme ?? '') + HIDDEN + own.slice(value.length) + rest : all;
    });
}

/**
 * 가린 뒤에 자른다. 답에 실을 글을 자를 때는 늘 이것을 쓴다.
 * 먼저 자르거나 줄을 고르면 키의 머리가 떨어져 나가 남은 몸을 알아볼 수 없다.
 */
export function hideAndCut(text: string, max: number, more = ''): string {
  const hidden = hideSecrets(text);
  return hidden.length > max ? hidden.slice(0, max) + more : hidden;
}

const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/;
const KEY_END = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/;
/** 키의 몸뿐인 줄. 코드에 글로 적은 것("…" +)과 주석에 든 것도 본다. */
const KEY_BODY = /^[\s"'`>#|*]*([A-Za-z0-9+/=]+)(?:\\[nr])*(?:["'`][\s+,;)\\]*|\s*)$/;
/** 암호를 건 키의 머리말. */
const KEY_HEADER = /^[\s"'`>#|*]*(?:Proc-Type|DEK-Info): /;
/** 꼬리와 한 줄에 붙은 몸. */
const KEY_TAIL = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/=]+(?=(?:\\[nr])*-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----)/;
const KEY_MAX = 20_000;

const bodyOf = (line: string): string => KEY_BODY.exec(line)?.[1] ?? '';
/** 덩이의 머리도 꼬리도 잘려 나가고 남은 몸. 키는 한 줄이 64자 안팎이다. 16진수뿐인 지문은 아니다. */
const isLoneBody = (line: string): boolean => {
  const body = bodyOf(line);
  return body.length >= 60 && /[a-z]/.test(body) && /[A-Z]/.test(body) && /\d/.test(body);
};

/** 줄로 나눈 글의 비밀번호와 키를 가린다. 줄의 수와 차례는 그대로다. 줄을 잘라 내보낼 때는 자르기 전의 줄을 모두 준다. */
export function hideLines(lines: readonly string[]): string[] {
  const body = new Set<number>();
  /** at 에서 step 쪽으로, 몸이 이어지는 데까지. 짧은 줄은 마지막 줄이다. */
  const follow = (at: number, step: 1 | -1, long = false): void => {
    for (let i = at + step; i >= 0 && i < lines.length; i += step) {
      const line = lines[i]!;
      if (line.trim() === '' || KEY_HEADER.test(line)) { body.add(i); continue; }
      const { length } = bodyOf(line);
      const isLast = length > 0 && length < 20;
      // 꼬리에서 거슬러 오르면 짧은 마지막 줄이 먼저 온다. 머리에서 내려가면 긴 줄 뒤이거나 글의 끝일 때만 키다.
      if (length === 0 || (isLast && (step === 1 ? !long && i < lines.length - 1 : i !== at - 1))) return;
      body.add(i);
      if (isLast && step === 1) return;
      long ||= !isLast;
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (KEY_BEGIN.test(lines[i]!)) {
      if (KEY_END.test(lines[i]!)) continue;
      let end = i + 1;
      for (let size = 0; end < lines.length && size <= KEY_MAX && !KEY_END.test(lines[end]!); end++) size += lines[end]!.length;
      if (end < lines.length && KEY_END.test(lines[end]!)) {
        for (let k = i + 1; k < end; k++) body.add(k);
        i = end;
      } else follow(i, 1);
    } else if (KEY_END.test(lines[i]!)) follow(i, -1);
    else if (!body.has(i) && isLoneBody(lines[i]!)) { body.add(i); follow(i, 1, true); }
  }
  return lines.map((line, i) => {
    if (body.has(i)) return line.trim() === '' ? line : line.slice(0, line.length - line.trimStart().length) + HIDDEN;
    return hideSecrets(KEY_BEGIN.test(line) ? line : line.replace(KEY_TAIL, HIDDEN));
  });
}

function hideNamed(
  all: string, name: string, about: string, nameQuote: string | undefined, sign: string,
  quote: string | undefined, quoted: string | undefined, bare: string | undefined, call: string | undefined, at: number, text: string,
): string {
  const [value, rest] = quoted === undefined ? splitValue(bare!) : [quoted, ''];
  if (ABOUT.test(about)) return all;
  const unsure = OTHER_SCRIPT.test(name) || name.toLowerCase() === 'pass' && name !== 'PASS' || /\*/.test((nameQuote ?? '') + sign);
  if (unsure && !looksSecret(quoted === undefined ? value : value.replace(OTHER_SCRIPT, '\n').split(/\s/)[0]!)) return all;
  // 따옴표가 안 닫혔으면 뒤에 온 글까지 값으로 잡힌다. 한글은 값이 아니라 그 글의 것이다.
  const other = quoted === undefined || text.startsWith(quote!, at + all.length) ? -1 : quoted.replaceAll(HIDDEN, '-'.repeat(HIDDEN.length)).search(OTHER_SCRIPT);
  if (other > 0) {
    const own = quoted!.slice(0, other).trimEnd();
    return own === '' || FEW.test(own) || notSecret(own) ? all : name + about + (nameQuote ?? '') + sign + quote! + HIDDEN + quoted!.slice(own.length);
  }
  if (notSecret(value)) return all;
  const noted = NOTED.test(text.slice(at + all.length, at + all.length + 120));
  if (/^(?:token|pass)$/i.test(name) && AMOUNT.test(value) && !/^\d{8,}\.{3}$/.test(value) && !(value.length >= 8 && noted)) return all;
  const head = name + about + (nameQuote ?? '') + sign;
  if (quoted !== undefined) return head + quote! + HIDDEN;
  if (VARIABLE.test(value)) return all;
  // 함수를 부르는 코드다. 「mAde77Up(운영)」처럼 숫자가 든 것에 한글이 오면 값에 붙인 설명이다.
  const note = call !== undefined && OTHER_SCRIPT.test(text.charAt(at + all.length)) && !WORD.test(value.replace(HASH_NAME, 'x'));
  if (call && !rest && !note) return all;
  const tight = sign === '=';
  const end = !rest && (noted || isEnd(text, at + all.length));
  // 「/etc/passwd:12:root」 같은 찾기 결과.
  const scrambled = isScrambled(value);
  if (sign === ':' && (/^\d+(?::|$)/.test(value) || !(end || scrambled || /\d/.test(value)))) return all;
  // 「password: letmein」은 설정이고 「token = other,」는 코드다. 낱말 하나뿐이면 줄 끝에 온 설정과 글의 끝에 걸린 것만 값으로 본다.
  if (!tight && !end && !scrambled && WORD.test(value)) {
    const after = text.charAt(at + all.length);
    if (rest || !sign.includes(':') || after !== '\n') return all;
  }
  return head + HIDDEN + rest + (call ?? '');
}
