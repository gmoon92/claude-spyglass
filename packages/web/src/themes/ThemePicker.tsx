/** themes/ThemePicker.tsx — 테마 고르기. 작은 그림과 이름이 함께 단추다. 고르면 새로 고치지 않고 바로 바뀐다. 고를 것이 둘이 안 되면 그리지 않는다. */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { chooseTheme, themeNames, useTheme, useThemeStore } from './theme-store';
import { ThemeThumb } from './ThemeThumb';
import './theme-picker.css';

/** 이름의 열쇠. 모르는 폴더는 폴더 이름을 그대로 쓴다. */
export const THEME_NAME_KEYS: Record<string, string> = { clock: 'ui:themes.clock', landscape: 'ui:themes.landscape', stone: 'ui:themes.stone', tree: 'ui:themes.tree' };
/** 처음 켰을 때의 것이 맨 앞이다. */
const ORDER = ['landscape', 'stone', 'clock', 'tree'];
const placeOf = (name: string): number => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);

export function ThemePicker(): ReactElement | null {
  const { t } = useTranslation();
  const { name } = useTheme();
  const chosen = useThemeStore((s) => s.chosen) ?? name;
  const names = themeNames().sort((a, b) => placeOf(a) - placeOf(b));
  if (names.length < 2) return null;
  return (
    <div className="theme-picker" role="group" aria-label={t('ui:themes.title')}>
      {names.map((n) => (
        <button key={n} type="button" data-pick-theme={n} aria-pressed={n === chosen} onClick={() => chooseTheme(n)}>
          <ThemeThumb name={n} />
          <span>{THEME_NAME_KEYS[n] ? t(THEME_NAME_KEYS[n]) : n}</span>
        </button>
      ))}
    </div>
  );
}
