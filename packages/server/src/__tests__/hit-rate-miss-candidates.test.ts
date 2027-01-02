/**
 * hit-rate/miss-candidates — 설명 매칭 놓침 후보 고르기(HR3a 5.1) 단위 명세
 *
 * 기획 hitrate-plan 1절 '후보를 뽑는 규칙' + K2(자동 호출 대상 아님 제외)·K8(사람 턴 묶음)·K11(지침 적용 중 제외)과
 * 다시 부름(강한 신호), 같은 묶음에서 다른 문서가 필요를 채운 경우, 프로젝트 범위·등록 시점, 묶음당 2개.
 */

import { describe, it, expect } from 'bun:test';
import { findMissCandidates, PER_GROUP, type CandidateCall, type CandidateDoc, type CandidatePrompt } from '../hit-rate/miss-candidates';

const T0 = 1_000_000;
const doc = (name: string, description: string, over: Partial<CandidateDoc> = {}): CandidateDoc => ({
  kind: 'skill', name, description, auto_invocable: true, global: true, projects: [], first_seen_at: 0, ...over,
});
let n = 0;
const human = (text: string, over: Partial<CandidatePrompt> = {}): CandidatePrompt => {
  n += 1;
  return { session_id: 's1', turn_id: `t${n}`, timestamp: T0 + n * 1000, origin: 'human', project: 'hub', direct_doc: null, text, ...over };
};
const auto = (over: Partial<CandidatePrompt> = {}): CandidatePrompt => {
  n += 1;
  return { session_id: 's1', turn_id: `t${n}`, timestamp: T0 + n * 1000, origin: 'auto', project: 'hub', direct_doc: null, text: '알림', ...over };
};
const call = (p: CandidatePrompt, name: string, kind: 'skill' | 'agent' = 'skill'): CandidateCall => ({
  session_id: p.session_id, turn_id: p.turn_id, kind, name, timestamp: p.timestamp + 10,
});

const COMMIT = doc('commit', '변경사항을 분석해 커밋 메시지를 쓰고 커밋합니다. 커밋 나누기·커밋 메시지 작성 요청에 사용하세요.');
const PUSH = doc('push', '로컬 커밋을 원격 저장소에 안전하게 푸시합니다. 원격 반영·푸시 요청에 사용하세요.');
const NOTE = doc('meeting-note', '회의록을 만들고 회의 결정 사항을 정리합니다.');
const ASK = '변경사항 커밋 메시지 써서 커밋 나눠줘';

const of = (r: ReturnType<typeof findMissCandidates>, name: string) => r.docs.find((d) => d.name === name);

