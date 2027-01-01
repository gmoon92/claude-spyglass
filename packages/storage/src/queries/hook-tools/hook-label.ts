/** 훅의 명령에서 줄에 적을 짧은 이름을 만든다 — 경로는 파일 이름만 남기고, 스크립트를 부르는 프로그램은 뺀다. 호출자: read.ts */

const LABEL_MAX = 60;
const RUNNERS = /^(?:env|bash|sh|zsh|node|bun|deno|python3?|ruby|perl)$/;

export function hookLabel(command: string): string {
  // 따옴표는 낱말의 가운데에도 있다 — "$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh 는 한 낱말이다.
  const words = (command.split('\n')[0]!.match(/(?:"[^"]*"|'[^']*'|\S)+/g) ?? [])
    .map((w) => w.replace(/"([^"]*)"|'([^']*)'/g, '$1$2'))
    .map((w) => (w.includes('/') && !w.includes('://') ? w.replace(/\/+$/, '').split('/').at(-1)! : w));
  // 앞의 「이름=값」과 부르는 프로그램은 그 뒤에 부를 것이 있을 때만 뺀다.
  while (words.length > 1 && (/^\w+=/.test(words[0]!) || (RUNNERS.test(words[0]!) && !words[1]!.startsWith('-')))) words.shift();
  const label = words.join(' ');
  return label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;
}
