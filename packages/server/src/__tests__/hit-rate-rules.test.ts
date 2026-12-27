/**
 * hit-rate/rules — 사용자 문서에서 "이 일은 스킬로만" 규칙을 뽑는다 (HR2, ADR-009 1)
 *
 * 규칙 = 한 목록 항목(또는 문단·표 행) 안에 `Skill("이름")` 과 백틱 명령이 함께 있는 것.
 * 앱 안에 스킬·명령 이름을 두지 않는다(CON-029) — 아래 허브 CLAUDE.md 발췌는 테스트 픽스처일 뿐이다.
 */

import { describe, it, expect } from 'bun:test';
import { extractRules, makeSignatureMatcher, type SignatureMatch } from '../hit-rate/rules';

// 허브 CLAUDE.md "작업별 필수 규칙" 발췌(픽스처). 규칙이 되는 것은 커밋·푸시·Google Chat 세 개.
const HUB_CLAUDE_MD = `
## 프로젝트 목적 및 구조

- **워크트리**: 제품 레포의 격리 작업 공간은 \`workspace/.worktrees/<repo>/<식별자>/\` 에 둡니다. 만들고 정리할 때는 \`Skill("worktree")\` 만 씁니다.

# 작업별 필수 규칙

- **이름**: 디렉토리와 파일 이름은 kebab-case 로 씁니다.
- **Git**: 커밋은 \`Skill("commit")\`, 푸시는 \`Skill("push")\` 로 합니다. \`git commit\`·\`git push\` 를 직접 실행하지 않습니다.
- **일감**: Redmine 일감 조회·등록·수정·완료는 \`redmine\` 스킬로 합니다. 조회는 \`python3 .claude/scripts/issues.py\` 로만 하고, 캐시 파일(\`id-map.json\`)을 직접 읽거나 고치지 않습니다.
- **알림**: Google Chat 발송은 \`Skill("gchat")\` 으로만 하고, \`curl\` 로 웹훅을 직접 부르지 않습니다.
- **개발자 체크리스트**: QA 가 버전마다 주는 개발자 체크리스트 시트는 \`Skill("dev-checklist")\` 로 채웁니다.
  - 화면 문구는 언어리소스 원문을 \`'…'\` 로 씁니다.
  - 제품별 값은 \`.claude/rules/local/dev-checklist.md\` 에 있습니다.
- **역할 기준**: 일을 시작할 때는 \`Skill("role-playbook")\` 의 역할 문서를 확인합니다. 제품 값은 프로젝트 원장(\`.claude/docs/<주제>/directives.md\`)에 쌓습니다.

\`\`\`bash
# 코드 블록 안은 규칙이 아니다: Skill("commit") 대신 \`git commit\`
\`\`\`
`;

describe('extractRules — 허브 CLAUDE.md 픽스처', () => {
  const rules = extractRules(HUB_CLAUDE_MD, { sourceFile: '/hub/CLAUDE.md', repoRoot: '/hub' });

  it('규칙 세 개 — 커밋·푸시·Google Chat', () => {
    expect(rules.map((r) => [r.doc, r.signatures])).toEqual([
      ['commit', ['git commit']],
      ['push', ['git push']],
      ['gchat', ['curl']],
    ]);
  });

  it('규칙마다 원본 파일·저장소·근거 문장을 단다', () => {
    const push = rules.find((r) => r.doc === 'push')!;
    expect(push.kind).toBe('skill');
    expect(push.source_file).toBe('/hub/CLAUDE.md');
    expect(push.repo_root).toBe('/hub');
    expect(push.sentence).toContain('Skill("push")');
    expect(push.sentence).not.toContain('**');
  });
});

