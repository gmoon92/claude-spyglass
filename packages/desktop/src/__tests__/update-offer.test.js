/**
 * update-offer.test.js — "알림 → 클릭해야 설치·재시작" 업데이트 제안 상태(사용자 결정 2026-12-10).
 *
 * 사용자 요구: "업데이트가 있으면 알림이 있고, 누르면 바로 업데이트. 갑자기 꺼지고 바로 업데이트하면 안 된다."
 *
 * 단정:
 *   - 새 버전을 찾으면 제안만 기록한다(설치 없음). 같은 버전은 알림을 한 번만 띄운다.
 *   - 제안이 바뀌면 구독자(메뉴·화면)에 알린다. 화면에 보낼 상태는 { available, version, installing }.
 *   - 메뉴 항목 문구는 버전과 "다시 시작" 을 담는다(시스템 언어, desktop-text.test.js). 제안이 없으면 항목이 없다.
 *   - tap 이 아는 버전이 최신 릴리스 이상일 때만 준비됨(isTapReady).
 */

import { describe, expect, it } from 'bun:test';
import { createUpdateOffer, updateMenuLabel, serverUpdateMenuLabel } from '../main/update-offer.js';
import { isTapReady } from '../main/update-retry.js';

const offer = (version = '4.16.0') => ({ version, html_url: `https://example.invalid/v${version}` });

describe('createUpdateOffer', () => {
  it('처음에는 제안이 없다', () => {
    const o = createUpdateOffer();
    expect(o.get()).toBeNull();
    expect(o.rendererState()).toEqual({ available: false, version: null, installing: false });
  });

  it('제안을 기록하면 구독자에 알리고, 같은 버전을 다시 기록해도 알리지 않는다', () => {
    const o = createUpdateOffer();
    const seen = [];
    o.subscribe((s) => seen.push(s));
    expect(o.set(offer())).toBe(true);
    expect(o.set(offer())).toBe(false);
    expect(seen).toEqual([{ available: true, version: '4.16.0', installing: false }]);
  });

  it('알림은 버전마다 한 번', () => {
    const o = createUpdateOffer();
    expect(o.shouldNotify('4.16.0')).toBe(true);
    expect(o.shouldNotify('4.16.0')).toBe(false);
    expect(o.shouldNotify('4.16.1')).toBe(true);
  });

  it('설치 중 표시를 화면 상태에 싣는다', () => {
    const o = createUpdateOffer();
    const seen = [];
    o.set(offer());
    o.subscribe((s) => seen.push(s));
    o.setInstalling(true);
    expect(seen.at(-1)).toEqual({ available: true, version: '4.16.0', installing: true });
  });

  it('구독 해제', () => {
    const o = createUpdateOffer();
    const seen = [];
    const off = o.subscribe((s) => seen.push(s));
    off();
    o.set(offer());
    expect(seen).toHaveLength(0);
  });
});

describe('updateMenuLabel', () => {
  it('제안이 있으면 버전과 "누르면 업데이트 후 다시 시작"', () => {
    expect(updateMenuLabel(offer('4.16.0'), 'ko')).toBe('새 버전(v4.16.0)으로 업데이트 (앱 다시 시작)');
  });
  it('없으면 null(메뉴 항목 없음)', () => {
    expect(updateMenuLabel(null)).toBeNull();
  });
});

describe('isTapReady', () => {
  it('tap 이 아는 버전이 최신 이상이면 준비됨', () => {
    expect(isTapReady('4.16.0', 'v4.16.0')).toBe(true);
    expect(isTapReady('4.16.1', '4.16.0')).toBe(true);
  });
  it('tap 이 옛 버전이거나 모르면 준비 안 됨', () => {
    expect(isTapReady('4.15.0', '4.16.0')).toBe(false);
    expect(isTapReady(null, '4.16.0')).toBe(false);
  });
});

describe('serverUpdateMenuLabel — brew services 서버 맞추기도 알림 → 클릭(사용자 결정을 서버에도 적용)', () => {
  it('서버 버전과 "누르면 업데이트 후 서버 다시 시작"', () => {
    expect(serverUpdateMenuLabel({ version: '4.15.0', html_url: '' }, 'ko')).toBe('서버(v4.15.0)를 앱과 같은 버전으로 맞추기 (서버 다시 시작)');
  });
  it('없으면 null', () => {
    expect(serverUpdateMenuLabel(null)).toBeNull();
  });
});
