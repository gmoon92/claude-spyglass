/** components/panels/this-computer/talk-words.ts — 대화의 이름과 하는 일. 가리기를 여기서 거른다. 비밀값은 서버가 가려 보낸다. */
import { useTranslation } from 'react-i18next';
import type { ComputerTalk } from '@spyglass/types';
import { usePrivacyAlias } from '../../../lib/privacy-alias';

export function useTalkWords(): (talk: ComputerTalk) => { name: string; doing: string | null } {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  return ({ aliasNo, name, doing }) => ({
    name: name === null ? t('ui:talks.file.no-ask') : alias.session(aliasNo, name),
    doing: doing === null ? null : alias.content(doing),
  });
}
