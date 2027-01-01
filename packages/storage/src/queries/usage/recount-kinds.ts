/** 뒤에서 다시 세는 종류 — 새 종류는 여기에 한 줄 더한다. 쓰기 Worker(server runtime/usage-worker.ts)가 차례로 비운다. */
import { FIND_RECOUNT } from '../find-texts';
import { TOOL_HOURS_RECOUNT } from '../request/tool-hours';
import { USAGE_RECOUNT } from './api-calls';
import type { RecountKind } from './recount-queue';

export const RECOUNT_KINDS: RecountKind[] = [USAGE_RECOUNT, TOOL_HOURS_RECOUNT, FIND_RECOUNT];
