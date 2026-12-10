// stores/version-store.ts — 버전·업데이트 상태 단일 SSoT (태스크 #6 / Phase2-a, update-flow 3단계)
//
// 배경(버그 #6): 배지(사이드바 footer)와 확인 창(AppShell 오버레이)이 서로 다른 위치에서 같은 버전 정보를 쓴다.
//   단일 폴러(AppShell useVersionCheck)와 업데이트 흐름 훅(use-update-flow)이 이 스토어에 쓰고, 배지·창·띠·설정은 읽기만 한다.
//
// update: 서버 판정 + 데스크톱 앱 다리를 합친 최종 UpdateInfo(update-model mergeDesktop). 배지 view.badge 도 이 값 기준.
// dialogOpen·dialogAuto: 확인 창 열림, 그리고 자동으로 열렸는가("나중에" 아래 안내 한 줄은 자동으로 열렸을 때만).
//
// 레이어: stores(in-memory, 휘발) — app-store/sse-store 와 동형. persist 비대상(폴링으로 곧 갱신).

import { create } from 'zustand';
import type { UpdateInfo } from '@spyglass/types';
import type { VersionPayload, VersionViewState } from '../features/dashboard/version-check-controller';
import { resolveUpdateInfo } from '../features/update/update-model';

export interface VersionStoreState {
  /** 배지 뷰모델(상태 + 버전). badge 는 앱 다리까지 합친 값. */
  view: VersionViewState;
  /** 최신 /api/version payload. */
  cache: VersionPayload | null;
  /** shallow clone 표지(DashboardWarning 결선). */
  isShallow: boolean;
  /** 최종 업데이트 상태(서버 + 앱 다리). */
  update: UpdateInfo;
  /** 데스크톱 앱 안인가 — 확인 창 문구·주 버튼. */
  inApp: boolean;
  /** 업데이트 확인 창 — 사이드바 배지(트리거)와 AppShell 창(오버레이)이 위치 분리돼 스토어로 공유. */
  modalOpen: boolean;
  /** 이 창이 자동으로(처음 발견한 버전) 열렸는가. */
  dialogAuto: boolean;
  /** 단일 폴러(AppShell useVersionCheck)가 폴링 결과를 기록. */
  setVersion: (next: { view: VersionViewState; cache: VersionPayload | null; isShallow: boolean }) => void;
  /** 업데이트 흐름 훅이 최종 상태를 기록. */
  setUpdate: (update: UpdateInfo, inApp: boolean) => void;
  openModal: (auto?: boolean) => void;
  closeModal: () => void;
  /**
   * 지금 다시 확인 — 단일 폴러(AppShell useVersionCheck)가 넣는다. 설정 화면 [다시 확인] 이 불러 배지까지 같은 값으로 바꾼다.
   * AppShell 밖(테스트·폴러 없음)에서는 아무것도 하지 않고 끝난다.
   */
  recheckNow: () => Promise<void>;
  setRecheckNow: (fn: () => Promise<void>) => void;
}

export const useVersionStore = create<VersionStoreState>((set) => ({
  view: { badge: 'loading' },
  cache: null,
  isShallow: false,
  update: resolveUpdateInfo(null),
  inApp: false,
  modalOpen: false,
  dialogAuto: false,
  setVersion: ({ view, cache, isShallow }) => set({ view, cache, isShallow }),
  setUpdate: (update, inApp) => set({ update, inApp }),
  openModal: (auto = false) => set({ modalOpen: true, dialogAuto: auto }),
  closeModal: () => set({ modalOpen: false, dialogAuto: false }),
  recheckNow: () => Promise.resolve(),
  setRecheckNow: (fn) => set({ recheckNow: fn }),
}));
