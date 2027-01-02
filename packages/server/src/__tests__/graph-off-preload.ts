/** 소스로 켠 서버를 설치본처럼 그래프를 쓰지 않게 한다 — bun --preload 로 준다. */
Bun.plugin({
  name: 'graph-off',
  setup(build) {
    build.onLoad({ filter: /storage-graph[\\/]src[\\/]runtime[\\/]enabled\.ts$/ }, () => ({
      loader: 'ts',
      contents: 'export const IS_COMPILED = false; export const GRAPH_ENABLED = false;',
    }));
  },
});
