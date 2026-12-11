/**
 * hit-rate/match — 프롬프트 ↔ 설명 겹침 점수(HR3a 5.1, K3) 단위 명세
 *
 * 한국어 두 글자 조각·영어 낱말·흔한 말 빼기, 이름이 그대로 나옴(name_hit), 설명 빈 문서는 점수 없음,
 * 사용자가 늘 쓰는 말은 무게가 작음, 긴 잡담형 프롬프트 보정, 겹친 말은 원문 그대로의 부분 문자열.
 */

import { describe, it, expect } from 'bun:test';
import { buildMatchIndex, excerptAround, nameAppears, overlapSpans, scorePrompt, tokenize } from '../hit-rate/match';

const docs = [
  { key: 'skill\u0000commit', name: 'commit', description: '변경사항을 분석해 커밋 메시지를 쓰고 커밋합니다. 커밋 요청에 사용하세요.' },
  { key: 'skill\u0000push', name: 'push', description: '로컬 커밋을 원격 저장소에 푸시합니다. 푸시 요청에 사용하세요.' },
  { key: 'skill\u0000empty', name: 'empty', description: '|' },
];

describe('tokenize', () => {
  it('한글은 두 글자 조각, 흔한 말(해줘)은 뺀다', () => {
    expect(tokenize('커밋해줘').map((t) => t.t)).toEqual(['커밋', '밋해']);
  });
  it('영어는 소문자 낱말, 이어 쓴 이름은 통째와 부분 둘 다, 숫자만인 낱말·흔한 말은 뺀다', () => {
    expect(tokenize('Run the orca-workflow 2026').map((t) => t.t)).toEqual(['run', 'orca-workflow', 'orca', 'workflow']);
  });
  it('조각 위치는 원문 위치다', () => {
    const [t] = tokenize('지금 커밋');
    expect(t).toEqual({ t: '커밋', start: 3, end: 5 });
  });
});

describe('scorePrompt', () => {
  const index = buildMatchIndex(docs);

  it('설명이 빈 문서는 색인에 넣지 않는다(점수를 내지 않음)', () => {
    expect(index.docTokens.has('skill\u0000empty')).toBe(false);
    expect(scorePrompt(index, 'empty 문서').some((s) => s.key === 'skill\u0000empty')).toBe(false);
  });

  it('겹침이 많은 문서가 위에 온다', () => {
    const [top] = scorePrompt(index, '변경사항 커밋 메시지 써줘');
    expect(top!.key).toBe('skill\u0000commit');
    expect(top!.score).toBeGreaterThan(0);
    expect(top!.score).toBeLessThan(1);
  });

  it('이름이 낱말로 그대로 나오면 name_hit — 다른 낱말의 일부면 아니다', () => {
    expect(scorePrompt(index, 'push 해 줘').find((s) => s.key === 'skill\u0000push')!.name_hit).toBe(true);
    expect(nameAppears('pushed already', 'push')).toBe(false);
    expect(nameAppears('use git:commit now', 'git:commit')).toBe(true);
    expect(nameAppears('run commit', 'git:commit')).toBe(true);
  });

  it('프롬프트 대부분에 나오는 말은 무게가 작다(프롬프트 쪽 희소도)', () => {
    const prompts = Array.from({ length: 20 }, (_, i) => tokenize(i === 0 ? '원격 저장소' : '커밋 작업'));
    const weighted = buildMatchIndex(docs, prompts);
    expect(weighted.idf.get('커밋')!).toBeLessThan(weighted.idf.get('원격')!);
  });

  it('긴 프롬프트는 같은 겹침이라도 점수가 낮다', () => {
    const short = scorePrompt(index, '커밋 메시지').find((s) => s.key === 'skill\u0000commit')!.score;
    const long = scorePrompt(index, `커밋 메시지 ${Array.from({ length: 60 }, (_, i) => `filler${i}`).join(' ')}`).find((s) => s.key === 'skill\u0000commit')!.score;
    expect(long).toBeLessThan(short);
  });
});

describe('overlapSpans·excerptAround', () => {
  it('이어진 조각은 원문 그대로 하나로 합친다(두 글자 조각이 따로 강조되지 않게)', () => {
    const text = '변경사항을 커밋해줘';
    const toks = tokenize(text);
    expect(overlapSpans(text, toks, ['변경', '경사', '사항', '커밋'])).toEqual(['변경사항', '커밋']);
  });
  it('발췌는 첫 겹친 말 앞 40자부터, 잘리면 …', () => {
    const text = `${'가'.repeat(200)} 커밋 ${'나'.repeat(200)}`;
    const e = excerptAround(text, '커밋', 160);
    expect(e.startsWith('…')).toBe(true);
    expect(e.endsWith('…')).toBe(true);
    expect(e).toContain('커밋');
    expect(e.length).toBe(162);
  });
});
