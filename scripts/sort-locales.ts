#!/usr/bin/env bun
/**
 * sort-locales.ts — 웹 언어리소스(packages/web/locales/<lang>/<ns>.json)를 키 순서 규칙대로 정렬한다.
 *   규칙·형식: packages/web/src/lib/locale-order.ts (첫 접두어 묶음 → 묶음 안 알파벳 순). 키·값은 그대로.
 *
 * 사용:
 *   bun scripts/sort-locales.ts           정렬해 덮어쓴다(바뀐 파일만 쓴다).
 *   bun scripts/sort-locales.ts --check   쓰지 않고, 규칙을 어긴 파일이 있으면 목록을 보이고 exit 1.
 * 언제: 새 키는 손으로 묶음 안 알파벳 자리에 넣는다. 충돌을 손으로 푼 뒤나 한꺼번에 맞출 때 이 스크립트를 돌린다.
 *   중첩 JSON(평평하지 않은 파일)은 다루지 않는다 — 만나면 멈춘다.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatLocaleFile } from '../packages/web/src/lib/locale-order';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = join(ROOT, 'packages', 'web', 'locales');
const check = process.argv.includes('--check');

const changed: string[] = [];
for (const lang of readdirSync(LOCALES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
  for (const file of readdirSync(join(LOCALES, lang)).filter((f) => f.endsWith('.json')).sort()) {
    const path = join(LOCALES, lang, file);
    const raw = readFileSync(path, 'utf8');
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const nested = Object.entries(obj).find(([, v]) => typeof v !== 'string');
    if (nested) {
      console.error(`[sort-locales] ${lang}/${file}: 평평하지 않은 키 "${nested[0]}" — 이 스크립트는 평평한 파일만 다룬다`);
      process.exit(2);
    }
    const next = formatLocaleFile(obj as Record<string, string>);
    if (next !== raw) {
      changed.push(`${lang}/${file}`);
      if (!check) writeFileSync(path, next);
    }
  }
}

if (check) {
  if (changed.length) {
    console.error(`[sort-locales] 순서 규칙을 어긴 파일 ${changed.length}개: ${changed.join(', ')} — bun scripts/sort-locales.ts 로 맞추세요`);
    process.exit(1);
  }
  console.log('[sort-locales] 모든 언어리소스가 순서 규칙을 지킨다');
} else {
  console.log(changed.length ? `[sort-locales] 정렬함: ${changed.join(', ')}` : '[sort-locales] 바꿀 것 없음');
}
