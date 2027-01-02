/** features/docs/trim/CopyAsk.tsx — Claude 에게 보낼 글을 복사하는 단추. 이름을 가리는 동안에는 복사하지 않는다. */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/kit/Icon';

const COPIED_MS = 1600;

export function CopyAsk({ text, name, look, onCopied }: { text: string; name: string; look: 'main' | 'text'; onCopied?: () => void }): ReactElement {
  const { t } = useTranslation();
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (said === null) return undefined;
    const id = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(id);
  }, [said]);
  const copy = (): void => void navigator.clipboard.writeText(text).then(() => { setSaid('ui:session-head.copied'); onCopied?.(); }, () => setSaid('ui:now.copy-failed'));
  return <button type="button" className={`kit-btn ${look}`} aria-live="polite" onClick={copy}><Icon name={said === 'ui:session-head.copied' ? 'done' : 'copy'} />{said === null ? name : t(said)}</button>;
}
