/** components/panels/types.ts — 패널 하나의 약속. list.tsx 의 목록에 더하면 생긴다. */
import type { ReactNode } from 'react';
import type { Picked } from '../../themes/types';

export type PanelScene = 'today' | 'talk' | 'docs' | 'trim';

/** 장면이 지금 보이는 것. 패널은 이것만 보고 무엇을 읽을지 정한다. */
export interface PanelPlace {
  talkId?: string | null;
  /** 「자세히」에서 고른 요청. 고르지 않았으면 null. */
  turnId?: string | null;
  /** 이 대화의 그 요청을 여는 주소. */
  turnPath?: (turnId: string) => string;
  /** 그 도구(TalkTool.key)가 모든 대화에서 최근 30일에 실패한 요청들. 「문서」의 목록을 그대로 쓰고, 함께 온 수를 onCount 로 알린다. */
  toolErrors?: (tool: string, onCount: (count: number) => void) => ReactNode;
  project?: string | null;
  /** 고른 기간. 시각은 ms. */
  from?: number;
  to?: number;
  /** 패널의 줄을 눌렀을 때. 그림에서 누른 것과 같은 기록이다. */
  onOpen?: (picked: Picked) => void;
}

export interface Panel {
  id: string;
  titleKey: string;
  /** 무엇을 알려 주는지 한 줄. */
  whatKey: string;
  scenes: readonly PanelScene[];
  /** 처음부터 켜 두나. delegated 는 다른 Claude 에게 일을 맡긴 기록이 있을 때만. */
  first?: true | 'delegated';
  /** 지금 켤 수 없으면 그 까닭의 열쇠. 이미 가진 것만 보고 답한다. 여기서 읽지 않는다. */
  blocked?: (place: PanelPlace) => string | null;
  /** 크게 여는 길. 있으면 제목이 단추가 된다. go 로 연 화면은 닫으면 이 장면으로 돌아온다. */
  open?: (place: PanelPlace, go: (path: string) => void) => void;
  /** 켠 동안에만 불린다. 읽기는 이 안에서 PanelRead 로 한다. go 는 open 의 것과 같다. */
  render: (place: PanelPlace, go: (path: string) => void) => ReactNode;
}
