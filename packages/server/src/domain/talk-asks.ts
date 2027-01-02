/**
 * 대화의 「자세히」를 만든다 — 내가 한 부탁을 가려 차례를 세우고, 부탁마다 한 일을 붙인다.
 *
 * 부탁 하나의 범위는 그때부터 다음 내 부탁 앞까지다. 그 사이에 자동으로 이어 간 턴의 일도 그 부탁의 일이다.
 * 호출 흐름: routes/talk-asks.ts → 여기 → storage queries/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import {
  getAskDid, getAskSteps, getLastMainRequestId, getProxyRequestById, getTalk, getTalkLengthBars, getTalkTurn, hasAnswered, listAskCandidates,
  reconstructProxyPayloadText, turnStartedAt, type TurnInput,
} from '@spyglass/storage';
import { currentBasis, detectCurrentContext } from '@spyglass/metrics';
import type { AskDid, TalkAsk, TalkDidResponse, TalkLengthResponse, TalkRawResponse, TalkStepsResponse, TalkTurn, TurnAsk } from '@spyglass/types';
import { hideAndCut, stripToolNotices } from '@spyglass/types';
import { promptHead, promptInputOf } from '../hook/prompt-origin';
import { findStops } from './transcript-stop';
import { pickFirstHumanPrompt } from './session-title';

/** 화면이 한 번에 그릴 수 있는 만큼. 긴 대화의 글은 수 MB 다. */
const RAW_MAX = 20_000;
const NOTICE_MAX = 200;

/** 내가 한 부탁, 앞선 것부터. 글이 없는 것(그림만 보낸 것)은 보일 말이 없어 뺀다. */
export function listAsks(db: Database, sessionId: string): TalkAsk[] {
  return listAskCandidates(db, sessionId).flatMap((c) => {
    const mine = pickFirstHumanPrompt([c]);
    return mine ? [{ id: c.request_id, turnId: c.turn_id, at: c.timestamp, text: mine.text }] : [];
  });
}

/** 마지막 부탁은 한 일보다 지금 상태가 먼저다. */
export function didOf(db: Database, sessionId: string, now: number): TalkDidResponse['did'] {
  const asks = listAsks(db, sessionId);
  const did: Record<string, AskDid> = Object.fromEntries(getAskDid(db, sessionId, asks));
  const last = asks.at(-1);
  const talk = last && getTalk(db, now, sessionId);
  if (!last || !talk || talk.state === 'answered') return did;
  // 치운 물음은 종류를 모르니 한 일을 그대로 둔다.
  const state = talk.state === 'waiting' ? talk.waiting?.kind : talk.state !== 'ended' ? talk.state : hasAnswered(db, sessionId) ? undefined : 'stopped';
  if (state) did[last.id] = state;
  return did;
}

export function stepsOf(db: Database, sessionId: string, turn: string, now: number): TalkStepsResponse | null {
  const asks = listAsks(db, sessionId);
  const i = indexOfTurn(db, sessionId, asks, turn);
  const ask = asks[i];
  if (!ask) return null;
  const next = asks[i + 1];
  const found = getAskSteps(db, sessionId, { from: ask.at, to: next?.at ?? null });
  const waiting = next ? null : getTalk(db, now, sessionId)?.waiting;
  if (waiting?.text && (waiting.kind === 'permission' || waiting.kind === 'question')) found.steps.push({ kind: waiting.kind, text: waiting.text });
  return { ask: ask.id, ...found };
}

/** 내가 한 말부터 그 답까지. 묶음의 어느 차례를 물어도 같다. */
export function turnOf(db: Database, sessionId: string, turnId: string): TalkTurn | null {
  const found = getTalkTurn(db, sessionId, turnId, findStops);
  if (!found) return null;
  const { inputs, own, ...turn } = found;
  const isMine = (i: TurnInput): boolean => promptInputOf({ stored_origin: i.origin, stored_instruction: null }, i.text).origin === 'human';
  const mine = inputs.filter(isMine);
  const asks = own.flatMap((id): TurnAsk[] => {
    // 한 차례에 이어 친 말도 그 차례의 내 말이다.
    const said = mine.filter((i) => i.turnId === id);
    const text = said.map((i) => stripToolNotices(promptHead(i.text ?? '')).trim()).filter((x) => x !== '').join('\n\n');
    return said.length === 0 ? [] : [{ turnId: id, at: said[0]!.at, text: text || null }];
  });
  const first = asks[0];
  const notices = first ? inputs.filter((i) => i.at >= first.at && !isMine(i)).map((i) => ({ at: i.at, text: noticeLine(i.text ?? '') })) : [];
  // 알림이 깨운 일 사이에 내가 말했으면 걸린 시간은 내 말부터 센다. 쓴 양은 묶음의 것 그대로다.
  const ms = first && turn.ms !== null ? turn.at + turn.ms - first.at : turn.ms;
  return { ...turn, ms: ms !== null && ms >= 0 ? ms : null, to: turn.index + Math.max(0, own.indexOf(asks.at(-1)?.turnId ?? '')), origin: first ? 'human' : 'auto', asks, notices };
}

/** 알림에서 읽을 만한 첫 줄. 작업 알림은 무엇이 끝났는지 summary 에 적힌다. */
function noticeLine(text: string): string {
  const body = promptHead(text);
  const line = (/<summary>([\s\S]*?)<\/summary>/.exec(body)?.[1] ?? body).replace(/<[^>]*>/g, ' ').split('\n').map((x) => x.trim()).find((x) => x !== '');
  return hideAndCut(line ?? '', NOTICE_MAX);
}

/** 한 턴에 부탁이 둘이면 뒤의 것이다. 자동으로 이어 간 턴이면 그 앞의 부탁이다. 모르는 턴이면 -1. */
function indexOfTurn(db: Database, sessionId: string, asks: TalkAsk[], turn: string): number {
  const exact = asks.findLastIndex((a) => a.id === turn || a.turnId === turn);
  if (exact >= 0) return exact;
  const at = turnStartedAt(db, sessionId, turn);
  return at === null ? -1 : asks.findLastIndex((a) => a.at <= at);
}

export function lengthOf(db: Database, sessionId: string): TalkLengthResponse {
  const c = detectCurrentContext(db, sessionId);
  const known = c.latest_context_tokens > 0 && !c.awaiting_post_compact;
  return { share: known ? c.latest_pct : null, basis: known ? currentBasis(c) : null, stage: c.stage, bars: getTalkLengthBars(db, sessionId) };
}

/** 마지막으로 보낸 글의 끝부분. 메시지를 도중에 자르지 않는다. */
export function rawOf(db: Database, sessionId: string): TalkRawResponse {
  const id = getLastMainRequestId(db, sessionId);
  const row = id === null ? null : getProxyRequestById(db, id);
  const messages = row ? messagesOf(reconstructProxyPayloadText(db, row).text) : [];
  if (messages.length === 0) return { text: null, cut: false };
  const kept: string[] = [];
  let size = 0;
  for (const m of messages.toReversed()) {
    const text = JSON.stringify(m, null, 2);
    size += text.length;
    if (size > RAW_MAX && kept.length > 0) break;
    kept.unshift(hideAndCut(text, RAW_MAX));
  }
  return { text: kept.join(',\n'), cut: kept.length < messages.length || size > RAW_MAX };
}

function messagesOf(text: string | null): unknown[] {
  try {
    const { messages } = JSON.parse(text ?? '{}') as { messages?: unknown };
    return Array.isArray(messages) ? messages : [];
  } catch {
    return [];
  }
}