describe('extractRules — 짝짓기와 거르기', () => {
  const opts = { sourceFile: '/r/CLAUDE.md', repoRoot: '/r' };

  it('스킬 하나에 명령 여럿이면 모두 그 스킬의 서명', () => {
    const r = extractRules('- 배포는 `Skill("deploy")` 로만 한다. `kubectl apply`·`helm upgrade` 금지.', opts);
    expect(r).toEqual([expect.objectContaining({ doc: 'deploy', signatures: ['kubectl apply', 'helm upgrade'] })]);
  });

  it('스킬과 명령 수가 다르고 이름도 안 맞으면 짝을 정하지 않는다', () => {
    const r = extractRules('- `Skill("a")`·`Skill("b")`·`Skill("c")` 로 하고 `make x`·`make y` 는 쓰지 않는다.', opts);
    expect(r).toEqual([]);
  });

  it('수가 달라도 명령에 스킬 이름이 들어 있으면 그 스킬에 붙인다', () => {
    const r = extractRules('- `Skill("lint")`·`Skill("test")` 를 쓴다. `npm run lint`·`npm run test`·`npm run test:e2e` 직접 실행 금지.', opts);
    expect(r).toEqual([
      expect.objectContaining({ doc: 'lint', signatures: ['npm run lint'] }),
      expect.objectContaining({ doc: 'test', signatures: ['npm run test', 'npm run test:e2e'] }),
    ]);
  });

  it('여러 줄 문단·표 행도 한 단위로 본다', () => {
    const para = extractRules('릴리스는 `Skill("release")` 로 합니다.\n`npm publish` 를 직접 하지 않습니다.\n', opts);
    expect(para.map((x) => x.doc)).toEqual(['release']);
    const table = extractRules('| 상황 | 방법 |\n|---|---|\n| 배포 | `Skill("ship")` — `fly deploy` 금지 |\n', opts);
    expect(table).toEqual([expect.objectContaining({ doc: 'ship', signatures: ['fly deploy'] })]);
  });

  it('경로·파일 이름·대문자 시작은 명령이 아니다', () => {
    const r = extractRules('- `Skill("x")` 는 `.claude/x.md`, `docs/a/b.md`, `README.md`, `Makefile` 을 본다.', opts);
    expect(r).toEqual([]);
  });

  it('"로만"·"하지 않는다"·"금지" 같은 한정·금지 말이 없으면 규칙이 아니다(설명 문장)', () => {
    expect(extractRules('4. 통과하면 `Skill("simplify")` → `make check` 재검증.', opts)).toEqual([]);
    expect(extractRules('워크트리(`Skill("wt")` 로 만드는 공간)에서 `mvn install` 한 jar 가 덮인다.', opts)).toEqual([]);
    expect(extractRules('- Use `Skill("ship")` only; never run `fly deploy` by hand.', opts).map((r) => r.doc)).toEqual(['ship']);
  });

  it('카탈로그에 있는 스킬·에이전트 이름은 명령이 아니다', () => {
    const text = '`Skill("simplify")` 로 정리하고 `backend` 에 맡긴다(메인은 직접 고치지 않는다). `backend-test` 로 재검증.';
    expect(extractRules(text, { ...opts, knownDocNames: new Set(['backend', 'backend-test']) })).toEqual([]);
    expect(extractRules(text, opts).map((r) => r.doc)).toEqual(['simplify']);
  });

  it('같은 스킬이 여러 항목에 나오면 서명을 합친다', () => {
    const r = extractRules('- `Skill("ship")` — `fly deploy` 금지\n- `Skill("ship")` — `fly scale` 금지\n', opts);
    expect(r).toEqual([expect.objectContaining({ doc: 'ship', signatures: ['fly deploy', 'fly scale'] })]);
  });
});

const matchSignature = (command: string, signature: string): SignatureMatch | null =>
  makeSignatureMatcher([signature])(command)?.get(signature) ?? null;

describe('makeSignatureMatcher — 실행한 명령에서 서명 찾기', () => {
  it('&&·;·|| 로 이은 명령 중 하나가 서명으로 시작하면 맞다', () => {
    expect(matchSignature('cd /w && git add a && git commit -m "x"', 'git commit')).toEqual({ segment: 'git commit -m "x"', cdPath: '/w' });
    expect(matchSignature('git status; git push origin main', 'git push')?.segment).toBe('git push origin main');
  });

  it('단어 경계 — git commit-tree·git pushx 는 아니다', () => {
    expect(matchSignature('git commit-tree abc', 'git commit')).toBeNull();
    expect(matchSignature('echo git commit', 'git commit')).toBeNull();
  });

  it('환경변수 접두는 건너뛴다', () => {
    expect(matchSignature('GIT_EDITOR=true git commit --amend', 'git commit')?.segment).toBe('GIT_EDITOR=true git commit --amend');
  });

  it('cd 가 여러 번이면 서명 앞의 경로를 차례로 합친다', () => {
    expect(matchSignature('cd /a && cd b && git push', 'git push')?.cdPath).toBe('/a/b');
    expect(matchSignature('git push', 'git push')?.cdPath).toBeNull();
  });

  it('따옴표 안의 이음표는 자르지 않고, 서명마다 처음 맞은 조각을 준다', () => {
    expect(matchSignature('echo "a && git push" && git push one; git push two', 'git push')?.segment).toBe('git push one');
    expect(matchSignature(`echo 'x; git push'`, 'git push')).toBeNull();
    expect(matchSignature('echo "a\\"; git push"', 'git push')).toBeNull();
    expect(matchSignature('echo hi & git push', 'git push')).toBeNull();
    expect(matchSignature('make ||git push', 'git push')?.segment).toBe('git push');
    expect(matchSignature('cat <<E\ngit push\nE', 'git push')?.segment).toBe('git push');
  });

  it('첫 단어가 같은 서명·길이가 다른 서명을 한 번에 찾아, 맞은 것만 준다', () => {
    const match = makeSignatureMatcher(['git commit', 'git push', 'git', 'curl', 'npm run build']);
    expect([...match('cd /w && git push origin && curl x && npm run test')!]).toEqual([
      ['git push', { segment: 'git push origin', cdPath: '/w' }],
      ['git', { segment: 'git push origin', cdPath: '/w' }],
      ['curl', { segment: 'curl x', cdPath: '/w' }],
    ]);
    expect(match('ls -al')).toBeNull();
    expect(makeSignatureMatcher([])('git push')).toBeNull();
  });

  it('서명이 많아도 명령은 한 번만 훑는다', () => {
    // 서명마다 다시 자르면 30일 계산이 서명 수만큼 느려진다 — 명령 글자를 읽은 수를 센다.
    const readsWith = (count: number): number => {
      let reads = 0;
      const command = new Proxy(new String('cd /w && git push origin main; ls'), {
        get: (t, k) => {
          if (typeof k === 'string' && /^\d+$/.test(k)) reads += 1;
          const v = Reflect.get(t, k, t) as unknown;
          return typeof v === 'function' ? v.bind(t) : v;
        },
      }) as unknown as string;
      makeSignatureMatcher(Array.from({ length: count }, (_, i) => `git sub${i}`))(command);
      return reads;
    };
    expect(readsWith(1)).toBeGreaterThan(0);
    expect(readsWith(50)).toBe(readsWith(1));
  });
});
