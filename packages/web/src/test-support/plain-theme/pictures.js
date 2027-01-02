// 틀을 시험하는 밋밋한 테마: 막대와 점. themes/ 밖에 있어 제품에는 들어가지 않는다.
(window.SpyTheme ??= {}).plain = (() => {
  /** boxes(values, options) 는 그릴 네모들을 준다: { x, y, w, h, color, hit? }. 뒤의 것이 위에 놓인다. */
  const draw = (boxes, alive = () => false) => (el, first, options) => {
    let values = first, o = { ...options }, spots = [], frame = 0;
    const root = document.createElement('div');
    el.replaceChildren(root);
    const paint = () => {
      const { top, right, bottom, left } = o.inset ?? { top: 0, right: 0, bottom: 0, left: 0 };
      spots = boxes(values, { ...o, width: o.width - left - right, height: o.height - top - bottom }).map((s) => ({ ...s, x: s.x + left, y: s.y + top }));
      root.replaceChildren(...spots.map(({ x, y, w, h, color, hit }) => {
        const box = document.createElement('i');
        const picked = hit && o.pick?.kind === hit.kind && o.pick.id === hit.id;
        box.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:var(${picked ? '--brand' : color})`;
        if (hit) box.dataset.hit = `${hit.kind} ${hit.id}`;
        if (hit?.at) box.dataset.at = hit.at;
        if (picked) box.dataset.picked = '';
        if (hit?.kind === 'turn' && o.lit && !o.lit.includes(hit.id)) box.dataset.dull = '';
        return box;
      }));
    };
    const step = () => { root.style.opacity = String(.9 + .1 * Math.sin(performance.now() / 300)); frame = requestAnimationFrame(step); };
    const move = () => { cancelAnimationFrame(frame); if (o.motion && alive(values)) step(); };
    paint(); move();
    return {
      update(next) { values = next; paint(); move(); },
      set(next) { Object.assign(o, next); paint(); move(); },
      hit(x, y) { const s = spots.findLast((q) => q.hit && x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h); return s ? { ...s.hit, x: s.x + s.w / 2, y: s.y } : null; },
      destroy() { cancelAnimationFrame(frame); root.remove(); },
    };
  };
  const DOT = 12;
  /** 기둥 하나: 빈 곳까지 누를 수 있는 칸 위에 층을 쌓는다. */
  const column = (i, n, parts, max, hit, { width, height }) => {
    const w = width / n, x = i * w, room = height - DOT; let y = height;
    return [{ x, y: 0, w, h: height, color: '--none', hit }, ...parts.filter(([v]) => v > 0).map(([v, color, own]) => { const h = room * v / max; y -= h; return { x: x + 1, y, w: w - 2, h, color, hit: own ?? hit }; })];
  };
  const twoDigits = (n) => String(n).padStart(2, '0');
  const dateOf = (at) => { const d = new Date(at); return `${d.getFullYear()}-${twoDigits(d.getMonth() + 1)}-${twoDigits(d.getDate())}`; };

  /** 뒤에 선 옅은 것 하나가 쓴 것 모두이고, 앞의 색이 대화 다섯의 몫이다. */
  const behind = (i, n, rest, parts, max, id, { width, height }) => {
    const w = width / n, h = (height - DOT) * (rest + parts.reduce((sum, [v]) => sum + v, 0)) / max;
    return rest > 0 ? [{ x: i * w + 1, y: height - h, w: w - 2, h, color: '--rest', hit: { kind: 'rest', id } }] : [];
  };

  const day = draw((v, o) => {
    const list = v.view === 'day' ? v.hours.map((h) => [h, { kind: 'hour', id: h.hour_ts }]) : v.days.map((d) => [d, { kind: 'day', id: dateOf(d.day_start) }]);
    const bars = list.flatMap(([d, hit], i) => {
      if (v.view !== 'day') return column(i, list.length, [[d.weight, '--t1']], v.scale.max, hit, o);
      const parts = v.talks.map(({ id }, k) => [d[id] ?? 0, `--t${k + 1}`, { kind: 'talk', id, at: d.hour_ts }]);
      const [slot, ...front] = column(i, list.length, parts, v.scale.max, hit, o);
      return [slot, ...behind(i, list.length, d.rest, parts, v.scale.max, hit.id, o), ...front];
    });
    const dots = v.marks.map((m, i) => ({ x: i * DOT * 2, y: 0, w: DOT, h: DOT, color: m.kind === 'running' ? '--live' : '--call', hit: { kind: 'mark', id: m.talkId + m.kind } }));
    return [...bars, ...dots];
  }, (v) => v.marks.some((m) => m.kind === 'running'));
  const talk = draw((v, o) => v.cells.flatMap((c, i) => column(i, v.cells.length, [[c.weight, c.failed ? '--call' : '--t1']], v.scale.max, { kind: 'turn', id: c.turnId }, o)));
  const talkMini = draw((v, o) => [{ x: 0, y: o.height * (1 - v.size), w: o.width, h: o.height * v.size, color: { edit: '--t1', run: '--t2', read: '--t3', answer: '--rest' }[v.did] }]);
  const path = draw((v, o) => Array.from({ length: 30 + v.ahead }, (_, i) => i).flatMap((i) => column(i, 30 + v.ahead, [[v.hits[i] ?? 0, v.kind === 'stuck' ? '--call' : '--t1']], v.top, { kind: 'day', id: i }, o)));
  return { day, talk, talkMini, path };
})();
export {};
