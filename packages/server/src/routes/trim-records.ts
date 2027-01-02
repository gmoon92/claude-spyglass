/** GET /api/trim/records — 「다듬기」의 기록 쪽. 서버 안에서만 부른다(routes/trim.ts). 셈은 trim/records.ts. */
import { hideFields } from '@spyglass/types';
import { trimRecords } from '../trim/records';
import { jsonResponse, type RouteHandler } from './_shared';
import { readLongTalks } from './usage-today';

export const trimRecordsRouter: RouteHandler = (_req, db, _url, path, method) => {
  if (method !== 'GET' || path !== '/api/trim/records') return null;
  const now = Date.now();
  return jsonResponse({ success: true, data: hideFields(trimRecords(db, readLongTalks(db, now).rows, now)) });
};
