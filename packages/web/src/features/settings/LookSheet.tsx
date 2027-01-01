/**
 * features/settings/LookSheet.tsx — 설정의 첫 줄 「언어와 테마」의 상세
 *
 * 읽지 못하는 말로 떠 있어도 고칠 수 있어야 한다. 그래서 언어의 이름은 늘 그 언어로 적고, 넷이 펼치지 않아도 보인다.
 * 호출 흐름: settings-words → <LookSheet/>.
 */
import type { ReactElement } from 'react';
import { LANG_LABELS } from '../../components/LangSwitcher';
import { useBrightness, type BrightnessMode } from '../../lib/brightness';
import { SUPPORTED_LANGS } from '../../lib/i18n';
import { themeNames } from '../../themes/theme-store';
import { ThemePicker } from '../../themes/ThemePicker';
import './look-sheet.css';

const MODE_KEYS: Record<BrightnessMode, string> = { system: 'ui:settings-pane.look.system', light: 'ui:settings-pane.look.light', dark: 'ui:settings-pane.look.dark' };

export function LookSheet({ t, lang, onLang }: { t: (key: string) => string; lang: string; onLang: (lang: string) => void }): ReactElement {
  const { mode, set } = useBrightness();
  return (
    <div className="look">
      <section>
        <h2>{t('ui:settings-pane.lang.name')}{lang === 'en' ? null : <> <span lang="en">Language</span></>}</h2>
        <div className="look-langs" role="group" aria-label={t('ui:settings-pane.lang.name')}>
          {SUPPORTED_LANGS.map((x) => <button key={x} type="button" lang={x} data-pick-lang={x} aria-pressed={x === lang} onClick={() => onLang(x)}>{LANG_LABELS[x] ?? x}</button>)}
        </div>
      </section>
      {themeNames().length > 1 ? <section><h2>{t('ui:themes.title')}</h2><ThemePicker /></section> : null}
      {mode === null ? null : (
        <section>
          <h2>{t('ui:settings-pane.look.brightness')}</h2>
          <div className="look-modes" role="group" aria-label={t('ui:settings-pane.look.brightness')}>
            {(Object.keys(MODE_KEYS) as BrightnessMode[]).map((x) => <button key={x} type="button" data-pick-mode={x} aria-pressed={x === mode} onClick={() => set(x)}>{t(MODE_KEYS[x])}</button>)}
          </div>
        </section>
      )}
    </div>
  );
}
