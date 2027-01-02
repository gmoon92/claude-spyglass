/** components/panels/list.tsx — 패널의 목록. 여기 적힌 차례로 고르는 메뉴에 서고, 처음 켜 두는 것도 이 차례로 쌓인다. */
import { TODAY_COMPUTER_PATH, TODAY_PANELS } from '../../lib/scene-path';
import { FollowPanel, followBlocked } from './follow/FollowPanel';
import { FOLLOW_ID } from './follow/id';
import { HookToolsPanel } from './hook-tools/HookToolsPanel';
import { HOOK_TOOLS_PATH } from './hook-tools/hook-words';
import { LastWeekPanel } from './LastWeekPanel';
import { later } from './later';
import { LimitPanel } from './LimitPanel';
import { MadePanel } from './made-files/MadePanel';
import { ReadsPanel } from './ReadsPanel';
import { ToolsPanel } from './ToolsPanel';
import { SavingsPanel } from './savings/SavingsPanel';
import { SentPanel } from './SentPanel';
import { SubagentsPanel, subagentsBlocked } from './SubagentsPanel';
import { savingsPath } from './savings/savings-words';
import { ComputerPanel } from './this-computer/ComputerPanel';
import type { Panel } from './types';

// 「문서」의 패널은 켤 때 불러온다.
const PairsPanel = later(() => import('../../features/docs/panels/PairsPanel').then((m) => m.PairsPanel));
const LoadedPanel = later(() => import('../../features/docs/panels/LoadedPanel').then((m) => m.LoadedPanel));
const AgainPanel = later(() => import('../../features/docs/panels/AgainPanel').then((m) => m.AgainPanel));
const TrimPanel = later(() => import('../../features/docs/trim/TrimPanel').then((m) => m.TrimPanel));
const ProjectsPanel = later(() => import('../../features/docs/panels/ProjectsPanel').then((m) => m.ProjectsPanel));

/** id 는 옛 주소와 알림이 켜는 이름이다(app/today-route.ts TODAY_PANELS). */
export const panels: Panel[] = [
  { id: TODAY_PANELS.running, titleKey: 'ui:mac.title', whatKey: 'ui:mac.what', scenes: ['today'], first: true, open: (_place, go) => go(TODAY_COMPUTER_PATH), render: () => <ComputerPanel /> },
  { id: 'limit', titleKey: 'ui:panels.limit-title', whatKey: 'ui:panels.limit-what', scenes: ['today'], first: true, render: () => <LimitPanel /> },
  { id: 'last-week', titleKey: 'ui:panels.week-title', whatKey: 'ui:panels.week-what', scenes: ['today'], render: () => <LastWeekPanel /> },
  { id: 'made', titleKey: 'ui:made.title', whatKey: 'ui:made.what', scenes: ['talk'], first: true, render: ({ talkId }) => <MadePanel talkId={talkId} /> },
  { id: 'tools', titleKey: 'ui:panels.tool-title', whatKey: 'ui:panels.tool-what', scenes: ['talk'], first: true, render: (place) => <ToolsPanel place={place} /> },
  { id: 'subagents', titleKey: 'ui:panels.sub-title', whatKey: 'ui:panels.sub-what', scenes: ['talk'], blocked: subagentsBlocked, render: (place) => <SubagentsPanel place={place} /> },
  { id: 'rules', titleKey: 'ui:panels.read-title', whatKey: 'ui:panels.read-what', scenes: ['talk'], render: (place, go) => <ReadsPanel place={place} go={go} /> },
  { id: 'sent', titleKey: 'ui:sent.title', whatKey: 'ui:sent.what', scenes: ['talk'], render: (place, go) => <SentPanel place={place} go={go} /> },
  { id: 'savings', titleKey: 'ui:save.title', whatKey: 'ui:save.what', scenes: ['talk'], open: ({ talkId }, go) => { if (talkId) go(savingsPath(talkId)); }, render: (place) => <SavingsPanel place={place} /> },
  { id: FOLLOW_ID, titleKey: 'ui:panels.follow-title', whatKey: 'ui:panels.follow-what', scenes: ['talk'], blocked: followBlocked, render: (place) => <FollowPanel {...place} /> },
  { id: 'with', titleKey: 'ui:panels.with-title', whatKey: 'ui:panels.with-what', scenes: ['docs'], first: true, render: () => <PairsPanel /> },
  { id: 'load', titleKey: 'ui:panels.load-title', whatKey: 'ui:panels.load-what', scenes: ['docs'], first: true, render: () => <LoadedPanel /> },
  { id: 'hook-tools', titleKey: 'ui:load.title', whatKey: 'ui:load.what', scenes: ['docs'], open: (_place, go) => go(HOOK_TOOLS_PATH), render: () => <HookToolsPanel /> },
  { id: 'again', titleKey: 'ui:docs-panels.again-title', whatKey: 'ui:docs-panels.again-what', scenes: ['docs'], render: () => <AgainPanel /> },
  { id: 'trim-todo', titleKey: 'ui:trim.todo-title', whatKey: 'ui:trim.todo-what', scenes: ['trim'], first: true, render: (_place, go) => <TrimPanel of="todo" go={go} /> },
  { id: 'trim-done', titleKey: 'ui:trim.done-title', whatKey: 'ui:trim.done-what', scenes: ['trim'], first: true, render: (_place, go) => <TrimPanel of="done" go={go} /> },
  { id: 'projects', titleKey: 'ui:docs-panels.projects-title', whatKey: 'ui:docs-panels.projects-what', scenes: ['docs'], render: () => <ProjectsPanel /> },
];
