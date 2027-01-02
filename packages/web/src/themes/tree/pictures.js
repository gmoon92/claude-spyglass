// 나무 테마의 그림 넷. 잎이 값이다. 무엇이 어느 값인지는 map.md
(window.SpyTheme ??= {}).tree = (() => {
  const TAU = Math.PI * 2, UP = -Math.PI / 2, HOUR = 36e5;
  const TONE = ['--t1', '--t2', '--t3', '--t4', '--t5'];
  /** 잎 하나. 밑동이 (0, 0), 끝이 (1, 0). */
  let blade;
  const LEAF = () => (blade ??= new Path2D('M0 0C.28 -.34 .74 -.36 1 0C.74 .36 .28 .34 0 0Z'));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  /** 씨앗이 같으면 늘 같은 차례다. 다시 그려도 잎이 자리를 바꾸지 않는다. */
  const rng = (seed) => {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s ^ (s << 13)) >>> 0; s = (s ^ (s >>> 17)) >>> 0; s = (s ^ (s << 5)) >>> 0; return s / 4294967296; };
  };
  const dayId = (at) => { const d = new Date(at), two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
  const isStill = (o) => o.motion === false || o.pace === 'still' || matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** base.css 의 --ease 와 같은 곡선. */
  const ease = (k) => {
    const at = (s, a, b) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s * s * b + s ** 3;
    let lo = 0, hi = 1;
    for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (at(mid, .2, .2) < k) lo = mid; else hi = mid; }
    return k >= 1 ? 1 : at(lo, .8, 1);
  };

  // ── 살림: 크기, 처음 한 번 자라기, 멈추기 ──────────────────────────

  function mount(el, options, draw, layers = []) {
    const cv = document.createElement('canvas'), box = document.createElement('div');
    cv.style.cssText = 'display:block;width:100%;height:100%';
    box.style.cssText = 'position:relative;width:100%;height:100%'; // 창을 끄는 동안 뼈대는 첫 자식만 늘인다. 겹을 모두 여기에 담는다
    box.append(cv, ...layers);
    el.replaceChildren(box);
    const o = { ...options };
    let raf = 0, grow = 1;
    const paint = () => {
      // 떼어 낸 칸에서는 테마의 색이 비어 있다
      if (!cv.isConnected || o.width < 24 || o.height < 24) return;
      const look = getComputedStyle(el), memo = {}, k = Math.max(2, devicePixelRatio || 1), g = cv.getContext('2d');
      cv.width = Math.round(o.width * k);
      cv.height = Math.round(o.height * k);
      g.setTransform(k, 0, 0, k, 0, 0);
      draw(g, o, grow, (name) => (memo[name] ??= look.getPropertyValue(name).trim()), look.fontFamily);
    };
    const rise = (ms = 700, curve = (k) => 1 - (1 - k) ** 3) => {
      cancelAnimationFrame(raf);
      grow = 1;
      if (isStill(o)) return paint();
      const from = performance.now();
      const step = (now) => { const k = clamp((now - from) / ms, 0, 1); grow = curve(k); paint(); if (k < 1) raf = requestAnimationFrame(step); };
      grow = 0;
      paint(); // 자리는 바로 정해 둔다. 손잡이와 누르는 곳이 첫 장을 기다리지 않는다
      raf = requestAnimationFrame(step);
      return undefined;
    };
    return {
      cv, o, rise, paint,
      set(changed) { Object.assign(o, changed); if (grow >= 1 || isStill(o)) { cancelAnimationFrame(raf); grow = 1; paint(); } },
      grown: () => grow >= 1,
      destroy() { cancelAnimationFrame(raf); el.replaceChildren(); },
    };
  }

  // ── 글 ─────────────────────────────────────────────────────────────

  const PILL = { x: 7, y: 3.8 };
  /** 글의 자리는 뼈대의 o.seat 가 정한다(components/picture/seats.ts). 높은 눈금과 평소(rank 4 미만)는 빈 하늘이 없으면 잎(soft) 위에라도 바탕을 깔고 앉는다. 못 앉은 글은 적지 않는다. */
  const gauge = (g, font) => (text, size, weight) => { g.font = `${weight} ${size}px ${font}`; return g.measureText(text).width; };
  function write(g, css, font, o, area, held, soft, says) {
    const measure = gauge(g, font);
    const labels = says.map((one) => ({ size: 12, weight: 600, ...one }));
    const seats = o.seat(area, [...held, ...soft], labels, measure);
    labels.forEach((one, i) => { if (!seats[i] && one.rank < 4) [seats[i]] = o.seat(area, [...held, ...seats.filter(Boolean)], [one], measure); });
    labels.forEach((one, i) => {
      const seat = seats[i];
      if (!seat) return;
      one.line?.();
      if (one.pad) { g.globalAlpha = .92; g.fillStyle = css('--lift'); g.beginPath(); g.roundRect(seat.left, seat.top, seat.right - seat.left, seat.bottom - seat.top, 6); g.fill(); g.globalAlpha = 1; }
      g.font = `${one.weight} ${one.size}px ${font}`;
      g.fillStyle = css(one.color || '--ink');
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(seat.text, (seat.left + seat.right) / 2, (seat.top + seat.bottom) / 2 + .5);
    });
    return seats;
  }
  const blot = (x, y, r) => ({ left: x - r, top: y - r, right: x + r, bottom: y + r });
  const dotted = (g, css, color, x0, x1, y, { alpha = 1, width = 1, dash = [2, 5] } = {}) => {
    g.strokeStyle = css(color); g.globalAlpha = alpha; g.lineWidth = width; g.setLineDash(dash);
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
    g.setLineDash([]); g.globalAlpha = 1;
  };
  /** 선을 따라 왼쪽부터 24px 마다. */
  const along = (x0, x1, y) => Array.from({ length: Math.max(1, Math.floor((x1 - x0) / 24)) }, (_, i) => ({ x: x0 + i * 24, y, align: 'left' }));

  // ── 잎, 열매, 꽃, 새 ───────────────────────────────────────────────

  function leaf(g, x, y, size, angle, fill, fat = 1) {
    g.save(); g.translate(x, y); g.rotate(angle); g.scale(size, size * fat); g.fillStyle = fill; g.fill(LEAF()); g.restore();
  }

  /** 한 빛깔의 네 밝기: 그늘, 안쪽, 제 빛깔, 빛 받은 잎. 철의 빛은 밝은 잎에 섞고, 대화의 색이 없는 그림(whole)에서는 모든 잎에 섞는다. */
  const SEASON = { spring: { tint: '--spring', whole: [34, 46, 56, 62] }, autumn: { tint: '--autumn', whole: [52, 68, 80, 84] } };
  function shades(css, season, whole) {
    const memo = {}, { tint, whole: all } = SEASON[season] || {};
    const parts = whole ? all : [0, 0, 10, 34];
    return (name, i) => (memo[name + i] ??= (() => {
      const own = css(name);
      const lit = i === 2 ? own : `color-mix(in oklab, ${own} ${[72, 86, 100, 88][i]}%, ${css(i < 2 ? '--leaf-shade' : '--leaf-shine')})`;
      if (!tint || !parts[i] || name === '--pale') return lit;
      return `color-mix(in oklab, ${css(tint)} ${name === '--now-leaf' ? Math.round(parts[i] * .3) : parts[i]}%, ${lit})`;
    })());
  }

  function fruit(g, css, x, y, r, isRipe) {
    g.fillStyle = css(isRipe ? '--fruit' : '--unripe'); g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.strokeStyle = css('--rind'); g.lineWidth = Math.min(.9, r * .22); g.stroke();
    g.strokeStyle = css('--bark'); g.lineWidth = Math.min(1.2, r * .3); g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - r * .37, y - r * 2.2); g.quadraticCurveTo(x + r * .25, y - r * 1.75, x, y - r * .75); g.stroke();
    if (!isRipe) return;
    g.save(); g.globalAlpha *= .7; g.fillStyle = css('--leaf-shine'); g.beginPath(); g.arc(x - r * .32, y - r * .32, r * .28, 0, TAU); g.fill(); g.restore();
  }

  function flower(g, css, x, y, size) {
    g.fillStyle = css('--bloom');
    for (let i = 0; i < 5; i++) { const a = i / 5 * TAU + UP; g.beginPath(); g.arc(x + Math.cos(a) * size * .56, y + Math.sin(a) * size * .56, size * .46, 0, TAU); g.fill(); }
    g.fillStyle = css('--bloom-heart'); g.beginPath(); g.arc(x, y, size * .3, 0, TAU); g.fill();
  }

  function bird(g, css, x, y, k) {
    g.save(); g.translate(x, y); g.scale(k, k);
    g.fillStyle = css('--call');
    g.beginPath(); g.moveTo(-13, 2); g.quadraticCurveTo(-4, -2, 0, -9); g.quadraticCurveTo(5, -15, 10, -9); g.lineTo(15, -7.5); g.lineTo(10.5, -5); g.quadraticCurveTo(9, 5, -1, 5); g.quadraticCurveTo(-7, 5, -13, 2); g.fill();
    g.fillStyle = css('--lift'); g.beginPath(); g.arc(7, -8, 1.5, 0, TAU); g.fill();
    g.strokeStyle = css('--call'); g.lineWidth = 1.6; g.beginPath(); g.moveTo(0, 5); g.lineTo(0, 10); g.moveTo(4, 4); g.lineTo(4, 10); g.stroke();
    g.restore();
  }

  /** 부러진 가지: 꺾여 매달린 끝만 붉다. */
  function snapped(g, css, x, y, bx, by, long, width) {
    const tx = bx + long * .34, ty = by + long;
    g.lineCap = g.lineJoin = 'round'; g.lineWidth = width;
    g.strokeStyle = css('--bark'); g.beginPath(); g.moveTo(x, y); g.lineTo(bx, by); g.stroke();
    g.strokeStyle = css('--call'); g.beginPath(); g.moveTo(bx + width * .5, by + width * .7); g.lineTo(tx, ty); g.stroke();
    leaf(g, tx, ty, long * .7, 1.1, css('--call'));
  }

  // ── 「오늘」: 하루, 한 주, 30일 ────────────────────────────────────

  /** 작은 그림(메뉴 막대, 테마 고르기)에는 글도 열매도 없다. */
  const SMALL_BELOW = 220;
  /** 가장 큰 나무 위에 비워 두는 높이. 한도의 글과 대화의 이름이 선다. */
  const SKY_ROOM = 118;
  const SWAY_MS = 1800, SWAY_REST_MS = 8000, SAVE_MS = 1e4;

  function day(el, values, options) {
    let v = values, next = null, G = null, timer = 0, late = 0, drawnAt = 0, swayAt = 0, past = null;
    // 흔들리는 나무 한 그루를 그리는 겹과, 값이 바뀔 때 앞의 그림을 지우며 사라지는 겹. 자리를 정한 뒤에만 보인다
    const fx = document.createElement('canvas'), ghost = document.createElement('canvas');
    for (const layer of [fx, ghost]) layer.style.cssText = 'position:absolute;pointer-events:none;display:none';

    const m = mount(el, options, (g, o, grow, css, font) => {
      drawnAt = performance.now();
      G = lay(o, css, font);
      if (G.ground < 30) { clearTimeout(timer); fx.style.display = 'none'; return; }
      if (grow >= 1) past = null;
      // 지금 그릴 키. 처음에는 땅에서, 기간을 바꾸면 같은 자리에 있던 앞 나무의 키에서 온다
      G.trees.forEach((b) => { const was = past?.(b.x) ?? 0; b.tall = b.total && was + (b.total - was) * grow; });
      backdrop(g);
      const sways = grow >= 1 && !isStill(o) && !G.small && G.v.live?.length ? G.trees.findIndex((b) => b.isNow && b.total) : -1;
      const hung = [];
      G.trees.forEach((b) => { if (b.i !== sways) tree(g, b, grow >= 1 || past !== null, 0, hung); });
      hung.forEach((hang) => hang()); // 열매는 이웃 나무에 가리지 않는다
      G.trees.forEach((b) => { if (b.i !== sways) mist(g, b); });
      rain(g);
      rays(g, true);
      if (grow >= 1 || past) G.marks.forEach((q) => {
        if (q.tree === sways && sways >= 0) return;
        const b = q.onGround ? null : G.trees[q.tree], down = b ? Math.min(b.total - b.tall, Math.max(0, G.ground - 12 - q.y)) : 0; // 바뀌는 나무의 꼭대기를 따라간다
        g.save(); g.translate(0, down); q.draw(g); g.restore();
      });
      if (!G.small) words(g);
      swaying(sways);
    }, [fx, ghost]);

    /** 값과 크기에서 낸 자리. 그리는 것과 누른 곳을 찾는 것이 이것 하나를 읽는다. */
    function lay(o, css, font) {
      const { width: w, height: h } = o, isDay = v.view === 'day', small = h < SMALL_BELOW, S = o.inset || (small ? { left: 8, right: 8, top: 10, bottom: Math.round(h * .28) } : { left: 8, right: 8, top: h * .2, bottom: 46 });
      const ground = Math.round(h - S.bottom), x0 = S.left + (small ? 0 : 30), x1 = w - S.right - (small ? 0 : isDay ? 30 : 70);
      const first = Math.floor(v.now / HOUR) * HOUR - 23 * HOUR, seen = v.until ?? v.now, bins = isDay ? v.hours : v.days, n = isDay ? 24 : Math.max(1, bins.length), gap = Math.max(1, (x1 - x0) / n);
      const trees = bins.map((bin, k) => {
        const at = isDay ? bin.hour_ts : bin.day_start, slot = isDay ? Math.round((at - first) / HOUR) : k;
        const parts = isDay ? [...v.talks.map((t, c) => ({ used: bin[t.id] || 0, tone: TONE[c % 5], id: t.id })), { used: bin.rest || 0, tone: '--rest', id: 'rest' }] : [{ used: bin.weight, tone: k === n - 1 ? '--now-leaf' : '--t1', id: null }];
        return { at, slot, bin, parts: parts.filter((p) => p.used > 0), sum: parts.reduce((a, p) => a + p.used, 0), isNow: isDay && seen >= at && seen < at + HOUR, x: x0 + (slot + .5) * gap };
      }).filter((b) => b.slot >= 0 && b.slot < n).map((b, i) => ({ ...b, i }));
      // 잣대는 곧다. 왼쪽 위의 글 밑에서는 글보다 높이 오르지 않는다
      const foot = ground - 6, peak = (list) => Math.max(0, ...list.map((b) => b.sum)), under = peak(trees.filter((b) => b.x - gap < (S.text || 0))), all = peak(trees), head = v.marks.some((q) => q.kind !== 'running') ? 34 : 14, room = small ? foot - S.top : foot - SKY_ROOM;
      const perUnit = Math.max(0, Math.min(all ? room / all : Infinity, under ? (foot - S.top - head) / under : Infinity, (foot - Math.min(S.top, 64)) / Math.max(v.scale.max, 1e-9)));
      const Y = (used) => foot - used * perUnit;
      trees.forEach((b) => { b.total = b.sum * perUnit; b.top = foot - b.total; shape(b); });
      const xOf = (at) => x0 + (at - first) / HOUR * gap, day0 = new Date(v.now).setHours(0, 0, 0, 0);
      const laid = { v, o, css, font, w, h, S, small, isDay, ground, x0, x1, gap, n, first, seen, trees, Y, foot, xOf, xNow: isDay ? xOf(seen) : x0 + (n - .5) * gap, xMidnight: isDay && day0 > first ? xOf(day0) : null, tone: shades(css, small ? undefined : v.season, !isDay), high: (foot - Math.max(S.top, 96)) * .34 };
      laid.storms = !isDay ? [] : (v.sky || []).filter((q) => q.from <= seen && q.level > .02).map((q) => { const to = Math.min(seen, Math.max(q.to, q.from + .6 * HOUR)); return { q, a: xOf(q.from), b: xOf(to), k: Math.min(1, q.level) }; });
      G = laid;
      laid.marks = marks();
      return laid;

      /** 나무의 생김새. 씨앗이 시각이라 값이 늘어도 같은 나무다. */
      function shape(b) {
        const r = rng(40 + (isDay ? new Date(b.at).getHours() : b.i)), total = b.total;
        b.r = r; b.wide = Math.min(gap * (isDay ? .68 : .5), 46, Math.max(7, total * .3)); b.low = Math.min(16, total * .16); b.bend = (r() - .5) * b.wide * .5; b.lobe = r() * 6;
        let used = 0;
        b.layers = b.parts.map((p) => { const lo = b.low + used / b.sum * (total - b.low); used += p.used; return { ...p, lo, hi: b.low + used / b.sum * (total - b.low) }; });
      }
    }

    /** 고른 대화. 한 대화를 고르면 나머지는 옅어진다. 많이 쓴 다섯에 없는 대화면 하루 그림은 그대로다. */
    const pickedTalk = () => { const { pick } = m.o; return pick?.kind === 'talk' && (!G.isDay || pick.id === 'rest' || v.talks.some((t) => t.id === pick.id)) ? pick.id : null; };

    function backdrop(g) {
      const { o, css, w, h, S, ground, small, isDay, gap, xNow, xMidnight, foot } = G;
      const sky = g.createLinearGradient(0, 0, 0, ground);
      sky.addColorStop(0, css('--sky-hi')); sky.addColorStop(1, css('--sky-lo')); g.fillStyle = sky; g.fillRect(0, 0, w, h);
      if (xMidnight !== null && !small) { // 자정 둘레가 어둡다
        const night = g.createLinearGradient(xMidnight - gap * 9, 0, xMidnight + gap * 9, 0);
        [['00', 0], ['8c', .25], ['ff', .5], ['8c', .75], ['00', 1]].forEach(([a, k]) => night.addColorStop(k, css('--dusk') + a));
        g.globalAlpha = .75; g.fillStyle = night; g.fillRect(xMidnight - gap * 9, 0, gap * 18, ground); g.globalAlpha = 1;
      }
      if (!small) { // 지금 둘레가 밝다
        const r = Math.max(1, Math.min(120, (foot - S.top) * .3)), y = ground - r * 1.5, halo = g.createRadialGradient(xNow, y, r * .2, xNow, y, r * 2.2);
        halo.addColorStop(0, css('--sun')); halo.addColorStop(1, css('--sun') + '00');
        g.globalAlpha = o.dark ? .2 : .9; g.fillStyle = halo; g.fillRect(0, 0, w, ground); g.globalAlpha = 1;
      }
      if (isDay && v.low > 0) canopy(g, Math.min(1, v.low));
      const soil = g.createLinearGradient(0, ground, 0, h), line = (x, up = 0) => ground + Math.sin(x / 130) * 2 - up;
      soil.addColorStop(0, css('--soil')); soil.addColorStop(1, css('--soil-2')); g.fillStyle = soil;
      g.beginPath(); g.moveTo(0, ground + 3); for (let x = 0; x < w + 24; x += 24) g.lineTo(x, line(x)); g.lineTo(w, h); g.lineTo(0, h); g.fill();
      if (small) return;
      if (v.season === 'winter') {
        g.fillStyle = css('--snow'); g.beginPath(); g.moveTo(0, ground + 2);
        for (let x = 0; x < w + 24; x += 24) g.lineTo(x, line(x, 1));
        for (let x = Math.ceil(w / 24) * 24; x >= 0; x -= 24) g.lineTo(x, ground + 6 + Math.sin(x / 41) * 2.5);
        g.fill();
      }
      if (v.season === 'autumn') { // 지는 잎은 가을의 땅에만 있고 기록과 짝이 없다
        const r = rng(5);
        for (let i = 0; i < 46; i++) leaf(g, G.x0 + r() * (G.x1 - G.x0), ground + 3 + r() * 5, 6 + r() * 3, r() * 6, css(r() < .5 ? '--autumn' : '--fruit'));
      }
      fog(g);
      rays(g, false);
    }

    /** 한도가 가까움: 위에서 드리운 잎과 그늘. 나무와 눈금보다 먼저 그려 뒤에 둔다. */
    function canopy(g, k) {
      const { css, w, ground, S, small } = G, deep = ground * (.3 + .4 * k), shade = g.createLinearGradient(0, 0, 0, deep);
      shade.addColorStop(0, css('--gloom') + 'e6'); shade.addColorStop(.5, css('--gloom') + '80'); shade.addColorStop(1, css('--gloom') + '00');
      g.globalAlpha = .35 + .55 * k; g.fillStyle = shade; g.fillRect(0, 0, w, deep);
      if (!small) {
        const r = rng(77);
        g.globalAlpha = .5;
        for (let x = S.left - 40; x < w; x += 15) { const long = 10 + (18 + 46 * k) * (.35 + r() * .65); for (let y = 0; y < long; y += 9) leaf(g, x + Math.sin(y / 14 + x) * 5, y, 15, Math.PI / 2 + (r() - .5) * 1.9, css('--gloom')); }
      }
      g.globalAlpha = 1;
    }

    // 이어진 오류: 나무 뒤의 안개와, 나무마다 제 키의 절반까지만 덮는 앞의 안개. 키 작은 나무도 꼭대기가 보인다
    function puff(g, x, y, rx, ry, alpha) {
      const { css, ground } = G, f = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      f.addColorStop(0, css('--mist')); f.addColorStop(.45, css('--mist') + 'b0'); f.addColorStop(1, css('--mist') + '00');
      g.save(); g.translate(x, y); g.scale(rx, ry); g.globalAlpha = alpha; g.fillStyle = f; g.fillRect(-1, -1, 2, 1 + (ground - y) / ry); g.restore();
    }
    function fog(g) {
      const { storms, gap, ground, high } = G;
      if (high <= 4) return;
      storms.forEach(({ a, b, k }) => { const wide = (b - a) / 2 + gap * 1.5, x = (a + b) / 2; for (const [dx, dy, rx, ry, alpha] of [[0, .1, 1, 1, .95], [-.45, .3, .8, .62, .6], [.5, .22, .75, .7, .6], [.1, .55, .7, .5, .5]]) puff(g, x + dx * wide, ground - dy * high, rx * wide, ry * high, k * alpha); });
    }
    const veilOf = (b) => Math.min(G.high, b.tall * .5);
    function mist(g, b) {
      const { storms, gap, ground } = G, tall = veilOf(b);
      if (tall < 4) return;
      storms.forEach((q) => { const away = Math.max(q.a - b.x, b.x - q.b, 0) / (gap * 1.5); if (away < 1) puff(g, b.x, ground, gap * 1.3, tall, q.k * (1 - away) * .9); });
    }
    function rain(g) {
      const { storms, css, gap, ground, high, trees, small, x0 } = G;
      if (small || high <= 4) return;
      const tops = new Map(trees.filter((b) => b.total).map((b) => [b.slot, veilOf(b)]));
      g.strokeStyle = css('--rain'); g.lineWidth = 1.3; g.lineCap = 'round';
      storms.filter(({ q }) => q.kind === 'rain').forEach(({ a, b, k }) => {
        const r = rng(9);
        g.globalAlpha = .8 * k; g.beginPath();
        for (let x = a - gap * .7; x < b + gap * .7; x += 6) for (let n = 0; n < 3; n++) { const y = ground - high * (.95 - n * .32) + r() * high * .24, most = tops.get(Math.floor((x - x0) / gap)) ?? high; if (ground - y > most) continue; g.moveTo(x, y); g.lineTo(x - 3, y + 8); }
        g.stroke(); g.globalAlpha = 1;
      });
    }

    /** 풀린 오류: 그 자리의 땅에서 빛이 번진다. front 는 나무에 스미는 빛이다. 잎의 빛깔은 대화라 옅게만 스민다. */
    function rays(g, front) {
      const { css, o, isDay, xOf, ground, foot, S, seen, small } = G;
      if (!isDay || small) return;
      (v.sky || []).forEach((q) => {
        if (q.open || !q.solved || seen <= q.to) return;
        const x = xOf(q.to), R = Math.max(70, (foot - S.top) * .36), f = g.createRadialGradient(x, ground, 4, x, ground, R);
        f.addColorStop(0, css('--ray')); f.addColorStop(.4, css('--ray') + 'b0'); f.addColorStop(1, css('--ray') + '00');
        g.fillStyle = f; g.globalAlpha = front ? .3 : o.dark ? .55 : 1;
        if (front) g.globalCompositeOperation = o.dark ? 'overlay' : 'soft-light';
        g.fillRect(x - R, ground - R, R * 2, R);
        g.globalCompositeOperation = 'source-over';
        if (front) { g.fillStyle = css('--ray'); g.beginPath(); g.ellipse(x, ground + 2, 30, 3.5, 0, 0, TAU); g.fill(); }
        g.globalAlpha = 1;
      });
    }

    /** 나무 한 그루. 꼭대기가 쓴 양, 잎의 빛깔이 대화, 그 빛깔의 높이가 그 대화의 몫이다. 높이는 눈금과 같은 foot 에서 재고, 줄기만 땅까지 내려간다. */
    function tree(g, b, isHung, sway, hung) {
      const { css, tone, isDay, ground, foot, small } = G, { pick } = m.o, total = b.tall, scale = total / b.total;
      if (!(total >= 2)) return;
      const talk = pickedTalk(), id = isDay ? b.at : dayId(b.at);
      g.globalAlpha = (pick?.kind === 'rest' || pick?.kind === 'day') && pick.id !== id ? .35 : 1;
      const layers = talk !== null && !isDay ? portion(b, talk) : b.layers.map((p) => ({ ...p, tone: talk !== null && p.id !== talk ? '--pale' : p.tone }));
      const r = rng(900 + b.i * 7), low = b.low * scale, wide = b.wide * Math.min(1, .4 + scale * .6);
      const at = (t) => [b.x + b.bend * Math.sin(t / total * Math.PI) + sway * (t / total) ** 2, foot - t];
      const toneAt = (t) => { const q = (t + (r() - .5) * Math.min(16, total * .1)) / scale; return (layers.find((p) => q <= p.hi) || layers.at(-1)).tone; };
      const half = (t) => { const u = clamp((t - low) / (total - low), 0, 1), full = isDay ? Math.min(1, .72 + u * 2.4) * (1 - u) ** .5 : Math.sin(Math.PI * Math.min(1, .2 + u * .8)) ** .7; return wide * Math.max(.2, full) * (1 + .2 * Math.sin(t / 15 + b.lobe) + .1 * Math.sin(t / 6.3 + b.lobe * 2)); };
      // 줄기
      const base = clamp(total * .028, 2, 7), edge = (t, side) => { const [x, y] = at(t * total * .94); g.lineTo(x + side * (base * (1 - t * .85) * .5 + (t < .05 ? base * .35 : 0)), t ? y : ground + 1); };
      g.fillStyle = css('--bark'); g.beginPath(); for (let i = 0; i <= 10; i++) edge(i / 10, -1); for (let i = 10; i >= 0; i--) edge(i / 10, 1); g.fill();
      // 가지와 잎. 어느 잎도 꼭대기를 넘지 않는다
      const step = clamp(wide * .5, 6.5, 13), size = clamp(wide * .86, 6, 15), tiers = Math.max(1, Math.floor((total - low) / step)), top = foot - total;
      g.lineCap = 'round'; g.lineWidth = Math.max(.8, base * .26); g.strokeStyle = css('--bark-2');
      for (let j = 0; j < tiers; j++) {
        for (const side of [-1, 1]) {
          const t = low + (j + (side > 0 ? .1 : .6)) * (total - low - size * .7) / tiers, reach = half(t), [px, py] = at(t), angle = UP + side * (1.02 - .35 * t / total + (r() - .5) * .3), long = reach * (.46 + r() * .3), ex = px + Math.cos(angle) * long, ey = py + Math.sin(angle) * long;
          const name = toneAt(t), bright = side > 0 ? 1 : 2, put = (x, y, z, a, shade) => leaf(g, x, y, Math.min(z, Math.max(5, y - top)), a, tone(name, shade));
          g.beginPath(); g.moveTo(px, py); g.lineTo(ex, ey); g.stroke();
          const inner = Math.max(wide > 7 ? 1 : 0, Math.floor(long / 8));
          for (let k = 1; k <= inner; k++) { const f = (k - .35) / (inner + .4), x = px + (ex - px) * f, y = py + (ey - py) * f; put(x, y, size * .78, angle - side * (.8 + r() * .4), 3 - bright); put(x, y, size * .74, angle + side * (.7 + r() * .4), r() < .5 ? 0 : 1); }
          put(ex, ey, size, angle + side * .1, bright);
          if (reach > 9) { put(ex, ey, size * .82, angle - side * .85, r() < .4 ? 3 : 2); put(ex, ey, size * .8, angle + side * 1.05, 1); }
        }
      }
      const [cx, cy] = at(Math.max(0, total - size * 1.02));
      leaf(g, cx, cy, Math.min(size, total), UP, tone(layers.at(-1).tone, 2));
      if (!small && v.season === 'winter') {
        g.fillStyle = css('--snow');
        for (let t = total - size * .6; t > low + 10; t -= 5 + r() * 15) { const d = half(t) * .62, [px, py] = at(t), many = d > 13 ? 1 + (r() > .5) : 1; for (let j = 0; j < many; j++) { const x = (r() * 2 - 1) * d, z = 1 + r() * r() * Math.min(4, d * .36); g.beginPath(); g.ellipse(px + x, py, z * 1.7, z * .75, x / d * .5, 0, TAU); g.fill(); } }
      }
      g.globalAlpha = 1;
      if (isDay && !small && isHung) fruitsOf(b).forEach((q) => { if (talk === null || q.id === talk) hung.push(() => { const t = q.t * scale, [px, py] = at(t); fruit(g, css, px + q.side * half(t) * .8, py + 3, q.r, q.isRipe); }); });
      b.reach = half;
    }

    /** 한 주와 30일에서 대화를 고르면 그 대화가 쓴 만큼만 아래에서부터 짙다. */
    function portion(b, talk) {
      const mine = Math.min(b.sum, b.bin[talk] || 0), cut = b.low + (b.sum ? mine / b.sum : 0) * (b.total - b.low);
      return [...(mine > 0 ? [{ tone: '--t1', lo: b.low, hi: cut }] : []), { tone: '--pale', lo: cut, hi: b.total }];
    }

    /** 열매: 끝난 요청. 그 대화의 잎 사이에 달린다. 큰 것 하나가 다섯, 파일을 남긴 것은 익었다. 나무가 낮고 좁으면 작고 적게 달려 잎의 빛깔을 가리지 않는다. */
    function fruitsOf(b) {
      const { done = {}, made = {} } = b.bin, fit = Math.min(1, b.total * .05, Math.max(.6, b.wide / 26));
      return b.layers.flatMap((p) => {
        const n = done[p.id] || 0, left = made[p.id] || 0;
        if (!n) return [];
        const big = n > 5 ? Math.floor(n / 5) : 0, sizes = [...Array(big).fill(5.7 * fit), ...Array(Math.ceil(n - big * 5)).fill(4.05 * fit)], ripe = left ? Math.max(1, Math.ceil(sizes.length * left / n)) : 0, shown = sizes.slice(0, clamp(Math.floor((p.hi - p.lo) / (sizes[0] * 2.4)), 1, 7));
        return shown.map((r, i) => ({ id: p.id, made: i < ripe ? left : 0, t: p.lo + (i + .5) / shown.length * (p.hi - p.lo), side: i % 2 ? -1 : 1, r, isRipe: i < ripe }));
      });
    }

    /** 나무에 앉는 것: 입력 필요(새), 이어진 오류(부러진 가지), 재발 없음(꽃), 작업 중(땅의 빛). 그 시각의 나무에만 앉는다. 나무가 없으면 땅에 세운 가지에 앉는다. */
    function marks() {
      const { css, w, S, isDay, small, trees, xOf, xNow, ground, gap, x0, x1, tone, seen } = G, k = small ? .6 : 1, out = [];
      const spotOf = (at) => { const b = trees.find((q) => q.total > 2 && (isDay ? at >= q.at && at < q.at + HOUR : dayId(at) === dayId(q.at))); return b ? { x: b.x, y: b.top, tree: b.i } : isDay ? { x: clamp(xOf(at), x0, x1), y: ground - 24 * k, tree: -1 } : null; };
      const groups = (kind) => [...Map.groupBy(v.marks.filter((q) => q.kind === kind && q.at <= seen).sort((a, b) => a.at - b.at), (q) => { const s = spotOf(q.at); return s && Math.round(s.x); })].filter(([x]) => x !== null).map(([, list]) => [spotOf(list[0].at), list]);
      const stake = (g, s) => { if (s.tree >= 0) return; g.strokeStyle = css('--bark'); g.lineWidth = 2.6 * k; g.lineCap = 'round'; g.beginPath(); g.moveTo(s.x, ground + 1); g.lineTo(s.x, s.y); g.stroke(); };
      groups('stuck').forEach(([s, list]) => list.forEach((q, i) => {
        const x = s.x + gap * .5, room = ground - 20 * k - s.y - 26, y = Math.min(s.y + 26 + i * Math.min(22, Math.max(5, room / list.length)), ground - 20 * k);
        out.push({ kind: 'mark', id: q.talkId + q.kind, x, y, near: 14, tree: s.tree, draw: (g) => { stake(g, s); snapped(g, css, s.x, y + 14 * k, x, y, 16 * k, 3.4 * k); } });
      }));
      groups('clear').forEach(([s, list]) => { // 많아야 셋이고, 넘으면 첫 꽃이 커진다
        const shown = list.slice(-3);
        shown.forEach((q, i) => {
          const x = s.x + (i - (shown.length - 1) / 2) * 17 * k, y = s.y - (i % 2 ? 17 : 9) * k, size = (i === 0 && list.length > 3 ? 14 : 11) * k;
          out.push({ kind: 'clear', id: q.id, x, y, near: 13, tree: s.tree, draw: (g) => {
            stake(g, s);
            g.strokeStyle = css('--bark'); g.lineWidth = 2 * k; g.lineCap = 'round'; g.beginPath(); g.moveTo(s.x, s.y + 12 * k); g.quadraticCurveTo(s.x + (x - s.x) * .4 - 2, s.y, x, y); g.stroke();
            if (i === 0) { leaf(g, s.x, s.y + 2, 10 * k, -.5, tone('--t1', 2)); leaf(g, s.x, s.y + 3, 9 * k, Math.PI + .5, tone('--t1', 1)); }
            flower(g, css, x, y, size);
          } });
        });
      });
      groups('waiting').forEach(([s, list]) => { // 먼저 기다린 것부터 가지를 따라 앉는다
        const free = (w - S.right + 4 - s.x - 9 * k) / (30 * list.length), fits = free >= .7 * k, size = fits ? Math.min(list.length > 2 ? .9 * k : 1.25 * k, free) : (list.length > 2 ? .9 : 1.25) * k, step = 30 * size, turn = fits ? 1 : -1, end = s.x + turn * (20 * k + (list.length - 1) * step), y = s.y - 3 * k;
        list.forEach((q, i) => out.push({ kind: 'mark', id: q.talkId + q.kind, x: s.x + turn * (9 * k + i * step), y: y - 16 * size, near: 15 * size, tree: s.tree, draw: (g) => {
          if (i === 0) {
            stake(g, s);
            g.strokeStyle = css('--bark'); g.lineWidth = 2.6 * k; g.lineCap = 'round'; g.beginPath(); g.moveTo(s.x, s.y + 22 * k); g.quadraticCurveTo(s.x + turn * 2, s.y + 4 * k, s.x + turn * 20 * k, y); g.lineTo(end, y); g.moveTo(s.x + turn * 3, s.y + 9 * k); g.lineTo(s.x - turn * 7, s.y - 1); g.stroke();
            leaf(g, end, y, 9 * k, turn > 0 ? -.3 : Math.PI + .3, tone('--t1', 2)); leaf(g, s.x - turn * 7, s.y - 1, 8 * k, turn > 0 ? -2.4 : -.7, tone('--t1', 1));
          }
          bird(g, css, s.x + turn * (9 * k + i * step), y - 10 * size, size);
        } }));
      });
      // 작업 중: 「지금」의 땅에 누운 빛. 나무가 흔들리지 않을 때도 보인다. 동그랗게 서면 둘이 눈으로 읽힌다
      const here = trees.findIndex((b) => b.isNow);
      v.marks.filter((q) => q.kind === 'running').forEach((q, i, all) => {
        const x = Math.max(x0, xNow - i * Math.min(18, 91 / all.length) * k), y = ground + 1;
        out.push({ kind: 'mark', id: q.talkId + q.kind, x, y, near: 7, tree: here, onGround: true, draw: (g) => {
          const halo = g.createRadialGradient(0, 0, 1, 0, 0, 16 * k);
          halo.addColorStop(0, css('--live') + 'b0'); halo.addColorStop(1, css('--live') + '00');
          g.save(); g.translate(x, y); g.scale(1, 7 / 16);
          g.fillStyle = halo; g.beginPath(); g.arc(0, 0, 16 * k, 0, TAU); g.fill();
          g.restore();
          g.fillStyle = css('--live'); g.beginPath(); g.ellipse(x, y, 7 * k, 2.6 * k, 0, 0, TAU); g.fill();
        } });
      });
      return out;
    }

    function words(g) {
      const { o, css, font, w, h, S, isDay, ground, trees, x0, x1, gap, xNow, xMidnight, first, Y } = G, T = o.text, axis = ground + 17, says = [], floor = ground - 24;
      const held = [
        ...(isDay && o.inset ? [{ left: xNow - 32, right: xNow + 32, top: axis - 9, bottom: axis + 15 }] : []),
        ...(S.say || S.text ? [{ left: 0, top: 0, right: S.say || S.text, bottom: S.top }] : []),
        ...G.marks.map((q) => blot(q.x, q.y, 14)),
      ];
      const crowns = trees.filter((b) => b.total > 2).map((b) => ({ left: b.x - Math.min(gap * .6, b.wide), right: b.x + Math.min(gap * .6, b.wide), top: b.top, bottom: ground }));
      const tick = Math.max(0, ...v.scale.ticks), from = x0 - 4, to = x1 + (isDay ? 20 : 0);
      if (tick) { const y = Y(tick), n = v.scale.format(tick); says.push({ rank: 2, text: v.scale.word ? [`${v.scale.word} ${n}`, n] : n, pad: PILL, slide: true, spots: [...along(from, to, y - 14), ...along(from, to, y + 15)], line: () => dotted(g, css, '--ink', x0 - 10, to, y, { alpha: .4 }) }); }
      if (!isDay && v.typical) { const y = Y(v.typical); says.push({ rank: 3, text: T.typical, pad: PILL, spots: [{ x: x1 + 12, y, align: 'left' }, { x: w - S.right - 4, y, align: 'right' }, ...along(from, x1, y - 13), ...along(from, x1, y + 14)], line: () => dotted(g, css, '--usual', x0 - 10, x1, y, { width: 1.5 }) }); }
      if (isDay) {
        if (!o.inset) says.push({ rank: 1, text: T.now, weight: 700, pad: PILL, spots: [{ x: xNow, y: axis }] });
        for (let i = 0; i < 24; i++) { const at = first + i * HOUR, hour = new Date(at).getHours(); if (hour % 6 === 0 && (hour || xMidnight === null)) says.push({ rank: 5, text: T.hour(at), color: '--sub', spots: [{ x: x0 + i * gap, y: axis }] }); }
        if (xMidnight !== null) midnight();
        biggest();
      } else {
        const every = trees.length > 16 ? 7 : trees.length > 8 ? 2 : 1;
        trees.forEach((b) => { const isLast = b.i === trees.length - 1; if (isLast || (trees.length - 1 - b.i) % every === 0) says.push({ rank: isLast ? 1 : 5, text: isLast ? T.today : T.day(b.at), weight: isLast ? 700 : 600, color: isLast ? '--ink' : '--sub', spots: [{ x: b.x, y: axis }] }); });
      }
      write(g, css, font, o, { left: Math.max(0, S.left - 4), top: 0, right: w - S.right, bottom: h + 8 }, held, crowns, says);

      /** 「어제」와 「오늘」은 늘 있다. 시각의 줄에 손잡이가 있으면 자정의 금을 따라 둘이 함께 올라간다. */
      function midnight() {
        const wide = gauge(g, font), left = wide(T.yesterday, 12, 600), right = wide(T.today, 12, 700);
        const isFree = (y) => ![...held, ...crowns].some((q) => xMidnight - 15 - left < q.right + 8 && xMidnight + 15 + right > q.left - 8 && y - 12 < q.bottom + 4 && y + 12 > q.top - 4);
        const rows = [axis, ...Array.from({ length: Math.max(0, Math.floor((floor - Math.max(S.top, 20)) / 20)) }, (_, i) => floor - i * 20)], y = rows.find(isFree) ?? rows[1] ?? axis, pad = y === axis ? undefined : PILL, away = pad ? 15 : 9;
        g.strokeStyle = css('--hand'); g.globalAlpha = .4; g.lineWidth = 1; g.beginPath(); g.moveTo(xMidnight, Math.min(ground - 70, y - 10)); g.lineTo(xMidnight, ground + 26); g.stroke(); g.globalAlpha = 1;
        says.push({ rank: 1, text: T.yesterday, pad, spots: [{ x: xMidnight - away + (pad ? 7 : 0), y, align: 'right' }] }, { rank: 1, text: T.today, weight: 700, pad, spots: [{ x: xMidnight + away - (pad ? 7 : 0), y, align: 'left' }] });
      }
      /** 가장 많이 쓴 대화의 이름. 그 대화가 가장 많이 쓴 시각의 나무 위에. 물음이 있으면 적지 않는다. */
      function biggest() {
        if (pickedTalk() !== null || v.marks.some((q) => q.kind === 'waiting')) return;
        const used = (id) => trees.reduce((a, b) => a + (b.bin[id] || 0), 0), best = v.talks.reduce((a, t) => (!a || used(t.id) > used(a.id) ? t : a), null);
        const b = best && trees.reduce((a, q) => (!a || (q.bin[best.id] || 0) > (a.bin[best.id] || 0) ? q : a), null);
        if (!b || !b.bin[best.id] || b.total < 2) return;
        const name = String(best.name).replace(/\s+/g, ' ').trim(), letters = Array.from(name), most = Math.max(8, Math.floor((w - S.left - S.right) / 3 / 13));
        says.push({ rank: 4, text: letters.length > most ? `${letters.slice(0, most).join('').trimEnd()}…` : name, size: 13, pad: PILL, slide: true, spots: [18, 38, 58].flatMap((up) => [0, -24, 24, -48, 48].map((dx) => ({ x: b.x + dx, y: b.top - up }))) });
      }
    }

    // ── 움직임: 1.8초 흔들리고 8초 쉰다. 쉬는 동안은 깨울 타이머 하나뿐이고, 도는 대화가 없으면 그것도 없다 ──

    function swaying(at) {
      clearTimeout(timer);
      G.sways = at;
      fx.style.display = 'none';
      if (at < 0) return;
      const b = G.trees[at], k = Math.max(2, devicePixelRatio || 1), up = 44, W = 2 * Math.ceil(Math.max(G.gap * 1.5 + 30, ...G.marks.filter((q) => q.tree === at).map((q) => Math.abs(q.x - b.x) + 24))), H = Math.ceil(b.total + up + 22), left = b.x - W / 2, top = G.ground + 20 - H;
      fx.width = W * k; fx.height = H * k;
      fx.style.cssText = `position:absolute;pointer-events:none;left:${left}px;top:${top}px;width:${W}px;height:${H}px`;
      const g = fx.getContext('2d'), rate = Math.max(...G.v.live.map((q) => clamp(q.rate || 0, 0, 1)));
      const frame = (lean) => {
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, fx.width, fx.height); g.setTransform(k, 0, 0, k, -left * k, -top * k);
        const hung = [];
        tree(g, b, true, lean, hung); hung.forEach((hang) => hang());
        g.globalCompositeOperation = 'source-atop'; mist(g, b); g.globalCompositeOperation = 'source-over';
        G.marks.forEach((q) => { if (q.tree === at) q.draw(g); });
      };
      frame(0);
      const turn = () => {
        const now = performance.now();
        if (isStill(m.o) || !fx.isConnected) return;
        if (now < swayAt) { timer = setTimeout(turn, swayAt - now); return; }
        const u = (now - swayAt) / SWAY_MS;
        if (u >= 1) { frame(0); swayAt = now + SWAY_REST_MS; timer = setTimeout(turn, SWAY_REST_MS); return; }
        frame(Math.sin(u * TAU * 1.5) * (1 - u) * (3 + 4 * rate)); // 빨리 쓸수록 크게 흔들린다
        timer = setTimeout(turn, m.o.pace === 'slow' ? 250 : 83);
      };
      swayAt = Math.max(swayAt, performance.now() + 800);
      timer = setTimeout(turn, 800);
    }

    /** 앞의 그림을 위에 두고 옅게 지운다. 새 그림은 한 장만 그린다. */
    function fade() {
      if (isStill(m.o) || !m.cv.isConnected || !m.cv.width) return;
      ghost.width = m.cv.width; ghost.height = m.cv.height;
      const g = ghost.getContext('2d');
      g.drawImage(m.cv, 0, 0);
      if (fx.style.display !== 'none') g.drawImage(fx, parseFloat(fx.style.left) * m.cv.width / m.o.width, parseFloat(fx.style.top) * m.cv.height / m.o.height);
      ghost.style.cssText = `position:absolute;pointer-events:none;left:0px;top:0px;width:${m.o.width}px;height:${m.o.height}px`;
      const gone = ghost.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
      if (gone) gone.onfinish = () => { ghost.style.display = 'none'; ghost.width = 0; }; else ghost.style.display = 'none';
    }

    /** 눈에 보이는 일이 생겼나. 쓴 양과 시각만 조금 달라졌으면 모았다가 그린다. */
    const news = (q) => JSON.stringify([q.view, q.until, q.marks.map((k) => (k.talkId || k.id) + k.kind), q.talks.map((t) => t.id + t.name), q.hours?.map((b) => [b.hour_ts, b.done, b.made]), q.sky?.map((k) => [k.from, k.kind, k.level, k.open]), q.low, q.season, q.live?.map((k) => k.talkId), q.scale.max]);
    const rose = (q) => { const was = new Map(v.hours.map((b) => [b.hour_ts, b])); return q.hours.some((b) => ['rest', ...q.talks.map((t) => t.id)].some((id) => G.foot - G.Y(Math.abs((b[id] || 0) - (was.get(b.hour_ts)?.[id] || 0))) > 3)); };
    function show(values, isSoft) { clearTimeout(late); late = 0; next = null; if (isSoft) fade(); v = values; if (m.grown()) m.paint(); }

    /** 시각이나 날마다 쓴 양. */
    const sums = (q) => new Map(q.view === 'day' ? q.hours.map((b) => [b.hour_ts, q.talks.reduce((a, t) => a + (b[t.id] || 0), b.rest || 0)]) : q.days.map((b) => [b.day_start, b.weight]));
    /** 앞 나무의 키에서 이어 갈 길이의 이름. 기간이나 프로젝트를 바꾸면 --move, 한 주와 30일에 새 기록이 오면 --grow. 나머지는 잇지 않는다. */
    const carry = (q) => {
      const was = sums(v), now = [...sums(q)];
      if (q.view !== v.view || (q.view !== 'day' && (now.length !== was.size || now[0]?.[0] !== [...was.keys()][0]))) return '--move';
      const moved = now.filter(([at, used]) => G.foot - G.Y(Math.abs(used - (was.get(at) ?? 0))) > 3).map(([at]) => at);
      if (moved.some((at) => at < (q.view === 'day' ? q.now - 2 * HOUR : now.at(-1)[0]))) return '--move'; // 지난 시각까지 달라졌으면 사람이 바꾼 것이다
      return moved.length && q.view !== 'day' ? '--grow' : null;
    };
    function slide(values, name) {
      const { trees, x0, gap } = G, tall = new Map(trees.map((b) => [b.slot, b.tall]));
      clearTimeout(late); late = 0; next = null;
      ghost.style.display = 'none';
      past = (x) => tall.get(Math.floor((x - x0) / gap)) ?? 0;
      v = values;
      m.rise((parseFloat(getComputedStyle(el).getPropertyValue(name)) || .32) * 1000, ease);
    }

    m.rise();
    return {
      update(values) {
        if (values.until || v.until || !G || G.ground < 30 || isStill(m.o)) { show(values, false); return; }
        const name = carry(values);
        if (name) { slide(values, name); return; }
        if (values.view !== 'day') { show(values, false); return; }
        const wait = SAVE_MS - (performance.now() - drawnAt);
        if (news(values) !== news(v) || rose(values) || wait <= 0) { show(values, news(values) !== news(v)); return; }
        next = values;
        late ||= setTimeout(() => { late = 0; if (next) show(next, false); }, wait);
      },
      set(changed) {
        const was = isStill(m.o);
        if (Object.keys(changed).every((key) => key === 'pace' || key === 'motion')) { Object.assign(m.o, changed); if (was === isStill(m.o)) return; }
        m.set(changed);
      },
      destroy() { clearTimeout(timer); clearTimeout(late); m.destroy(); },
      /** 되감기의 손잡이가 설 자리와, 그 자리의 시각. */
      handle: () => (G?.isDay && G.o.inset && !G.small ? { x: G.xNow, y: G.ground + 17, label: true } : null),
      timeAt: (x) => (G?.isDay ? clamp(G.first + (x - G.x0) / G.gap * HOUR, G.first, v.now) : null),
      hit(x, y) {
        if (!G || y > G.ground + 30) return null;
        const { trees, marks, isDay, x0, gap, n, ground, storms, small, S } = G;
        const near = marks.findLast((q) => Math.hypot(q.x - x, q.y - y) < q.near);
        if (near) return { kind: near.kind, id: near.id, x: near.x, y: near.y };
        if (isDay && !small) {
          const close = trees.filter((b) => Math.abs(b.x - x) < gap * 1.2).flatMap((b) => fruitsOf(b).filter((q) => q.isRipe).map((q) => ({ b, q, x: b.x + b.bend * Math.sin(q.t / b.total * Math.PI) + q.side * (b.reach?.(q.t) ?? 0) * .8, y: G.foot + 3 - q.t }))).find((q) => Math.hypot(q.x - x, q.y - y) < q.q.r + 2);
          if (close) return { kind: 'talk', id: close.q.id, at: close.b.at, made: close.q.made, x: close.x, y: close.y };
        }
        const slot = Math.floor((x - x0) / gap), b = trees.find((q) => q.slot === slot && q.sum > 0);
        const storm = storms.find((q) => x > q.a - gap * .5 && x < q.b + gap * .5);
        if (storm && y < ground && y > S.top && (!b || y < b.top - 12)) return { kind: 'sky', id: storm.q.from, x: (storm.a + storm.b) / 2, y: Math.min(ground - G.high, b ? b.top - 12 : ground) };
        if (slot < 0 || slot >= n || !b) return null;
        if (!isDay) return { kind: 'day', id: dayId(b.at), x: b.x, y: b.top };
        const up = G.foot - y, on = y <= ground + 1 && b.layers.find((p, i) => up <= p.hi && (up >= p.lo || i === 0));
        return on && on.id !== 'rest' ? { kind: 'talk', id: on.id, at: b.at, x: b.x, y: G.foot - on.hi } : { kind: 'rest', id: b.at, x: b.x, y: b.top };
      },
    };
  }

  // ── 대화: 왼쪽에서 오른쪽으로 뻗은 가지 하나. 위로 선 잎이 요청마다 쓴 양, 아래의 물빛이 컨텍스트 ──

  function talk(el, values, options) {
    let v = values, G = null;
    const m = mount(el, options, (g, o, grow, css, font) => {
      const { width: w, height: h } = o, { cells } = v, n = cells.length, small = h < 180, side = small ? 6 : 16, x0 = side, x1 = w - side, cw = (x1 - x0) / n, mid = Math.round(h * (small ? .68 : .66)), up = mid - (small ? 8 : 44), down = h - mid - (small ? 8 : 34);
      const tone = shades(css), T = o.text, X = (i) => x0 + (i + .5) * cw, H = (used) => (up - 4) * used / v.scale.max, size = clamp(cw * .72, 4, 13);
      const idOf = (i) => cells[i].turnId ?? i, chosen = o.pick?.kind === 'turn' ? cells.findIndex((_, i) => idOf(i) === o.pick.id) : -1;
      const isLit = (i) => (o.lit ? o.lit.includes(idOf(i)) : chosen < 0 || chosen === i);
      // 컨텍스트를 모르는 요청은 앞뒤를 곧게 잇는다
      const known = cells.map((q) => (q.peak == null || !q.window_max ? null : q.peak / q.window_max));
      const full = (i) => { if (known[i] !== null) return known[i]; let a = i, b = i; while (a >= 0 && known[a] === null) a--; while (b < n && known[b] === null) b++; const l = known[a], r = known[b]; return l == null ? r ?? 0 : r == null || cells[b].compacted ? l : l + (r - l) * (i - a) / (b - a); };
      const last = full(n - 1), isWet = cells.some((_, i) => full(i) > .2), says = [], deep = (i) => mid + 3 + (down - 3) * Math.min(1, full(i)) * grow;
      if (isWet) {
        const wash = g.createLinearGradient(0, mid, 0, mid + down);
        wash.addColorStop(0, css('--water') + '55'); wash.addColorStop(1, css('--water')); g.fillStyle = wash;
        g.beginPath(); g.moveTo(x0, mid); g.lineTo(x0, deep(0));
        cells.forEach((q, i) => { const y = deep(i); if (q.compacted) g.lineTo(x0 + i * cw, y); g.lineTo(X(i), y); if (cells[i + 1]?.compacted) g.lineTo(x0 + (i + 1) * cw, y); });
        g.lineTo(x1, deep(n - 1)); g.lineTo(x1, mid); g.fill();
      }
      // 가지: 끝으로 갈수록 가늘다. 오래 쉰 곳에서 끊긴다
      const thick = (x) => (small ? 3 : 8) * (1 - .6 * (x - x0) / (x1 - x0)), open = Math.min(7, cw * .8);
      const limb = (a, b) => { if (b - a < 1) return; g.beginPath(); g.moveTo(a, mid - thick(a) / 2); g.lineTo(b, mid - thick(b) / 2); g.arc(b, mid, thick(b) / 2, UP, -UP); g.lineTo(a, mid + thick(a) / 2); g.arc(a, mid, thick(a) / 2, -UP, UP); g.fill(); };
      let from = x0;
      g.fillStyle = css('--bark');
      cells.forEach((q, i) => { if (q.rest_before_min && i) { limb(from, x0 + i * cw - open); from = x0 + i * cw + open * .4; } });
      limb(from, x1);
      cells.forEach((q, i) => {
        const r = rng(i + 7), x = X(i), tall = Math.max(3, H(q.weight) * grow), name = chosen === i ? '--brand-mark' : isLit(i) ? '--t1' : '--pale', foot = mid - 3;
        g.globalAlpha = isLit(i) ? 1 : .5;
        if (cw < 7 || tall < size * 1.3) { g.save(); g.translate(x, foot); g.rotate(UP); g.scale(tall, Math.min(tall, Math.max(4, cw * 1.25))); g.fillStyle = tone(name, i % 2 ? 1 : 2); g.fill(LEAF()); g.restore(); } else {
          g.strokeStyle = css('--bark-2'); g.lineWidth = 1.2; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, foot); g.lineTo(x, foot - tall + size * .6); g.stroke();
          const pairs = Math.max(1, Math.round((tall - size) / (size * .58)));
          for (let j = 0; j < pairs; j++) for (const s of [-1, 1]) leaf(g, x, foot - 2 - (j + (s > 0 ? .5 : 0)) * (tall - size) / pairs, size * (.86 + r() * .2), UP + s * (.95 + (r() - .5) * .3), tone(name, s > 0 ? 1 : 2));
          leaf(g, x, foot - tall + size, size, UP, tone(name, 2));
        }
        if (o.lit && isLit(i)) { g.fillStyle = css('--brand-mark'); g.beginPath(); g.roundRect(x - Math.max(1, cw * .35), Math.max(1, foot - tall - (q.failed ? 26 : 6)), Math.max(2, cw * .7), 3, 1.5); g.fill(); } // 거르고 남은 요청은 위에 한 획
        if (q.failed) { const e = small ? 6 : 11, y = Math.max(e, foot - tall - e * .8); snapped(g, css, x, Math.min(foot, foot - tall + 3), x + e * .25, y, e, small ? 1.6 : 2.4); }
        g.globalAlpha = 1;
        if (q.compacted) { g.fillStyle = css('--ink'); g.beginPath(); g.roundRect(x0 + i * cw - 1.5, mid - 8, 3, 16, 1.5); g.fill(); }
      });
      G = { x0, x1, cw, tops: cells.map((q) => mid - 3 - H(q.weight)) };
      if (small) return;
      const tick = Math.max(0, ...v.scale.ticks);
      if (tick) { const y = mid - 3 - H(tick), num = v.scale.format(tick); says.push({ rank: 2, text: v.scale.word ? [`${v.scale.word} ${num}`, num] : num, pad: PILL, slide: true, spots: [...along(x0, x1, y - 14), ...along(x0, x1, y + 15)], line: () => dotted(g, css, '--ink', x0, x1, y, { alpha: .35 }) }); }
      if (isWet) says.push({ rank: 3, text: T.full, pad: PILL, slide: true, spots: [w / 2, w * .25, w * .75, x0 + 40].map((x) => ({ x, y: mid + down })), line: () => dotted(g, css, '--sub', x0, x1, mid + down, { width: 1.5, dash: [2, 4] }) });
      if (known[n - 1] !== null && last > .2) says.push({ rank: 1, text: T.fill.replace('{n}', String(Math.round(last * 100))), weight: 700, pad: PILL, spots: [{ x: x1, y: mid + clamp((down - 3) * last * .5, 24, Math.max(24, down - 24)), align: 'right' }] });
      says.push({ rank: 1, text: v.ended ? T.last : T.now, weight: 700, spots: [{ x: x1, y: h - 12, align: 'right' }] });
      if (n > 1) says.push({ rank: 5, text: T.first, color: '--sub', spots: [{ x: x0, y: h - 12, align: 'left' }] });
      const crowns = cells.map((q, i) => ({ left: X(i) - cw / 2, right: X(i) + cw / 2, top: mid - 3 - H(q.weight) - (q.failed ? 14 : 0), bottom: mid + 4 }));
      write(g, css, font, o, { left: 0, top: 0, right: w, bottom: h }, [], crowns, says);
    });
    m.rise();
    return {
      update(values) { v = values; m.rise(); }, set: m.set, destroy: m.destroy,
      hit(x, y) { if (!G || y < 0 || y > m.o.height) return null; const i = Math.floor((x - G.x0) / G.cw); return i < 0 || i >= v.cells.length ? null : { kind: 'turn', id: v.cells[i].turnId ?? i, x: G.x0 + (i + .5) * G.cw, y: G.tops[i] }; },
    };
  }

  // ── 목록의 작은 그림: 잎 하나. 크기가 쓴 양, 모양이 한 일, 빛깔이 때(많이 쓴 다섯은 대화의 색) ──

  function talkMini(el, values, options) {
    let q = values;
    const m = mount(el, { ...options, motion: false }, (g, o, _grow, css) => {
      const s = (o.width - 4) * (.5 + .5 * Math.sqrt(clamp(q.size, 0, 1))), noon = Math.max(0, Math.sin((q.hour - 6) / 12 * Math.PI)), color = q.tint ? css(`--${q.tint}`) : `color-mix(in oklab, ${css('--far-day')} ${Math.round(noon * 100)}%, ${css('--far-night')})`;
      const blade = (x, y, size, angle, fat) => leaf(g, x, y, size, angle, color, fat), stalk = (to) => { g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(to, 0); g.stroke(); };
      const veins = (...lines) => { g.strokeStyle = css('--face'); g.lineWidth = 1.4; g.beginPath(); lines.forEach(([ax, ay, bx, by]) => { g.moveTo(s * ax, s * ay); g.lineTo(s * bx, s * by); }); g.stroke(); };
      g.translate(o.width / 2, o.height / 2); g.rotate(-Math.PI / 4); g.translate(-s / 2, 0); g.lineCap = 'round';
      if (q.did === 'run') { stalk(s * .7); for (const x of [.16, .42]) for (const d of [-1, 1]) blade(s * x, 0, s * .42, d * .95, 1.1); blade(s * .6, 0, s * .4, 0, 1.2); } // 겹잎: 명령
      else if (q.did === 'read') { blade(0, 0, s, 0, .62); veins([.12, 0, .84, 0]); } // 버들잎: 읽기
      else if (q.did === 'answer') { stalk(s * .3); g.fillStyle = color; g.beginPath(); g.arc(s * .62, 0, s * .33, 0, TAU); g.fill(); veins([.32, 0, .72, 0]); } // 둥근 잎: 글로 된 답
      else { blade(0, 0, s, 0, 1.25); veins([.1, 0, .86, 0], ...[.3, .5].flatMap((x) => [-1, 1].map((d) => [x, 0, x + .16, d * .17]))); } // 잎맥이 선 넓은 잎: 파일
    });
    m.rise();
    return { update(values) { q = values; m.paint(); }, set: m.set, destroy: m.destroy, hit: () => ({ kind: 'talk', id: q.id, x: 0, y: 0 }) };
  }

  // ── 반복되는 문제 한 줄: 가지. 옹이가 나온 날, 동여맨 곳이 문서에 넣은 날, 잎이 안 나온 날, 꽃이 재발 없음 ──

  function path(el, values, options) {
    let d = values;
    const days = () => 30 + d.ahead;
    const m = mount(el, options, (g, o, grow, css) => {
      const { width: w, height: h } = o, cw = w / days(), mid = Math.round(h * .68), X = (i) => i * cw, isStuck = d.kind === 'stuck', tone = shades(css), dim = (i) => (o.pick && o.pick.id !== i ? .4 : 1), end = Math.min(d.goal + 1, days()), size = clamp(cw * .95, 7, 13);
      for (let i = 0; i < 30; i++) {
        g.fillStyle = css('--sub'); g.globalAlpha = dim(i) * .55; g.fillRect(X(i) + cw / 2 - .5, mid + 8, 1, i % 7 === 1 ? 6 : 3);
        if (d.hits[i] == null) { g.globalAlpha = .3; g.fillRect(X(i) + cw / 2 - 2, mid - 1, 4, 2); continue; } // 기록이 없던 날에는 가지도 없다
        const t = 5 - 2 * i / 30; g.globalAlpha = dim(i); g.fillStyle = css('--bark'); g.fillRect(X(i), mid - t / 2, cw + .5, t);
      }
      if (d.door != null) {
        for (let i = d.door; i < 30; i++) if (d.hits[i] === 0) { const s = i % 2 ? 1 : -1, x = X(i) + cw * .3; g.globalAlpha = dim(i); leaf(g, x, mid - 1, size * (.4 + .6 * grow), UP + s * .5 + .25, tone('--t1', i % 3 ? 2 : 1)); leaf(g, x + cw * .2, mid + 1, size * .62 * grow, .55, tone('--t1', 1)); }
        g.globalAlpha = 1;
        if (d.goal > 29 && !d.stopped) { dotted(g, css, '--sub', X(30) + 3, X(end) - 15, mid, { width: 1.5, dash: [3, 4] }); g.lineWidth = 1.5; g.beginPath(); g.ellipse(X(end) - 8, mid - 1, 4, 5.5, 0, 0, TAU); g.stroke(); }
      }
      d.hits.forEach((n, i) => {
        if (!n) return;
        const c = X(i) + cw / 2;
        g.globalAlpha = dim(i);
        if (isStuck) {
          const tall = 7 + (mid - 12) * n / d.top * grow, s = Math.min(cw * .62, 9);
          g.fillStyle = css('--call'); g.beginPath(); g.moveTo(c - s * 1.1, mid + 3); g.bezierCurveTo(c - s * .5, mid - 2, c - s * .6, mid - tall, c, mid - tall); g.bezierCurveTo(c + s * .6, mid - tall, c + s * .5, mid - 2, c + s * 1.1, mid + 3); g.fill();
          return;
        }
        const r = (4 + 5 * Math.sqrt(n / d.top)) * (.4 + .6 * grow), disc = (color, radius) => { g.fillStyle = css(color); g.beginPath(); g.arc(c, mid, radius, 0, TAU); g.fill(); };
        disc('--face', r + 2); disc('--bark', r); g.strokeStyle = css('--face'); g.lineWidth = 1.2; g.beginPath(); g.arc(c, mid, r * .5, 0, TAU); g.stroke();
      });
      g.globalAlpha = 1;
      if (d.door == null) return;
      const x = X(d.door);
      g.strokeStyle = g.fillStyle = css('--ink'); g.lineWidth = 2; g.lineCap = 'round';
      g.beginPath(); for (const k of [-4, 0, 4]) { g.moveTo(x + k - 1.5, mid + 6); g.lineTo(x + k + 1.5, mid - 6); } g.moveTo(x, mid - 7); g.lineTo(x, 9); g.stroke();
      g.beginPath(); g.arc(x, 8, 3.5, 0, TAU); g.fill();
      if (d.stopped) flower(g, css, X(end) - 8, mid - 7, 9 * grow);
    });
    m.rise();
    return {
      update(values) { d = values; m.rise(); }, set: m.set, destroy: m.destroy,
      hit(x, y) { const i = Math.floor(x / m.o.width * days()); return i < 0 || i >= days() || y < 0 || y > m.o.height ? null : { kind: 'day', id: i, x: (i + .5) * m.o.width / days(), y: 6 }; },
    };
  }

  return { day, talk, talkMini, path };
})();
