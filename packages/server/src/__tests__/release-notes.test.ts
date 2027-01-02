/**
 * 배포 노트 — 네 언어의 절, 이미 나간 앱이 읽는 줄, 태그를 만들기 전의 검사.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { extractHighlights as highlightsIn582 } from './release-notes-582';
import { TITLES, releaseNotesIn4 } from './release-notes-sample';

const ROOT = resolve(__dirname, '../../../..');
const TAG = 'v5.9.0';
const good = releaseNotesIn4(TAG);

/** 네 절을 갖춘 배포 노트(5.9.0 부터). 아직 쓰지 않았으면 빈 배열이다. */
const written = readdirSync(join(ROOT, 'docs/releases'))
  .map((name) => /^(v(\d+)\.(\d+)\.(\d+))\.md$/.exec(name))
  .filter((m) => m !== null && (Number(m[2]) > 5 || (Number(m[2]) === 5 && Number(m[3]) >= 9)))
  .map((m) => ({ tag: m![1], body: readFileSync(join(ROOT, 'docs/releases', m![0]), 'utf8') }));

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'spyglass-notes-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function check(body: string | null, tag = TAG): { status: number | null; err: string } {
  const file = join(dir, 'notes.md');
  rmSync(file, { force: true });
  if (body !== null) writeFileSync(file, body);
  const r = spawnSync('node', [join(ROOT, 'scripts/check-release-notes.mjs'), tag, file], { encoding: 'utf8' });
  return { status: r.status, err: r.stderr };
}

describe('5.8.2 까지의 앱이 새 배포 노트를 읽는다', () => {
  for (const { tag, body } of [{ tag: '지어낸 글', body: good }, ...written]) {
    it(`${tag}: 한국어는 한국어 절의 첫 세 줄, 영어와 일본어와 중국어는 영어 절의 첫 세 줄`, () => {
      const ko = highlightsIn582(body, 'ko');
      const en = highlightsIn582(body, 'en');
      expect(ko).toHaveLength(3);
      expect(en).toHaveLength(3);
      for (const line of ko) expect(line).toMatch(/[가-힣]/);
      for (const line of en) expect(line).not.toMatch(/[가-힣ぁ-んァ-ヶ一-龥]/);
      expect(highlightsIn582(body, 'ja')).toEqual(en);
      expect(highlightsIn582(body, 'zh')).toEqual(en);
    });
  }
});

describe('태그를 만들기 전의 검사', () => {
  it('네 절이 같은 줄 수로 있으면 통과한다. 처음 열 때 오래 걸린다는 표시도 둘 수 있다', () => {
    expect(check(good)).toEqual({ status: 0, err: '' });
    expect(check(`${good}\n<!-- slow-first-open -->\n`).status).toBe(0);
  });

  for (const { tag, body } of written) {
    it(`${tag} 의 배포 노트가 통과한다`, () => expect(check(body, tag)).toEqual({ status: 0, err: '' }));
  }

  it('한 절이라도 없거나, 비었거나, 차례가 다르면 멈춘다', () => {
    for (const title of TITLES) {
      const from = good.indexOf(`## ${title}\n`);
      const next = good.indexOf('\n## ', from);
      const end = next < 0 ? good.length : next + 1;
      expect([title, check(good.slice(0, from) + good.slice(end)).status]).toEqual([title, 1]);
      expect([title, check(`${good.slice(0, from)}## ${title}\n\n${good.slice(end)}`).status]).toEqual([title, 1]);
    }
    expect(check(good.replace('## English', '## tmp').replace('## 한국어', '## English').replace('## tmp', '## 한국어')).status).toBe(1);
  });

  it('줄 수가 다르거나, 첫 세 줄이 작은 제목 아래에 있으면 멈춘다', () => {
    expect(check(good.replace('- ことば 5\n', '')).err).toContain('日本語 4');
    expect(check(good.replace('### 直したこと\n', '')).err).toContain('작은 제목 수가 같아야');
    expect(check(good.replace('- **Word 3**', '- **Word 3**\n- **Word 3.5**')).err).toContain('꼭 3개');
    expect(check(good.replaceAll(/(- \*\*.* 3\*\*)\n\n(### .*)\n/g, '$2\n\n$1\n')).err).toContain('작은 제목 앞에');
  });

  it('다른 언어가 섞이거나 옮기지 않은 줄이 남으면 멈춘다', () => {
    expect(check(good.replace('- Word 5', '- 낱말 5')).err).toContain('English: 다른 언어');
    expect(check(good.replace('- ことば 5', '- 낱말 5')).err).toContain('日本語: 다른 언어');
    expect(check(good.replace('- 낱말 5', '- Word 5')).err).toContain('한국어: 이 언어로 적지 않은 줄');
    expect(check(good.replace('- 词语 5', '- Word 5')).err).toContain('简体中文: 이 언어로 적지 않은 줄');
  });

  it('앞의 링크가 파일의 주소가 아니거나 숨긴 표시의 철자가 틀리면 멈춘다', () => {
    expect(check(good.replace(/\]\(https[^)]*#日本語\)/, '](#日本語)')).err).toContain('日本語 로 가는 링크');
    expect(check(`${good}\n<!-- slow-first-opening -->\n`).err).toContain('모르는 숨긴 글');
  });

  it('글이 아예 없어도 멈춘다. 지난 판과 시험판은 보지 않는다', () => {
    expect(check(null).status).toBe(1);
    expect(check(null, 'v5.8.2').status).toBe(0);
    expect(check(null, 'v5.9.0-rc.1').status).toBe(0);
    expect(check(good, 'latest').status).toBe(2);
  });

  it('지난 배포 노트는 그대로 공개된다', () => {
    expect(existsSync(join(ROOT, 'docs/releases/v5.8.2.md'))).toBe(true);
    expect(check(readFileSync(join(ROOT, 'docs/releases/v5.8.2.md'), 'utf8'), 'v5.8.2').status).toBe(0);
  });
});
