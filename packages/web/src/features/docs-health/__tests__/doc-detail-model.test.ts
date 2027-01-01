/**
 * 문서 건강 상세 — 경로 도우미와 화면 모델(5.0, 개발 대장 결정 msg_ea5851eb1121).
 *
 *  - 주소가 출처다(ADR-001): /docs/:docId 의 docId = overview.docs[].id. /docs/tools 는 상세가 아니다.
 *  - 모델은 문서 행 + 그 문서의 규칙·규칙 결과를 이름으로 묶는다(서버가 규칙을 문서 이름으로 준다).
 *  - 손볼 문서 = 놓친 턴이 있고, 넓은 규칙이 아니고, 자동 호출 대상인 규칙 문서.
 */
import { describe, it, expect } from 'vitest';
import { parseDocsHealth } from '../../../lib/docs-health-api';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { buildDocDetail, docDetailPath, docIdFromPath } from '../doc-detail-model';

const data = () => {
  const d = parseDocsHealth(mergedData());
  if (!d) throw new Error('fixture must parse');
  return d;
};

describe('docDetailPath / docIdFromPath', () => {
  it('문서 id ↔ /docs/:docId', () => {
    expect(docDetailPath(11)).toBe('/docs/11');
    expect(docIdFromPath('/docs/11')).toBe(11);
    expect(docIdFromPath('/docs/11/')).toBe(11);
  });
  it('상세가 아닌 주소는 null', () => {
    for (const p of ['/docs', '/docs/', '/docs/tools', '/docs/abc', '/docs/1.5', '/docs/-3', '/sessions/11', '/']) {
      expect(docIdFromPath(p)).toBeNull();
    }
  });
});

describe('buildDocDetail', () => {
  it('저장소마다 같은 규칙은 한 번만, 다르게 적은 규칙은 따로 보이고 저장소는 모두 안다', () => {
    const d = data();
    const push = d.rules.find((r) => r.doc === 'push')!;
    d.rules.push({ ...push, repo_root: '/w/a' }, { ...push, repo_root: '/w/b', sentence: '푸시는 다르게 적었다', broad: true });
    const m = buildDocDetail(d, 11)!;
    expect(m.rules.map((r) => r.sentence)).toEqual([push.sentence, '푸시는 다르게 적었다']);
    expect(m.repoRoots).toEqual(['/repo/hub', '/w/a', '/w/b']);
    expect(m.broad).toBe(false);
    d.rules.push({ ...push, repo_root: null });
    expect(buildDocDetail(d, 11)!.repoRoots).toEqual([]);
  });

  it('규칙 문서: 행·규칙·규칙 결과를 묶고 손볼 문서로 판정한다', () => {
    const m = buildDocDetail(data(), 11);
    expect(m?.row.name).toBe('push');
    expect(m?.rules.map((r) => r.doc)).toEqual(['push']);
    expect(m?.hit?.manual_turns).toBe(25);
    expect(m?.ratio).toEqual({ kind: 'rate', rate: 4 / 29, called: 4, total: 29 });
    expect(m?.needsFix).toBe(true);
    expect(m?.broad).toBe(false);
    expect(m?.noAuto).toBe(false);
    expect(m?.mergedLocations).toBe(2);
  });

  it('접혀 안 보이는 사본의 번호로도 같은 문서가 열린다 — 위치 번호가 없는 옛 서버 응답에서는 못 찾을 뿐이다', () => {
    const raw = mergedData() as { docs: Array<{ id: number; locations: Array<Record<string, unknown>> }> };
    expect(buildDocDetail(parseDocsHealth(raw)!, 901)).toBeNull();
    raw.docs.find((r) => r.id === 11)!.locations[1]!.id = 901;
    const d = parseDocsHealth(raw)!;
    expect(buildDocDetail(d, 901)).toEqual(buildDocDetail(d, 11));
    expect(buildDocDetail(d, 902)).toBeNull();
  });

  it('「같은 파일 N곳」은 서버가 준 실제 파일이 같은 위치 수다 — 옛 서버는 같은 파일만 묶었으므로 위치 수', () => {
    const raw = mergedData() as { docs: Array<Record<string, unknown>> };
    expect(buildDocDetail(parseDocsHealth(raw)!, 11)!.mergedLocations).toBe(2);
    raw.docs.find((r) => r.id === 11)!.same_file_locations = 1;
    expect(buildDocDetail(parseDocsHealth(raw)!, 11)!.mergedLocations).toBe(1);
  });

  it('지워진 사본의 번호로도 같은 문서가 열린다', () => {
    const raw = mergedData() as { docs: Array<Record<string, unknown>> };
    raw.docs.find((r) => r.id === 11)!.past_ids = [903, 12]; // 살아 있는 번호(12)가 먼저다
    const d = parseDocsHealth(raw)!;
    expect(buildDocDetail(d, 903)!.row.name).toBe('push');
    expect(buildDocDetail(d, 12)!.row.name).toBe('pm');
  });

  it('규칙이 없는 문서', () => {
    const m = buildDocDetail(data(), 12);
    expect(m?.rules).toEqual([]);
    expect(m?.hit).toBeNull();
    expect(m?.ratio).toEqual({ kind: 'none' });
    expect(m?.needsFix).toBe(false);
  });

  it('사례가 10 미만이면 사례 n/10', () => {
    const d = data();
    const hit = d.rule_hits.find((h) => h.doc === 'push')!;
    hit.called_turns = 2; hit.manual_turns = 3;
    expect(buildDocDetail(d, 11)?.ratio).toEqual({ kind: 'count', called: 2, total: 5, needed: 10 });
  });

  it('넓은 규칙·자동 호출 대상 아님은 손볼 문서가 아니다', () => {
    const d1 = data();
    d1.rule_hits.find((h) => h.doc === 'push')!.broad = true;
    expect(buildDocDetail(d1, 11)).toMatchObject({ broad: true, needsFix: false });
    const d2 = data();
    d2.overview!.docs.find((r) => r.id === 11)!.auto_invocable = false;
    expect(buildDocDetail(d2, 11)).toMatchObject({ noAuto: true, needsFix: false });
  });

  it('없는 id·개요 없음은 null', () => {
    expect(buildDocDetail(data(), 999)).toBeNull();
    const d = data();
    d.overview = null;
    expect(buildDocDetail(d, 11)).toBeNull();
  });
});
