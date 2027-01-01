/**
 * stores/help-store.ts — 도움말 창이 열려 있나
 *
 * 여는 곳이 둘(설정의 단추, `?` 키)이고 창은 셸이 그려서 화면 밖에 둔다.
 */
import { create } from 'zustand';

export const useHelpStore = create<{ open: boolean; toggle: () => void; close: () => void }>()((set) => ({
  open: false,
  toggle: () => set((s) => ({ open: !s.open })),
  close: () => set({ open: false }),
}));
