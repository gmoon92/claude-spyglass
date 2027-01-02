/** 업데이트 안내 — 상태마다 무엇이 보이나, 네 언어에서 카드의 자리에 드나 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18next from 'i18next';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { UpdateFailReason, UpdateInfo } from '@spyglass/types';
import type { Notice } from '../../../components/notice';
import { updateNotice } from '../update-notice';
import type { UpdateFlow } from '../use-update-flow';

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const info: UpdateInfo = {
  state: 'available', version: 'v5.9.1', current: 'v5.9.0', action: 'app', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
};
const noop = (): void => {};
const flowOf = (i: Partial<UpdateInfo> = {}, more: Partial<UpdateFlow> = {}): UpdateFlow => ({
  info: { ...info, ...i }, inApp: true, primary: 'app', open: true, auto: false, slowFirstOpen: false, copied: false, copiedOnce: false,
  restarting: false, done: null, found: null, onPrimary: noop, onLater: noop, onCopyCommand: noop, onCloseDone: noop, onCloseFound: noop, ...more,
});
const REASONS: UpdateFailReason[] = ['local-changes', 'pull-failed', 'install-failed', 'brew-failed', 'restart-timeout', 'other'];
const STATES: Record<string, UpdateFlow> = {
  '새 버전': flowOf(),
  '답이 도는 때': flowOf({ activeSessions: 12 }),
  '명령 복사': flowOf({ action: 'command', command: 'x' }, { primary: 'copy', copiedOnce: true }),
  '앱과 함께 설치한 것의 명령': flowOf({ command: 'x' }, { primary: 'copy', copiedOnce: true }),
  '다운로드 페이지': flowOf({ action: 'download' }, { primary: 'download' }),
  '내려받는 중': flowOf({ state: 'installing', phase: 'download' }),
  '설치하는 중, 브라우저': flowOf({ state: 'installing', phase: 'install' }, { primary: 'update' }),
  '다시 시작하는 중, 오래 걸리는 버전': flowOf({ state: 'installing', phase: 'restart' }, { slowFirstOpen: true }),
  ...Object.fromEntries(REASONS.map((reason) => [`실패: ${reason}`, flowOf({ state: 'failed', failure: { reason, log: ['error: x'] } })])),
  '끝난 뒤': flowOf({ state: 'none' }, { open: false, done: { from: 'v5.9.0', to: 'v5.9.1', at: 1 } }),
  '최신': flowOf({}, { found: { kind: 'latest', version: '5.9.0' } }),
  '아직 설치할 수 없음': flowOf({}, { found: { kind: 'not-ready', version: '5.9.1' } }),
  '확인 실패': flowOf({}, { found: { kind: 'failed', version: null } }),
};

const words: Record<string, Parameters<typeof updateNotice>[1]> = {};
beforeAll(async () => {
  for (const lang of LANGS) {
    const ui = JSON.parse(readFileSync(join(__dirname, `../../../../locales/${lang}/ui.json`), 'utf8')) as Record<string, string>;
    const one = i18next.createInstance();
    await one.init({ lng: lang, keySeparator: false, ns: ['ui'], resources: { [lang]: { ui } }, interpolation: { escapeValue: false } });
    words[lang] = one.t;
  }
});
const show = (flow: UpdateFlow, lang: string): Notice => updateNotice(flow, words[lang], lang)!;

describe('업데이트 안내', () => {
  it('누르기 전에는 제목과 두 버전뿐이다. 답이 도는 때만 그 말이 더해진다', () => {
    expect(show(STATES['새 버전'], 'ko')).toMatchObject({ title: '새 버전이 있습니다', line: '5.9.0 → 5.9.1', note: undefined, act: { label: '지금 업데이트' } });
    expect(show(flowOf({ activeSessions: 1 }), 'en').note).toBe('May cut off 1 reply in progress');
    expect(show(STATES['답이 도는 때'], 'en').note).toBe('May cut off 12 replies in progress');
  });

  it('링크는 지금 화면의 언어로 된 글을 연다. 네 언어의 절이 없는 버전은 배포 페이지다', () => {
    expect(decodeURIComponent(show(STATES['새 버전'], 'ja').link!.href)).toMatch(/\/blob\/v5\.9\.1\/docs\/releases\/v5\.9\.1\.md#日本語$/);
    expect(show(flowOf({ version: 'v5.8.2' }), 'ja').link!.href).toMatch(/\/releases\/tag\/v5\.8\.2$/);
  });

  it('누른 뒤에는 앱이 다시 열린다고 말한다. 오래 걸리는 버전이면 그 말 하나만 나온다', () => {
    expect(show(STATES['내려받는 중'], 'ko').note).toBe('끝나면 앱이 다시 열립니다');
    expect(show(STATES['설치하는 중, 브라우저'], 'ko').note).toBe('끝나면 이 화면이 다시 연결됩니다');
    expect(show(STATES['다시 시작하는 중, 오래 걸리는 버전'], 'ko').note).toBe('처음 열 때 오래 걸릴 수 있습니다');
  });

  it('실패하면 다시 시도하고, 온전한 까닭과 기록은 「자세히」에 있다. 명령으로 설치했으면 명령을 복사한다', () => {
    const shown = show(STATES['실패: local-changes'], 'ko');
    expect(shown).toMatchObject({ act: { label: '다시 시도' }, line: '5.9.0 그대로 쓸 수 있음' });
    expect(shown.more!.text).toContain('로컬 변경이 있어 업데이트할 수 없습니다');
    expect(shown.more!.text).toContain('error: x');
    const inApp = show(flowOf({ state: 'failed', command: 'x' }), 'ko');
    expect([inApp.act!.label, ...inApp.rest!.map((r) => r.label)]).toEqual(['다시 시도', '닫기']);
    expect(inApp.more!.act!.label).toBe('명령 복사');
    const onCopyCommand = vi.fn();
    const byHand = show(flowOf({ state: 'failed', command: 'x' }, { primary: 'copy', onCopyCommand }), 'ko');
    byHand.act!.onClick();
    expect(byHand.act!.label).toBe('명령 복사');
    expect(onCopyCommand).toHaveBeenCalledOnce();
  });

  it('끝난 뒤의 안내는 링크를 눌러도 닫힌다', () => {
    const onCloseDone = vi.fn();
    show({ ...STATES['끝난 뒤'], onCloseDone }, 'ko').link!.onOpen!();
    expect(onCloseDone).toHaveBeenCalledOnce();
  });

  it('닫았으면 아무것도 없다. 진행은 닫아 두었어도 보인다', () => {
    expect(updateNotice(flowOf({}, { open: false }), words.ko, 'ko')).toBeNull();
    expect(updateNotice(flowOf({ state: 'installing' }, { open: false }), words.ko, 'ko')).not.toBeNull();
  });
});

/** 카드의 글은 152px 안에 든다. 큰 단추의 글은 136px 안이다. */
const WIDE = 152, IN_BUTTON = 136;
/** 맥의 글꼴로 잰 값에서 얻은 글자의 너비(글자 크기에 대한 비). */
const widthOf = (text: string, size: number): number =>
  [...text].reduce((sum, c) => sum + (/[가-힣]/.test(c) ? 0.87 : /[ .,’'()]/.test(c) ? 0.28 : c < '\u2000' ? 0.5 : 1), 0) * size;

describe.each(LANGS)('%s — 네 언어의 높이가 같게 글이 자리에 든다', (lang) => {
  it.each(Object.keys(STATES))('%s', (state) => {
    const { title, line = '', note = '', link, act } = show(STATES[state], lang);
    for (const text of [title, line, note, link?.label ?? '', act?.label ?? '']) expect(text).not.toMatch(/^ui:|\{\{/);
    expect(widthOf(title, 15)).toBeLessThanOrEqual(WIDE);
    expect(widthOf(line, 13)).toBeLessThanOrEqual(WIDE);
    // 낱말에서 끊으면 첫 줄의 끝이 조금 빈다.
    expect(widthOf(note, 13)).toBeLessThanOrEqual(WIDE * 1.92);
    expect(widthOf(act?.label ?? '', 15)).toBeLessThanOrEqual(IN_BUTTON);
  });
});