describe('findMissCandidates', () => {
  it('설명과 겹치는 사람 턴에서 안 불린 문서가 후보다 — 겹친 말·발췌·점수', () => {
    const p = human(ASK);
    const r = findMissCandidates({ prompts: [p], docs: [COMMIT, PUSH, NOTE], calls: [] });
    const c = of(r, 'commit')!.candidates;
    expect(c).toHaveLength(1);
    expect(c[0]!.turn_id).toBe(p.turn_id);
    expect(c[0]!.overlap).toContain('변경사항');
    expect(c[0]!.excerpt).toBe(ASK);
    expect(c[0]!.score).toBeGreaterThan(0);
    expect(of(r, 'meeting-note')!.candidates).toHaveLength(0);
    expect(r.summary.human_turns).toBe(1);
  });

  it('같은 묶음의 자동 턴에서 불렸으면 후보가 아니다(K8 — 묶음 단위)', () => {
    const p = human(ASK);
    const a = auto();
    const r = findMissCandidates({ prompts: [p, a], docs: [COMMIT], calls: [call(a, 'commit')] });
    expect(of(r, 'commit')!.candidates).toHaveLength(0);
    expect(of(r, 'commit')!.called_turns).toBe(1);
  });

  it('다른 세션 메시지·예약 실행은 후보로 묻지 않고 사람 턴 수에도 없지만, 불림·다시 부름은 센다', () => {
    const called = auto({ text: ASK, instruction: 'peer' });
    const missed = auto({ text: ASK, instruction: 'scheduled', session_id: 's2' });
    const again = human('/commit', { direct_doc: 'commit', session_id: 's2' });
    const r = findMissCandidates({ prompts: [called, missed, again], docs: [COMMIT, PUSH], calls: [call(called, 'commit')] });
    expect(of(r, 'commit')).toMatchObject({ candidates: [], human_turns: 1, called_turns: 2, recall_miss: 1 });
    expect(r.summary).toMatchObject({ human_turns: 1, auto_turns: 2 });
  });

  it('자동 호출 대상이 아닌 문서(K2)·명령·설명 빈 문서는 후보를 내지 않는다', () => {
    const p = human(ASK);
    const r = findMissCandidates({
      prompts: [p],
      docs: [{ ...COMMIT, auto_invocable: false }, { ...COMMIT, name: 'commit-cmd', kind: 'command' }, doc('blank', '')],
      calls: [],
    });
    expect(r.docs).toHaveLength(0);
  });

  it('자동 턴만 있는 묶음·출처 모름 묶음·원문 없는 사람 턴은 보지 않는다', () => {
    const r = findMissCandidates({
      prompts: [auto({ text: ASK, session_id: 's9' }), human(ASK, { origin: 'unknown' }), human('', { text: null })],
      docs: [COMMIT],
      calls: [],
    });
    expect(of(r, 'commit')!.candidates).toHaveLength(0);
    expect(r.summary.no_text_turns).toBe(1);
  });

  it('그 프로젝트에서 쓸 수 없던 문서·묶음 시각에 아직 없던 문서는 뺀다', () => {
    const p = human(ASK);
    const elsewhere = { ...COMMIT, global: false, projects: ['other'] };
    expect(of(findMissCandidates({ prompts: [p], docs: [elsewhere], calls: [] }), 'commit')!.human_turns).toBe(0);
    const later = { ...COMMIT, first_seen_at: p.timestamp + 1 };
    expect(of(findMissCandidates({ prompts: [p], docs: [later], calls: [] }), 'commit')!.candidates).toHaveLength(0);
    const here = { ...COMMIT, global: false, projects: ['hub'] };
    expect(of(findMissCandidates({ prompts: [p], docs: [here], calls: [] }), 'commit')!.candidates).toHaveLength(1);
  });

  it('같은 세션에서 앞서 불렀으면 후보가 아니다(K11) — 기간보다 앞에서 부른 것도', () => {
    const first = human('커밋 부탁');
    const later = human(ASK);
    const calls = [call(first, 'commit')];
    const guided = findMissCandidates({ prompts: [first, later], docs: [COMMIT], calls });
    expect(of(guided, 'commit')!.candidates).toHaveLength(0);
    expect(guided.summary.guided_pairs).toBe(1);
    const earlier = (kind: 'skill' | 'agent' | null, session_id = 's1') =>
      of(findMissCandidates({ prompts: [later], docs: [COMMIT], calls: [], earlier: [{ session_id, kind, name: 'commit', at: 1 }] }), 'commit')!.candidates.length;
    expect([earlier('skill'), earlier(null), earlier('agent'), earlier('skill', 's9')]).toEqual([0, 0, 1, 1]);
  });

  it('문턱을 넘은 다른 문서가 그 묶음에서 불렸으면 묶음째 뺀다(필요를 비슷한 문서가 채움)', () => {
    const p = human('변경사항 커밋 메시지 써서 원격 저장소에 푸시까지');
    const r = findMissCandidates({ prompts: [p], docs: [COMMIT, PUSH], calls: [call(p, 'push')] });
    expect(of(r, 'commit')!.candidates).toHaveLength(0);
    expect(r.summary.served_turns).toBe(1);
  });

  it(`한 묶음에 후보 문서는 최대 ${PER_GROUP}개`, () => {
    const extra = doc('commit-split', '커밋 나누기와 커밋 메시지 작성, 변경사항 분석을 합니다.');
    const extra2 = doc('commit-lint', '커밋 메시지 작성 규칙을 검사하고 변경사항을 봅니다.');
    const p = human(ASK);
    const r = findMissCandidates({ prompts: [p], docs: [COMMIT, extra, extra2], calls: [] });
    expect(r.docs.reduce((sum, d) => sum + d.candidates.length, 0)).toBe(PER_GROUP);
  });

  it('바로 다음 묶음에서 /이름 으로 다시 불렀으면 다시 부름(강한 신호) — 판정 대기 후보에서는 뺀다', () => {
    const p = human(ASK);
    const next = human('/commit', { direct_doc: 'commit' });
    const r = findMissCandidates({ prompts: [p, next], docs: [COMMIT], calls: [] });
    expect(of(r, 'commit')!.recall_miss).toBe(1);
    expect(of(r, 'commit')!.candidates).toHaveLength(0);
    expect(r.direct_calls).toEqual([{ kind: 'skill', name: 'commit', turns: 1 }]);
  });

  it('겹치는 말이 하나도 없는 앞 묶음 뒤의 /이름 은 다시 부름이 아니다(습관처럼 부른 것)', () => {
    const p = human('로그인 화면 버튼 색 바꿔');
    const next = human('/commit', { direct_doc: 'commit' });
    const r = findMissCandidates({ prompts: [p, next], docs: [COMMIT], calls: [] });
    expect(of(r, 'commit')!.recall_miss).toBe(0);
  });

  it('겹침이 없어 빠진 다시 부름은 recall_no_overlap 로 센다(개발자 표)', () => {
    const p = human('로그인 화면 버튼 색 바꿔');
    const next = human('/commit', { direct_doc: 'commit' });
    const r = findMissCandidates({ prompts: [p, next], docs: [COMMIT], calls: [] });
    expect(of(r, 'commit')!.recall_miss).toBe(0);
    expect(of(r, 'commit')!.recall_no_overlap).toBe(1);
  });

  it('프롬프트에 문서 이름이 그대로 나오면 겹침 — 다른 낱말이 없어도 다시 부름', () => {
    const p = human('commit 좀');
    const next = human('/commit', { direct_doc: 'commit' });
    const r = findMissCandidates({ prompts: [p, next], docs: [COMMIT], calls: [] });
    expect(of(r, 'commit')!.recall_miss).toBe(1);
  });

  it('같은 묶음 뒤 프롬프트의 /이름 도 다시 부름 — 불린 묶음으로 세어 docRate 가 뺀다(이중 계산 없음)', () => {
    const p = human(ASK);
    const same = { ...human('/commit', { direct_doc: 'commit' }), turn_id: p.turn_id };
    const r = findMissCandidates({ prompts: [p, same], docs: [COMMIT], calls: [] });
    const d = of(r, 'commit')!;
    expect(d.recall_miss).toBe(1);
    expect(d.called_turns).toBe(1);
    expect(d.candidates).toHaveLength(0);
  });

  it('바로 다음이 아닌 묶음의 /이름 은 다시 부름이 아니다', () => {
    const p = human(ASK);
    const between = human('로그인 화면 버튼 색 바꿔');
    const later = human('/commit', { direct_doc: 'commit' });
    const r = findMissCandidates({ prompts: [p, between, later], docs: [COMMIT], calls: [] });
    expect(of(r, 'commit')!.recall_miss).toBe(0);
  });

  it('자동으로 분류된 턴 수를 summary.auto_turns 로 준다', () => {
    const r = findMissCandidates({ prompts: [human(ASK), auto(), auto()], docs: [COMMIT], calls: [] });
    expect(r.summary.auto_turns).toBe(2);
  });

  it('같은 글을 여러 번 붙여 넣은 사례는 한 번만(최근 것)', () => {
    const a = human(ASK);
    const b = human(ASK, { session_id: 's2' });
    const r = findMissCandidates({ prompts: [a, b], docs: [COMMIT], calls: [] });
    expect(of(r, 'commit')!.candidates.map((c) => c.session_id)).toEqual(['s2']);
  });

  it('에이전트는 Agent 호출 이름(subagent_type)으로 불림을 본다', () => {
    const designer = doc('designer', '디자인 시안 화면 배치 대시보드 시안을 만듭니다.', { kind: 'agent' });
    const p = human('대시보드 화면 배치 시안 만들어줘');
    expect(of(findMissCandidates({ prompts: [p], docs: [designer], calls: [] }), 'designer')!.candidates).toHaveLength(1);
    expect(of(findMissCandidates({ prompts: [p], docs: [designer], calls: [call(p, 'designer', 'agent')] }), 'designer')!.candidates).toHaveLength(0);
  });
});
