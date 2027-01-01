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
    expect(message(failures(1))).toEqual({ title: '같은 도구가 계속 실패합니다', body: 'demo-app · Bash 4번', path: '/sessions/abcdef12-0000' });
    expect(message({ ...failures(1), kind: 'context', pct: 90 }).body).toBe('demo-app · 90%');
  });
  it('가리기가 켜지면 이름 대신 번호', () => {
    expect(message(failures(1), true).body).toBe('세션 7 · Bash 4번');
    expect(message(failures(1, { session: { ...session, alias_no: null } }), true).body).toBe('세션 · Bash 4번');
  });
  it('묶음은 세션 수만, 누르면 세션 목록', () => {
    expect(message(failures(1, { count: 5, session: null }))).toMatchObject({ body: '세션 5개', path: '/sessions' });
  });
  it('한도 — 다 쓰는 시각을 알면 그 시각, 모르면 다시 차는 시각', () => {
    expect(message(limit())).toEqual({ title: '5시간 한도에 가까워졌습니다', body: '91% · 15:40 다시 참', path: '/usage#limits' });
    expect(message(limit({ full_at: new Date(2026, 11, 28, 14, 10).getTime() })).body).toBe('91% · 이 속도면 14:10쯤 다 씁니다');
    expect(message(limit({ window: 'seven_day', status: 'rejected' }))).toMatchObject({ title: '주간 한도 도달', body: '15:40 다시 참' });
  });
  it('수집 끊김은 훅 설정으로, 많이 쓴 날은 홈으로. 모르는 종류는 띄우지 않는다', () => {
    expect(message({ id: 1, at: NOW, kind: 'silence', count: 1, session: null }).path).toBe('/settings#hooks');
    expect(message({ id: 1, at: NOW, kind: 'usage', count: 1, session: null }).path).toBe('/usage');
    expect(message({ id: 1, at: NOW, kind: 'later', count: 1, session: null })).toBeNull();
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
    expect(shown.map((s) => s.body)).toEqual(['demo-app · Read 4번', '세션 4개']);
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
