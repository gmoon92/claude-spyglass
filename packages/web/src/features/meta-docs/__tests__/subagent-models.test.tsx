/**
 * F4 — 서브에이전트 실제 모델: /api/stats/subagents 읽기·에이전트별 요약·카탈로그 에이전트 행 칩.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MetaDocsCatalog } from '../MetaDocsCatalog';
import { fetchSubagentModels, summarizeAgentModels, summarizeAgentTokens, type SubagentUsageRow } from '../subagent-models';
import type { MetaDocRow } from '../meta-docs-sort';

const row = (agent_type: string, model: string, runs: number): SubagentUsageRow => ({ agent_type, model, runs });

describe('summarizeAgentModels', () => {
  it('에이전트별로 모으고 실행 수 내림차순, 출처만 다른 같은 모델은 합친다', () => {
    const m = summarizeAgentModels([
      row('Explore', 'claude-haiku-4-5-20251001', 3),
      row('Explore', 'claude-sonnet-4-6', 5),
      row('Explore', 'claude-haiku-4-5-20251001', 4),
      row('designer', 'claude-opus-4-7', 1),
    ]);
    expect(m.get('Explore')).toEqual([
      { model: 'claude-haiku-4-5-20251001', runs: 7 },
      { model: 'claude-sonnet-4-6', runs: 5 },
    ]);
    expect(m.get('designer')).toEqual([{ model: 'claude-opus-4-7', runs: 1 }]);
  });

  it("모델·에이전트를 모르는 행과 실행 0 행은 뺀다", () => {
    const m = summarizeAgentModels([row('Explore', 'unknown', 2), row('unknown', 'claude-opus-4-7', 1), row('Plan', 'claude-opus-4-7', 0)]);
    expect(m.size).toBe(0);
  });
});

describe('fetchSubagentModels', () => {
  const realFetch = globalThis.fetch;
  let calls: string[] = [];
  beforeEach(() => { calls = []; });
  afterEach(() => { globalThis.fetch = realFetch; });
  const mock = (res: () => Response): void => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return res();
    }) as unknown as typeof fetch;
  };

  it('기간·프로젝트를 쿼리로 보내고 행을 돌려준다', async () => {
    mock(() => new Response(JSON.stringify({ success: true, data: [row('Explore', 'claude-haiku-4-5', 2)], meta: { total: 1 } })));
    const out = await fetchSubagentModels({ project: 'proj a', from: 10, to: 20 });
    expect(calls[0]).toBe('/api/stats/subagents?from=10&to=20&project=proj+a');
    expect(out).toHaveLength(1);
  });

  it('전체 기간·전체 프로젝트면 쿼리가 없다', async () => {
    mock(() => new Response(JSON.stringify({ success: true, data: [] })));
    await fetchSubagentModels({ project: null });
    expect(calls[0]).toBe('/api/stats/subagents');
  });

  it('HTTP 오류·형식 오류는 []', async () => {
    mock(() => new Response('{}', { status: 500 }));
    expect(await fetchSubagentModels({ project: null })).toEqual([]);
    mock(() => new Response(JSON.stringify({ success: true, data: [{ agent_type: 1 }] })));
    expect(await fetchSubagentModels({ project: null })).toEqual([]);
  });
});

describe('MetaDocsCatalog — 에이전트 행 실제 모델 칩', () => {
  const ROWS: MetaDocRow[] = [
    { id: 1, type: 'agent', name: 'Explore', source: 'projectSettings', source_root: '/p', invocations: 12, last_used_at: 1, total_tokens: 0 },
    { id: 2, type: 'skill', name: 'Explore-skill', source: 'projectSettings', source_root: '/p', invocations: 1, last_used_at: 1, total_tokens: 0 },
    { id: 3, type: 'agent', name: 'designer', source: 'projectSettings', source_root: '/p', invocations: 2, last_used_at: 1, total_tokens: 0 },
  ];
  const models = summarizeAgentModels([
    row('Explore', 'claude-haiku-4-5-20251001', 7),
    row('Explore', 'claude-sonnet-4-6', 5),
    row('Explore-skill', 'claude-opus-4-7', 1),
  ]);

  it('가장 많이 돈 모델 칩 + 다른 모델 수, 툴팁에 모델별 실행 수', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} agentModels={models} />);
    const explore = html.slice(html.indexOf('data-name="Explore"'), html.indexOf('data-name="Explore-skill"'));
    expect(explore).toMatch(/class="model-chip model-chip-haiku model-chip-mini ds-chip"[^>]*>Haiku 4\.5</);
    expect(explore).toContain('>+1<');
    expect(explore).toContain('data-tip="ui:meta-docs-view.agent-models-tip"');
  });

  it('Fable 은 분류표대로 Fable 칩과 라벨로 보인다', () => {
    const fable = summarizeAgentModels([row('designer', 'claude-fable-5-2', 2)]);
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} agentModels={fable} />);
    expect(html).toMatch(/model-chip-fable model-chip-mini ds-chip"[^>]*>Fable 5\.2</);
  });

  it('Mythos 도 분류표대로, 모르는 새 패밀리는 중립(other) 칩에 추정 이름으로 보인다', () => {
    const mythos = summarizeAgentModels([row('designer', 'claude-mythos-5', 2)]);
    expect(renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} agentModels={mythos} />))
      .toMatch(/model-chip-mythos model-chip-mini ds-chip"[^>]*>Mythos 5</);
    const other = summarizeAgentModels([row('designer', 'claude-nova-6-1', 2)]);
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} agentModels={other} />);
    expect(html).toMatch(/model-chip-other model-chip-mini ds-chip"[^>]*>Nova 6\.1</);
    expect(html).not.toContain('model-chip-unknown');
  });

  it('에이전트가 아닌 행·기록 없는 에이전트·데이터 없음은 칩이 없다', () => {
    const html = renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} agentModels={models} />);
    expect(html.match(/meta-doc-agent-model"/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<MetaDocsCatalog rows={ROWS} />)).not.toContain('meta-doc-agent-model');
  });
});

describe('summarizeAgentTokens — 하위 작업 실사용 토큰(M-6)', () => {
  it('에이전트별로 모델을 합쳐 토큰과 실행 수를 더한다(unknown 제외)', () => {
    const out = summarizeAgentTokens([
      { agent_type: 'Explore', model: 'claude-haiku-5-5', runs: 2, tokens_total: 100, tokens_input: 1, tokens_output: 2, cache_creation_tokens: 3, cache_read_tokens: 94 },
      { agent_type: 'Explore', model: 'claude-opus-5-5', runs: 1, tokens_total: 50, tokens_input: 5, tokens_output: 5, cache_creation_tokens: 0, cache_read_tokens: 40 },
      { agent_type: 'unknown', model: 'x', runs: 1, tokens_total: 9 },
    ]);
    expect(out.get('Explore')).toEqual({ runs: 3, total: 150, input: 6, output: 7, cacheWrite: 3, cacheRead: 134 });
    expect(out.has('unknown')).toBe(false);
  });
});
