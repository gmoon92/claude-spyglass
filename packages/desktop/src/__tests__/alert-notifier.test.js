/** 알림 — 서버가 고른 것을 한 번씩, 앱 언어와 가리기에 맞춰 띄운다. 실제 시스템 알림은 띄우지 않는다. */
import { describe, expect, it } from 'bun:test';
import { alertMessage, createAlertNotifier } from '../main/alert-notifier.js';

const NOW = new Date(2026, 11, 28, 12, 0).getTime();
const session = { id: 'abcdef12-0000', project_name: 'demo-app', alias_no: 7 };
const failures = (id, over = {}) => ({ id, at: NOW, kind: 'failures', count: 1, session, tool: 'Bash', streak: 4, ...over });
const limit = (over = {}) => ({ id: 1, at: NOW, kind: 'limit', count: 1, session: null, window: 'five_hour', status: 'allowed_warning', pct: 91, resets_at: new Date(2026, 11, 28, 15, 40).getTime(), full_at: null, ...over });
const message = (a, masked = false, locale = 'ko') => alertMessage(a, { now: NOW, locale, masked });

describe('alertMessage', () => {
  it('세션 알림 — 이름과 값, 누르면 그 세션', () => {
    expect(message(failures(1))).toEqual({ title: '같은 도구에서 오류가 연속으로 났습니다', body: 'demo-app · Bash 4회', path: '/sessions/abcdef12-0000' });
    expect(message({ ...failures(1), kind: 'context', pct: 90 }).body).toBe('demo-app · 90% · 새 대화를 열거나 압축하세요');
  });
  it('모델의 한도로 나눈 몫이면 그 수도 적는다', () => {
    const body = (why, locale) => message({ ...failures(1), kind: 'context', pct: 90, basis: { max: 1_000_000, why } }, false, locale).body;
    expect(body('model')).toContain(' · 모델 한도 100만 중 90% · ');
    expect(body('unknown', 'en')).toContain(' · 90% of the model’s 1M limit · ');
    expect(body('default')).toContain('demo-app · 90% · ');
  });
  it('이름이 길면 이름을 줄이고 할 일은 남긴다', () => {
    const body = message({ ...failures(1, { session: { ...session, project_name: 'long-name-'.repeat(12) } }), kind: 'context', pct: 90 }).body;
    expect(body).toMatch(/^long-name-.*… · 90% · 새 대화를 열거나 압축하세요$/);
    expect(body.length).toBeLessThan(60);
  });
  it('가리기가 켜지면 이름 대신 번호', () => {
    expect(message(failures(1), true).body).toBe('대화 7 · Bash 4회');
    expect(message(failures(1, { session: { ...session, alias_no: null } }), true).body).toBe('대화 · Bash 4회');
  });
  it('묶음은 세션 수만, 누르면 세션 목록', () => {
    expect(message(failures(1, { count: 5, session: null }))).toMatchObject({ body: '대화 5개', path: '/sessions' });
  });
  it('한도 — 다 쓰는 시각을 알면 그 시각, 모르면 다시 차는 시각', () => {
    expect(message(limit())).toEqual({ title: '5시간 한도에 가까워졌습니다', body: '91% · 15:40 초기화', path: '/?panel=limit' });
    expect(message(limit({ full_at: new Date(2026, 11, 28, 14, 10).getTime() })).body).toBe('91% · 이 속도면 14:10쯤 도달합니다');
    expect(message(limit({ resets_at: new Date(2026, 11, 29, 9, 0).getTime() })).body).toBe('91% · 화 09:00 초기화');
    expect(message(limit({ window: 'seven_day', status: 'rejected' }))).toMatchObject({ title: '주간 한도에 도달했습니다', body: '15:40 초기화' });
  });
  it('수집 끊김은 훅 설정으로, 많이 쓴 날은 홈으로. 모르는 종류는 띄우지 않는다', () => {
    expect(message({ id: 1, at: NOW, kind: 'silence', count: 1, session: null }).path).toBe('/settings#hooks');
    expect(message({ id: 1, at: NOW, kind: 'usage', count: 1, session: null }).path).toBe('/');
    expect(message({ id: 1, at: NOW, kind: 'later', count: 1, session: null })).toBeNull();
  });
});

describe('오래 선 물음', () => {
  const alert = { id: 9, at: NOW, kind: 'waiting', count: 1, session, asked_at: NOW - 300_000 };
  const ask = { sessionId: session.id, at: NOW - 300_000, name: '검색 화면 정리하기', text: '옛 파일을\n지울까요?' };
  const start = () => {
    const up = new Set();
    const n = createAlertNotifier({
      notify: (_title, body) => { up.add(body); return () => up.delete(body); }, open: () => {}, isMasked: () => false, getLocale: () => 'ko', now: () => NOW,
    });
    n.show([], []);
    return { up, show: n.show };
  };
  it('대화 이름과 물음의 글을 한 줄로, 가리면 번호만', () => {
    const say = (masked, a = ask) => alertMessage(alert, { now: NOW, locale: 'ko', masked, ask: a });
    expect(say(false)).toEqual({ title: '질문이 5분 넘게 답을 기다리고 있습니다', body: '검색 화면 정리하기 · 옛 파일을 지울까요?', path: '/sessions/abcdef12-0000' });
    expect(say(true).body).toBe('대화 7');
    expect(say(false, null).body).toBe('demo-app');
  });
  it('답하면 거둔다. 못 읽었을 때는 그대로 둔다', () => {
    const { up, show } = start();
    show([alert], [ask]);
    expect(up.size).toBe(1);
    show([alert], undefined);
    expect(up.size).toBe(1);
    show([alert], [{ ...ask, at: NOW }]); // 같은 대화의 다음 물음
    expect(up.size).toBe(0);
    show([alert], [ask]);
    expect(up.size).toBe(0);
  });
  it('알리기 전에 답했으면 띄우지 않는다', () => {
    const { up, show } = start();
    show([alert], []);
    expect(up.size).toBe(0);
  });
});

describe('createAlertNotifier', () => {
  const start = () => {
    const shown = [];
    const opened = [];
    const n = createAlertNotifier({
      notify: (_title, body, onClick) => shown.push({ body, onClick }), open: (p) => opened.push(p), isMasked: () => false, getLocale: () => 'ko', now: () => NOW,
    });
    return { n, shown, opened };
  };
  it('켤 때 있던 것은 두고, 그 뒤 새것만 한 번씩. 묶음에 세션이 더해져도 다시 띄우지 않는다', () => {
    const { n, shown, opened } = start();
    n.show([failures(1)]);
    expect(shown).toEqual([]);
    n.show([failures(2, { tool: 'Read' }), failures(1)]);
    n.show([failures(3, { count: 4, session: null })]);
    n.show([failures(3, { count: 5, session: null })]);
    expect(shown.map((s) => s.body)).toEqual(['demo-app · Read 4회', '대화 4개']);
    shown[0].onClick();
    expect(opened).toEqual(['/sessions/abcdef12-0000']);
  });
  it('알림을 모르는 옛 서버의 응답은 켤 때로 치지 않는다', () => {
    const { n, shown } = start();
    n.show(undefined);
    n.show([failures(1)]);
    expect(shown).toEqual([]);
  });
});
