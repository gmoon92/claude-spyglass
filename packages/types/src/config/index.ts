/**
 * config — spyglass 설정의 새 구조(Spring application.yml + @ConfigurationProperties 와 같은 모양).
 *
 *   schema.ts              항목·도메인 선언 틀, yml 경로 → 환경변수 이름 규칙
 *   domains/*.ts           도메인별 키·기본값·설명·옛 환경변수 이름(server, paths, storage, graph, crypto, logging, hook, tui, release)
 *   app-config.ts          타입 있는 도메인 설정 객체(config.storage.retentionDays) — 소비 코드는 이것만 쓴다
 *   registry.ts            도메인 목록 + 펼친 항목 목록 + SettingKey 타입
 *   loader.ts              환경변수(새 > 옛) > application.yml > spyglass.properties > 기본값 해석
 *   template.ts            기본 application.yml 본문
 *   ensure-config-file.ts  처음 실행 때 application.yml 만들기(덮어쓰지 않음, properties 이전)
 *
 * 기존 공개 API(setting/settingInt/...)는 ../settings.ts 가 이 위에 얇게 얹은 호환층이다.
 */

export * from './schema';
export * from './registry';
export * from './loader';
export * from './template';
export * from './ensure-config-file';
export * from './app-config';
export { DEFAULT_SPYGLASS_PORT } from './domains/server';
