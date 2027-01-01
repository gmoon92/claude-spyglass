/** components/panels/PanelButton.tsx — 창 머리의 패널 단추. 장면은 자리만 주고 이것을 놓는다. */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../themes/theme-store';
import { panels } from './list';
import { PanelMenu, type PanelMenuItem } from './PanelMenu';
import { onPanels, togglePanel, unfoldPanels, useNarrow, usePanelsStore } from './panels-store';
import type { PanelPlace, PanelScene } from './types';
import './panels.css';

/** 지금 보이는 장면의 단추. 숨겨 둔 장면의 것은 그려지지 않아 초점을 받지 못한다. */
export const buttonId = (scene: PanelScene): string => `panels-button-${scene}`;

export function PanelButton({ scene, place }: { scene: PanelScene; place: PanelPlace }): ReactElement | null {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const narrow = useNarrow();
  const state = usePanelsStore();
  const mine = panels.filter((p) => p.scenes.includes(scene));
  if (mine.length === 0) return null;
  const on = onPanels(state, scene);
  const items: PanelMenuItem[] = mine.map((p) => {
    const checked = on.includes(p);
    const why = checked ? null : p.blocked?.(place);
    return {
      key: p.id, name: t(p.titleKey), what: t(why ?? p.whatKey), checked, blocked: Boolean(why),
      pick: () => { togglePanel(scene, p.id); if (!checked) unfoldPanels(true); },
    };
  });
  if (narrow && on.length > 0) {
    items.unshift({ key: '', name: t(state.unfolded ? 'ui:panels.fold' : 'ui:panels.unfold'), pick: () => unfoldPanels(!state.unfolded) });
  }
  return <span id={buttonId(scene)} {...attributes}><PanelMenu label={t('ui:panels.title')} icon={<PanelIcon />} items={items} className="panels-button" /></span>;
}

const PanelIcon = (): ReactElement => (
  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4H4.5A1.5 1.5 0 0 0 3 5.5v9A1.5 1.5 0 0 0 4.5 16H10" /><rect className="fill" x="12" y="3" width="5.5" height="14" rx="1.6" /></svg>
);
