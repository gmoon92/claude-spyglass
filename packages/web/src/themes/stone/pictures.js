/* 돌 테마의 그림. 돌 하나 = 대화 하나, 켜의 두께 = 쓴 양(곧은 눈금). 값이 무엇으로 그려지는지는 map.md */
(() => {
  const { abs, min, max, hypot, round, sqrt, sin, cos, floor, cbrt, ceil } = Math;
  const DPR = () => min(2, devicePixelRatio || 1);
  let FONT = 'sans-serif'; // 그림이 놓인 칸의 글꼴. 언어마다 다르다
  const canvas = () => document.createElement('canvas');
  const rnd = (seed) => { let s = (seed * 2654435761) >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const hash = (v) => { let h = 2166136261; for (const c of String(v)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) % 99991 + 1; };
  const clamp = (v, a = 0, b = 1) => min(b, max(a, v)), sum = (a) => a.reduce((x, y) => x + y, 0), ease = (t) => 1 - (1 - t) ** 3;
  /* ── 색 ── */
  const lin = (c) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4), gam = (c) => (c <= .0031308 ? c * 12.92 : 1.055 * max(c, 0) ** (1 / 2.4) - .055);
  /* 하늘과 기둥의 색은 보라 쪽으로 조금 기운 셈(.0815)으로 골라 둔 것이라 그대로 둔다. 대화의 색은 메뉴의 점과 같아야 하므로 바른 셈(tint)을 쓴다 */
  const toLab = (h, u = .0815) => { const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255)), l = cbrt(.4122 * r + .5363 * g + u * b), m = cbrt(.2119 * r + .6807 * g + .1074 * b), s = cbrt(.0883 * r + .2817 * g + .63 * b); return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s]; };
  const tint = (h) => toLab(h, .0514);
  const toRgb = ([L, a, b]) => { const l = (L + .3963 * a + .2158 * b) ** 3, m = (L - .1056 * a - .0639 * b) ** 3, s = (L - .0895 * a - 1.2915 * b) ** 3; return [4.0767 * l - 3.3077 * m + .231 * s, -1.2685 * l + 2.6098 * m - .3413 * s, -.0042 * l - .7034 * m + 1.7076 * s].map((c) => clamp(gam(c))); };
  const css = (lab, al = 1) => `rgba(${toRgb(lab).map((v) => round(v * 255))},${al})`;
  function look(el) { const c = getComputedStyle(el), v = (n) => c.getPropertyValue('--' + n).trim(), o = {}; for (const n of 'face lift line ink sub brand brand-mark live t1 t2 t3 t4 t5 rest call water usual ring seam cast mist low spring summer autumn winter weave-1 weave-2 weave-3'.split(' ')) o[n] = v(n); o.strong = +v('sky-strong') || .5; const hours = (n, lab) => { const stops = v(n).split(',').map((s) => { const [h, x] = s.trim().split(/\s+/); return [+h, lab(x)]; }); return (h) => { h = ((h % 24) + 24) % 24; const i = stops.findIndex((s) => s[0] > h), a = stops[i - 1], b = stops[i], k = (h - a[0]) / (b[0] - a[0]); return a[1].map((p, j) => p + (b[1][j] - p) * k); }; }; o.sky = hours('sky', toLab); o.far = hours('far', tint); FONT = c.fontFamily; return o; }

  /* ── 돌결: [{ v 두께, lab 색, kind, edge 0~1, i }] → 512칸 띠 ── */
  const N = 512;
  function grain(list) {
    const px = new Uint8Array(N * 8), all = sum(list.map((t) => t.v)) || 1, seg = []; let at = 0, k = 0;
    for (const t of list) { seg.push({ a: at, b: at + t.v / all, t }); at += t.v / all; }
    for (let x = 0; x < N; x++) {
      const lo = x / N, hi = (x + 1) / N, lab = [0, 0, 0], m = [0, 0, 0, 0]; let W = 0; while (k < seg.length - 1 && seg[k].b <= lo) k++;
      for (let q = k; q < seg.length && seg[q].a < hi; q++) { const s = seg[q], w = max(1e-5, min(s.b, hi) - max(s.a, lo)), thin = (s.b - s.a) * N < 2.2; for (let j = 0; j < 3; j++) lab[j] += s.t.lab[j] * w; W += w; if (q && (lo + .5 / N - s.a) * N < 2.2) m[0] = max(m[0], (s.t.edge || 0) * (thin && s.t.edge < 1 ? .35 : 1)); if (s.t.kind === 'run') m[1] += w; else if (s.t.kind === 'edit') m[2] += w; else if (s.t.kind === 'read') m[3] += w; }
      const c = toRgb(lab.map((v) => v / W)); px.set([c[0] * 255, c[1] * 255, c[2] * 255, 255], x * 4); px.set([m[0] * 255, m[1] / W * 255, m[2] / W * 255, m[3] / W * 255], (N + x) * 4);
    }
    return { px, seg };
  }
  /* 한 대화의 돌: 그 색 안에서 밝고 짙은 결을 지닌다. 같은 대화는 어디서나 같은 결이다 */
  function tone(lab, seed, v, edge = 1, calm = 0) {
    const R = rnd(seed), n = calm ? 5 : 6 + (R() * 4 | 0), out = [], C = hypot(lab[1], lab[2]), H = Math.atan2(lab[2], lab[1]);
    for (let j = 0; j < n; j++) { const q = R(), dl = calm ? (R() - .5) * .2 : q < .16 && j && j < n - 1 ? (edge === 1 ? .15 : .22) : q < .4 ? -.13 : (R() - .5) * .14, h = H + (calm ? 0 : (R() - .5) * .46), c = C * (dl > .2 ? .35 : 1 + (R() - .4) * .3); out.push({ v: .25 + R() ** 2 * 1.6, lab: [clamp(lab[0] + dl, .2, .95), cos(h) * c, sin(h) * c], edge: j ? .1 : edge }); }
    const a = sum(out.map((o) => o.v)); out.forEach((o) => { o.v *= v / a; }); return out;
  }

  /* ── WebGL 하나를 모든 돌이 나눠 쓴다 ── */
  const VS = 'attribute vec2 a;varying vec2 v;void main(){v=a;gl_Position=vec4(a,0.,1.);}';
  const FS = `#define sm smoothstep
  precision highp float;varying vec2 v;uniform sampler2D T;uniform vec2 S,C,L,H,E;uniform float dot1,px,mode,crack,coreK,asp,wav,rows;
  float h1(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}
  float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
  float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n2(p);p=mat2(1.6,1.2,-1.2,1.6)*p+9.7;a*=.5;}return s;}
  vec2 vor(vec2 p){vec2 i=floor(p),f=fract(p);float a=9.,id=0.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 g=vec2(x,y),o=vec2(h1(i+g),h1(i+g+7.3));float d=dot(g+o-f,g+o-f);if(d<a){a=d;id=h1(i+g+3.1);}}return vec2(sqrt(a),id);}
  void main(){
    vec2 p=v;float t,al=1.,rim;vec2 dir;
    if(mode<1.5){
      vec2 q=p;float c=cos(E.x),s=sin(E.x);q=mat2(c,-s,s,c)*q;q.x*=E.y;
      float a=atan(q.y,q.x);vec2 u=vec2(cos(a),sin(a));
      float R=.83*(1.+.2*(n2(u*1.05+S)-.5)+.09*(n2(u*2.3+S*1.7)-.5));
      float d0=length(q)/R;vec2 k=q-C*max(0.,1.-d0);float d=mix(length(k)/R,d0,sm(.45,1.,d0));
      al=1.-sm(1.-px/R,1.+px/R,d0);rim=1.-d0;dir=normalize(p+1e-5);
      if(al<=0.){gl_FragColor=vec4(0.);return;}
      float env=sm(0.,.3,d)*(1.-sm(.55,1.,d));
      t=d+(fb(q*1.7+S)-.47)*.5*env+(n2(q*7.+S)-.5)*.022*env;t=clamp(pow(clamp(t,0.,1.),1.12),0.,1.);
    }else{
      vec2 q=vec2(p.x*asp,p.y);float y=p.y*.5+.5;
      vec2 m=mode>2.5?vec2(q.x*.3,q.y*.45):vec2(p.x*.8,q.y*rows);
      float w=((fb(m+S)-.47)*1.5+(n2(m*vec2(2.5,2.)+S)-.5)*.4)*wav;
      t=clamp(y+w*sm(0.,wav*2.,y)*(1.-sm(1.-wav*2.,1.,y)),0.,1.);rim=(1.-y)*2.;dir=vec2(0.,1.);
    }
    if(mode>.5&&mode<1.5){float e=floor(t*65535.);gl_FragColor=vec4(floor(e/256.)/255.,mod(e,256.)/255.,0.,1.);return;}
    vec3 col=texture2D(T,vec2(t,.25)).rgb;vec4 k=texture2D(T,vec2(t,.75));
    vec2 pp=mode<1.5?p:mode>2.5?vec2(p.x*asp,p.y)*.3:vec2(p.x*.5,p.y*rows*.5);
    float n=fb(pp*3.1+S*2.),ang=atan(p.y-C.y*.5,p.x-C.x*.5),fr=mode<1.5?1.:mode>2.5?.32:rows*.5;
    float lines=sin(t*340.*fr+n*5.)*.5+.5,wide=sin(t*96.*fr+n*3.)*.5+.5;
    col=mix(col,col*col*1.12+.02,(wide*.34+.08)*(.5+.5*k.b));
    col=mix(col,mix(col,vec3(1.,.985,.95),.5),lines*(.1+.42*k.a));
    col=mix(col,mix(col,vec3(1.),.55),sm(.5,.78,n)*(mode>2.5?.12:.34)*(1.-k.b*.7));
    if(k.g>.02){float ring=floor(t*dot1),cnt=floor(dot1*.46+ring*(dot1>20.?2.2:4.));vec2 b=vec2(fract((ang/6.2832)*cnt+h1(vec2(ring,2.))),fract(t*dot1))-.5;float dd=length(b*vec2(1.,.9));col=mix(col,mix(vec3(1.,.97,.9),col,.25),k.g*(1.-sm(.16,.24,dd))*.82);col=mix(col,col*.62,k.g*sm(.3,.24,dd)*sm(.2,.25,dd)*.7);}
    col=mix(col,vec3(1.,.985,.96),k.r*.62);
    if(coreK>0.&&mode<1.5){vec2 vv=vor((p+(vec2(n2(p*9.+S),n2(p*9.+S+4.))-.5)*.1)*(21.+6./max(.3,coreK))+S);float in_=1.-sm(.06*coreK+.04,.14*coreK+.07,t);vec3 cr=mix(col*1.04,vec3(1.,.995,.98),.34+.34*vv.y)*(.86+.24*vv.y);cr=mix(cr,cr*.86,sm(.0,.05*coreK+.03,t)*.3);cr+=pow(vv.y,9.)*.4;col=mix(col,cr,in_*.92);}
    col+=(h1(v*911.+S)-.5)*.022;
    float dome=sm(0.,mode<1.5?.17:.05,rim),z=mix(.25,1.,dome);vec3 nn=normalize(vec3(dir*(1.-dome)*1.1+(vec2(n2(pp*3.+S),n2(pp*3.+S+5.))-.5)*.05,z));
    vec3 li=normalize(vec3(L,.9));float df=max(dot(nn,li),0.),sp=pow(max(dot(reflect(-li,nn),vec3(0.,0.,1.)),0.),26.);
    col*=.66+.5*df;col+=sp*.42*(1.-dome*.6);
    if(mode<1.5){float sh=dot(p,normalize(L));col+=sm(.1,.62,sh+.14*n)*.075;col*=1.-.24*(1.-sm(0.,.05,rim));col+=texture2D(T,vec2(.97,.25)).rgb*pow(1.-rim,9.)*.18*max(0.,-dot(dir,normalize(L)));}
    else if(mode<2.5){float cx=abs(p.x);col*=1.03-.5*pow(cx,3.4);col+=exp(-pow((p.x+.46)*5.,2.))*.13;}
    if(crack>0.){float cy=p.y-(n2(vec2(p.x*5.,1.)+S)-.5)*.34-(n2(vec2(p.x*17.,4.)+S)-.5)*.07,wd=crack*.03*sm(-.35,.75,p.x),cr=(1.-sm(wd*.5,wd+.008,abs(cy)))*step(-.35,p.x);col=mix(col,vec3(.05,.03,.05),cr*.94);col+=(1.-sm(wd+.006,wd+.03,abs(cy-.012)))*(1.-cr)*.16*sm(-.3,.6,p.x);}
    if(H.y>H.x){float in_=sm(H.x-.004,H.x+.004,t)*(1.-sm(H.y-.004,H.y+.004,t)),g=dot(col,vec3(.3,.59,.11));col=mix(mix(col,mix(vec3(g),col,.75)*.6,.22),col,in_);col=mix(col,vec3(1.),(1.-sm(0.,.006,min(abs(t-H.x),abs(t-H.y))))*.9);}
    gl_FragColor=vec4(clamp(col,0.,1.)*al,al);
  }`;
  const LIT = [-.55, .75]; let gl, glc, U, texs, pr, par, late = 0, sun = LIT;
  function boot() {
    if (glc) return gl; glc = canvas(); glc.width = glc.height = 512; gl = glc.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); if (!gl) return null;
    par = gl.getExtension('KHR_parallel_shader_compile'); pr = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(pr, o); }
    gl.bindAttribLocation(pr, 0, 'a'); gl.linkProgram(pr); return gl;
  }
  /* 다 만들어졌나. 아직이면(late) 하늘과 눈금만 두고 돌과 기둥은 비웠다가, 되면 솟는다. WebGL 이 없는 곳에서는 단색으로 그린다 */
  function ready() {
    if (U) return true; if (!boot()) return false; if (par && !gl.getProgramParameter(pr, par.COMPLETION_STATUS_KHR)) { late = 1; return false; }
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { gl = null; return false; } gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    U = {}; for (const n of ['S', 'C', 'L', 'H', 'E', 'dot1', 'px', 'mode', 'crack', 'coreK', 'asp', 'wav', 'rows']) U[n] = gl.getUniformLocation(pr, n);
    texs = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texs); for (const k of ['MIN_FILTER', 'MAG_FILTER', 'WRAP_S', 'WRAP_T']) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], k[0] === 'M' ? gl.LINEAR : gl.CLAMP_TO_EDGE);
    return true;
  }
  /* w×h 는 그릴 점의 수. 그린 뒤 glc 의 왼쪽 아래에 있다 */
  function paint(g, seed, w, h, o = {}) {
    w = max(2, round(w)); h = max(2, round(h)); if (glc.width < w || glc.height < h) { glc.width = max(glc.width, w); glc.height = max(glc.height, h); }
    gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, g.px);
    const R = rnd(seed), s = [R() * 40 + 3, R() * 40 + 3], c = [(R() - .5) * .6, (R() - .5) * .6], e = [R() * 6.28 + (o.turn || 0), 1 + R() * .2];
    gl.uniform2f(U.S, ...s); gl.uniform2f(U.C, ...c); gl.uniform2f(U.E, ...e); gl.uniform2f(U.L, ...sun); gl.uniform2f(U.H, ...(o.hover || [1, 0])); for (const [k, z] of Object.entries({ dot1: o.dot || 26, px: 2 / min(w, h), mode: o.mode || 0, crack: o.crack || 0, coreK: o.core ?? 1.2, asp: w / h, wav: o.wav || .02, rows: o.rows || 1 })) gl.uniform1f(U[k], z);
    gl.drawArrays(gl.TRIANGLES, 0, 3); return [w, h];
  }
  const blit = (x, [w, h], X, Y, W, H) => x.drawImage(glc, 0, glc.height - h, w, h, X, Y, W, H);
  const sheet = (w, h) => { const c = canvas(), k = DPR(); c.width = max(1, ceil(w * k)); c.height = max(1, ceil(h * k)); const x = c.getContext('2d'); x.scale(k, k); return [c, x]; };
  /* 둥근 돌 한 장 */
  function pebble(g, seed, D, o) { D = round(D); const [c, x] = sheet(D, D); if (ready()) blit(x, paint(g, seed, D * DPR(), D * DPR(), o), 0, 0, D, D); else if (!late) { x.fillStyle = css(g.seg[0].t.lab); x.beginPath(); x.arc(D / 2, D / 2, D * .42, 0, 7); x.fill(); } return c; }
  /* 선 기둥 한 장. 켜의 두께는 그대로이고 결만 3px 안에서 물결친다 */
  function pillar(x, g, seed, X, Y, W, H, r) { const k = DPR(); x.save(); x.beginPath(); x.roundRect(X, Y, W, H, [r, r, min(3, H / 2), min(3, H / 2)]); x.clip(); if (ready()) blit(x, paint(g, seed, W * k, H * k, { mode: 2, wav: min(.06, 2.6 / H), rows: H / W }), X, Y, W, H); else if (!late) g.seg.forEach((s) => { x.fillStyle = css(s.t.lab); x.fillRect(X, Y + H * (1 - s.b), W, H * (s.b - s.a) + 1); }); x.restore(); }

  const fmt = (v) => (v >= 1e8 ? `${+(v / 1e8).toFixed(1)}억` : v >= 1e4 ? `${round(v / 1e4).toLocaleString()}만` : round(v).toLocaleString());
  const HOUR = 36e5, hourOf = (t) => { const d = new Date(t); return d.getHours() + d.getMinutes() / 60; }, md = (t) => { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const text = (x, t, X, Y, c, size = 12, w = 600, al = 'left') => { x.font = `${w} ${size}px ${FONT}`; x.textAlign = al; x.fillStyle = c; x.fillText(t, X, Y); };
  /* 글자 뒤만 가장자리 없이 부드럽게 재운다. 모양은 그림 밖에 두고 그 그림자만 쓴다 */
  const hush = (x, c, X, Y, w, a, m = 9) => { const k = DPR(); x.save(); x.globalAlpha = a; x.fillStyle = x.shadowColor = c; x.shadowBlur = m * k; x.shadowOffsetX = 4000 * k; x.beginPath(); x.roundRect(X - 4000 - m, Y - 10 - m, w + m * 2, 13 + m * 2, m); x.fill(); x.restore(); };
  /* 그림 위의 작은 글. 어두운 화면은 뒤를 재우고, 밝은 화면은 뒤가 하얗게 뜨지 않게 글자를 진하게 한다. 가장 밝거나 짙은 하늘에서도 대비 4.5 를 넘는다 */
  const deep = (x, q, o, c) => { const on = !q.dark && c === o.sub; if (on) x.globalAlpha = .82; return on ? o.ink : c; };
  /* 글의 자리는 뼈대의 q.seat 가 정한다(components/picture/seats.ts). 못 앉은 글은 null 이라 그리지 않는다 */
  let ruler; const wide = (t, size, w) => { ruler ??= sheet(1, 1)[1]; ruler.font = `${w} ${size}px ${FONT}`; return ruler.measureText(t).width; }, blot = (x, y, r) => ({ left: x - r, top: y - r, right: x + r, bottom: y + r });
  const fit = (x, t, w) => { if (x.measureText(t).width <= w) return t; const a = [...t]; while (a.length && x.measureText(a.join('') + '…').width > w) a.pop(); return a.join('').trimEnd() + '…'; };
  const rest = matchMedia('(prefers-reduced-motion: reduce)');
  const MAIN = { Read: 'read', Grep: 'read', Glob: 'read', Edit: 'edit', Write: 'edit', Bash: 'run' }, did = (c) => { const n = { read: 0, edit: 0, run: 0 }; for (const [k, q] of Object.entries(c.tools || {})) if (MAIN[k]) n[MAIN[k]] += q * (MAIN[k] === 'edit' ? 1.6 : 1); const b = Object.entries(n).sort((a, z) => z[1] - a[1])[0]; return b[1] ? b[0] : 'talk'; };
  /* 나를 기다림 = 기운 네모, 막힘 = 갈라진 두 조각 */
  function sign(x, kind, X, Y, c, k = 1) { x.save(); x.translate(X, Y); x.scale(k, k); x.fillStyle = c; if (kind === 'waiting') { x.rotate(.785); x.fillRect(-5, -5, 10, 10); } else { x.transform(1, 0, -.3, 1, 0, 0); x.fillRect(-5, -5.5, 4, 11); x.fillRect(1.4, -5.5, 4, 11); } x.restore(); }
  /* 그린 모양 위에 돌결을 한 번에 입힌다 */
  function veil(c, W, H, seed, al = .8) { if (!ready()) return; const k = DPR(), [t, x] = sheet(W, H), g = grain(tone([.56, 0, 0], seed, 1, 0).concat(tone([.56, 0, 0], seed + 1, 1, .2))); blit(x, paint(g, seed, W * k, H * k, { mode: 2, wav: .05, rows: max(.5, H / W * 2) }), 0, 0, W, H); x.globalCompositeOperation = 'destination-in'; x.drawImage(c, 0, 0, W, H); const y = c.getContext('2d'); y.save(); y.globalCompositeOperation = 'overlay'; y.globalAlpha = al; y.drawImage(t, 0, 0, W, H); y.restore(); }

  /* ── 그림 하나의 살림 ── build 는 값이 눈에 보일 만큼 바뀔 때 한 번, frame 은 솟거나 바뀌는 동안만(바뀔 때는 30장까지).
     되풀이는 그 자리만 덮는 얇은 겹 둘(도는 빛, 떠오른 돌)에 그린다. 겹이 유리 판에 닿으면 장마다 그 흐림을 다시 셈하므로 좁을수록 좋다: full 10장, slow 4장, still 0장. 도는 것이 없으면 타이머도 없다.
     쉬지 않고 돌지는 않는다. 빛이 한 바퀴 도는 한 참(1.4~1.9초)이 지나면 그 다섯 배쯤 쉬고, 쉬는 동안은 깨울 타이머 하나뿐이다 */
  function mount(el, opts, make) {
    const cv = canvas(); cv.style.cssText = 'display:block;width:100%;height:100%;border-radius:inherit'; el.replaceChildren(cv); const x = cv.getContext('2d'), thin = [canvas(), canvas()], gs = thin.map((c) => c.getContext('2d')); let o = { ...opts }, pic, raf = 0, tm = 0, tt = 0, t0 = 0, dead = 0, beat = 0;
    const pace = () => (o.motion === false || rest.matches ? 'still' : o.pace || (document.hasFocus() ? 'full' : 'slow')), still = () => pace() === 'still', gone = () => dead || !cv.isConnected, now = () => (still() ? 1e15 : performance.now());
    const lay = (t) => { const B = pic.boxes?.(t) || [], k = DPR(); thin.forEach((c, i) => { if (!B[i]) return c.remove(); const [X, Y, w, h] = B[i].map(round), at = [X, Y, w, h, k].join(); if (c.at !== at) { c.at = at; c.width = w * k; c.height = h * k; c.style.cssText = `position:absolute;left:${X}px;top:${Y}px;width:${w}px;height:${h}px;pointer-events:none`; gs[i].setTransform(k, 0, 0, k, -X * k, -Y * k); } if (!c.isConnected) { if (getComputedStyle(el).position === 'static') el.style.position = 'relative'; el.append(c); } }); return B; };
    const build = () => {
      late = 0; const k = DPR(); const w = round(o.width * k), h = round(o.height * k); if (cv.width !== w) cv.width = w; if (cv.height !== h) cv.height = h; ready(); pic = make(o, look(el)); if (late) { clearTimeout(tm); tm = setTimeout(() => { if (!gone()) rise(); }, 16); }
      lay(now());
    };
    const pass = () => 1900 - 500 * pic.rate, turn = (t) => (beat && t >= beat ? clamp((t - beat) / pass()) : 0);
    const show = (t) => { const k = DPR(), p = t0 ? clamp((t - t0) / 600) : 1, z = p < 1 ? null : pic.zone?.(t); x.setTransform(k, 0, 0, k, 0, 0); if (z) { x.save(); x.beginPath(); x.rect(...z); x.clip(); } x.clearRect(...(z || [0, 0, o.width, o.height])); pic.frame(x, p, t, z); if (z) x.restore(); if (pic.boxes) { lay(t).forEach((b, i) => b && gs[i].clearRect(...b)); pic.over(...gs, t, p, turn(t)); } return p < 1 || t < (pic.rush || 0) ? 2 : t < (pic.until || 0) ? 1 : 0; };
    const tick = () => { clearTimeout(tt); if (gone() || still() || !pic.alive) return; if (document.hidden) { tt = setTimeout(tick, 1000); return; } const t = performance.now(); beat ||= t; if (t >= beat) { lay(t); pic.over(...gs, t, 1, turn(t)); if (t - beat >= pass()) beat = t + 9200 - 1800 * pic.rate; } tt = setTimeout(tick, t < beat ? beat - t : pace() === 'full' ? 125 : 250); };
    const step = (t) => { raf = 0; if (gone()) return; if (document.hidden) { tm = setTimeout(go, 500); return; } const more = show(still() ? 1e15 : t); if (more === 2) go(); else if (more) tm = setTimeout(go, pic.gap || 24); else { t0 = 0; tick(); } }, go = () => { clearTimeout(tt); if (!dead && !raf) raf = requestAnimationFrame(step); };
    const play = () => { if (show(now())) go(); else { t0 = 0; tick(); } };
    const rise = () => { build(); t0 = still() ? 0 : performance.now(); play(); };
    return { rise, redo() { if (!pic || late) return rise(); build(); if (pic.rush) t0 = 0; play(); }, still, risen: () => (t0 ? ease(clamp((performance.now() - t0) / 600)) : 1), set(n) { if (!cv.isConnected) return; const big = ('width' in n && n.width !== o.width) || ('height' in n && n.height !== o.height) || 'dark' in n || 'text' in n || 'lit' in n || ('inset' in n && JSON.stringify(n.inset) !== JSON.stringify(o.inset)); Object.assign(o, n); if (big) build(); else if (pic.pick) pic.pick(); play(); }, hit: (a, b) => pic.hit(a, b), now: () => pic, destroy() { dead = 1; cancelAnimationFrame(raf); clearTimeout(tm); clearTimeout(tt); el.replaceChildren(); } };
  }

  /* 값이 바뀌면 처음부터 다시 솟지 않고 그 자리에서 이어진다. gist 는 눈에 보이는 것만 추린 글이고, 그것이 같으면 다시 그리지 않는다 */
  const out = (m, put, gist = () => NaN) => { let last, at; m.rise(); return { update(n) { const k = gist(put(n)), to = at !== n.until; at = n.until; if (k === last) return to && m.set({}); last = k; m.redo(); }, set: m.set, hit: m.hit, destroy: m.destroy }; };
  /* 앞 그림에서 새 그림으로. 둘 다 있는 곳이 옅어지지 않게 새것이 다 서고 나서 앞것이 사라진다 */
  const fade = (x, was, now, g, W, H) => { if (g < 1 && was) { x.globalAlpha = min(1, 2 - 2 * g); x.drawImage(was, 0, 0, W, H); } x.globalAlpha = was ? min(1, 2 * g) : 1; x.drawImage(now, 0, 0, W, H); x.globalAlpha = 1; };
  /* 도는 빛: 한쪽만 밝은 부채. 한 번 그려 두고 돌려 쓴다 */
  let fan; const wedge = () => { if (fan) return fan; const [c, x] = sheet(96, 96), w = x.createConicGradient(0, 48, 48); for (const [a, b] of [[0, 0], [.45, 0], [.93, 1], [.97, 1], [1, 0]]) w.addColorStop(a, css([0, 0, 0], b)); x.fillStyle = w; x.fillRect(0, 0, 96, 96); return (fan = c); };
  const ramp = (x, a, ...stops) => { const g = x[a.length > 4 ? 'createRadialGradient' : 'createLinearGradient'](...a); for (const q of stops) g.addColorStop(...q); return g; };
  const box = (x, ...a) => { x.save(); x.beginPath(); x.rect(...a); x.clip(); };
  const pill = (x, c, X, Y, w, h, r) => { x.fillStyle = c; x.beginPath(); x.roundRect(X, Y, w, h, r); x.fill(); }, badge = (x, o, kind, X, Y, k) => { const r = 13 * max(.62, k); pill(x, o.lift, X - r, Y - r, r * 2, r * 2, r); sign(x, kind, X, Y, o.call, k); };

  /* ── day ── 하루: 뒤의 옅은 언덕 하나가 그 시각에 쓴 모두, 앞의 돌 하나가 대화 하나의 한 시각(넓이가 쓴 양). 한 주와 30일: 하루가 기둥 하나 */
  const ymd = (t) => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); }, whose = (p) => (p.kind === 'mark' ? p.id.replace(/(waiting|stuck|running)$/, '') : p.id);
  /* 그 대화의 돌. 무늬 다섯은 색을 빼도 갈린다: 가운데의 수정, 촘촘한 줄, 점이 박힌 띠, 테두리만 다른 색, 짙은 몸에 흰 고리. 같은 대화는 어디서나 같은 무늬이고 시각마다 조금 돌려 놓는다 */
  function own(id, lab, D, n, crack = 0, turn = 0) {
    const sd = hash(id), q = (v, dl, k = 1, dh = 0, kind = '', edge = 0) => { const c = hypot(lab[1], lab[2]) * k, h = Math.atan2(lab[2], lab[1]) + dh; return { v, lab: [clamp(lab[0] + dl, .16, .96), cos(h) * c, sin(h) * c], kind, edge }; };
    const [core, list] = [
      [4.2, [q(.3, .2, .4), q(.1, .14, .6, 0, 'read', .5), q(.14, -.15, 1.25), q(.05, .2, .4), q(.16, .01, 1), q(.1, .1, .75, -.05, 'read'), q(.15, -.06, 1.1)]],
      [.5, Array.from({ length: 21 }, (_, i) => q(i % 2 ? .75 : 1, i % 2 ? .2 : i % 4 ? -.14 : -.03, i % 2 ? .3 : 1.15, i % 4 ? .35 : -.2))],
      [2.2, [q(.2, .1, .5), q(.07, -.2, 1.1, -.4), q(.27, -.08, 1, -.2, 'run'), q(.05, .14, .5, 0, 'read', 1), q(.27, .02, 1.05, .1, 'run'), q(.12, .1, .7, .2)]],
      [0, [q(.16, -.16, 1.3, .1), q(.1, -.05, 1.1), q(.5, .07, .8, .12), q(.06, .2, .2, 0, '', .6), q(.18, -.27, .9, -.9)]],
      [0, [q(.1, .28, .3, 0, 'read'), q(.24, -.2, 1.1), q(.05, .34, .12, 0, '', 1), q(.2, -.16, 1.2, .2), q(.045, .32, .15, 0, '', 1), q(.36, -.22, 1)]]
    ][(n + 5) % 5];
    return pebble(grain(list), sd, D, { crack, turn, core, dot: 13 });
  }
  /* 수정 하나: 여섯모 기둥에 뾰족한 끝. 빛을 받는 면, 앞면, 그늘진 면 */
  const gem = (x, X, Y, len, turn, lab) => { const w = len * .23, f = (dl, k, pts) => { x.fillStyle = css([clamp(lab[0] + dl, .2, .98), lab[1] * k, lab[2] * k]); x.beginPath(); pts.forEach(([a, b]) => x.lineTo(a * w, -b * len)); x.fill(); }; x.save(); x.translate(X, Y); x.rotate(turn); f(-.06, .9, [[.35, 0], [1, .04], [1, .6], [0, 1], [.35, .66]]); f(.2, .45, [[-.45, 0], [.35, 0], [.35, .66], [0, 1], [-.45, .68]]); f(.32, .2, [[-1, .04], [-.45, 0], [-.45, .68], [0, 1], [-1, .62]]); x.restore(); };
  /* 파일을 남긴 부탁만큼 밝은 결에 맺힌다. 다섯까지이고, 무늬마다 밝은 결의 자리가 다르다 */
  const SEAM = [.58, .6, .59, .74, .62], budAt = (n, sd) => [SEAM[(n + 5) % 5], -1.9 + rnd(sd)() * .5], grow = (x, D, lab, n, made, sd) => { const R = rnd(sd), r = D * .415, m = min(5, made), [at, a0] = budAt(n, sd); for (const i of [3, 4, 1, 2, 0]) { if (i >= m) continue; const side = [0, -1, 1, -2, 2][i], a = a0 + side * .2, len = max(3.5, r * (.4 - abs(side) * .07 + R() * .04)); gem(x, D / 2 + cos(a) * r * at, D / 2 + sin(a) * r * at, min(len, r * (1.04 - at) + 1), a + 1.571 + side * .12, lab); } };
  function day(el, values, opts) {
    let v = values, was, carry = null, seen = new Map(), fog = new Map(), lift = null;
    /* --ease 의 곡선 */
    const glide = (k) => { if (k >= 1) return 1; const at = (s, a, b) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s * s * b + s ** 3; let lo = 0, hi = 1; for (let i = 0; i < 14; i++) { const q = (lo + hi) / 2; if (at(q, .2, .2) < k) lo = q; else hi = q; } return at(lo, .8, 1); }, SLIM = 12;
    const kept = new Map(), lifted = (t) => (lift ? lift.a + (lift.b - lift.a) * (lift.b ? ease(clamp((t - lift.t0) / 1600)) : clamp((t - lift.t0) / 2400) ** 2) : 0), level = (f, t) => f.a + (f.b - f.a) * clamp((t - f.t0) / 4000);
    /* 지금 보이는 자리와 크기. 있던 돌은 1.2초에 이어지고, 새 돌은 0.9초에 떨어져 한 번 살짝 튄다 */
    const spot = (s, t) => { if (s.a) { const g = ease(clamp((t - s.t0) / 1200)); return [s.a[0] + (s.x - s.a[0]) * g, s.a[1] + (s.y - s.a[1]) * g, s.a[2] + (s.D - s.a[2]) * g, 1]; } if (s.born) { const g = clamp((t - s.born) / 900); return [s.x, s.y - (g < .7 ? 150 * (1 - (g / .7) ** 2) : sin((g - .7) / .3 * 3.1416) * 7), s.D, min(1, g * 5)]; } return [s.x, s.y, s.D, 1]; };
    /* 물음의 돌이 오르내리는 길: 가운데와, 빛무리까지의 반지름 */
    const track = (u, e) => { const at = (i) => (1 - e) ** 2 * u.a[i] + 2 * e * (1 - e) * u.c[i] + e * e * [u.x, u.y][i]; return [at(0), at(1), (u.a[2] + (u.D - u.a[2]) * e) / u.D * u.r * 1.5]; }, HALO = 2.3 / 1.5;
    /* 창만 한 장은 지금 것과 앞 것 둘뿐이라 번갈아 쓴다. 값이 바뀔 때마다 새로 만들면 그 값이 셈보다 크다 */
    const bin = {}; let turnOf = 0; const sheetOf = (name, w, h) => { const k = DPR(), c = (bin[name + turnOf] ||= canvas()), W = ceil(w * k), H = ceil(h * k); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const x = c.getContext('2d'); x.reset(); x.scale(k, k); return [c, x]; };
    const m = mount(el, opts, (q, o) => {
      turnOf ^= 1; const t = performance.now(), W = q.width, H = q.height, N = ceil(W / 2) + 1; if (carry && ((carry.on && t >= carry.t0 + carry.ms) || carry.line.length !== N)) carry = null; if (carry) was = null; const C = carry, small = H < 190, isDay = v.view === 'day', names = Object.fromEntries((v.talks || []).map((t) => [t.id, t.name])), ids = Object.keys(names), rows = (isDay ? v.hours : v.days) || [], marks = v.marks || [], fs = small ? 10 : 12, T = q.text || {};
      const end = ceil((v.now || 0) / HOUR) * HOUR, n = isDay ? 24 : rows.length || 1, ins = q.inset || (small ? { left: 4, right: 4, top: 8, bottom: 20 } : { left: 20, right: 20, top: max(34, H * .1), bottom: 42 }), gy = H - ins.bottom, top = ins.top, x0 = ins.left, x1 = W - ins.right, sw = (x1 - x0) / n, bw = min(small ? 14 : 46, sw * .76), room = gy - top, k = room * (isDay ? .66 : 1) / v.scale.max;
      const num = v.scale.format || fmt, word = v.scale.word, say = (t) => (word && t === max(...v.scale.ticks) ? word + ' ' : '') + num(t), total = (r) => r.weight ?? sum(Object.entries(r).filter(([a, b]) => a !== 'hour_ts' && typeof b === 'number').map(([, b]) => b)), labOf = (id) => tint(o['t' + (ids.indexOf(id) + 1)] || o.rest);
      const cols = rows.map((r, j) => { const i = isDay ? round((r.hour_ts - end) / HOUR) + 24 : j, all = total(r), cx = x0 + (i + .5) * sw; return { i, r, all, h: all ? max(2, all * k) : 0, cx, x: cx - bw / 2, at: isDay ? r.hour_ts : r.day_start, id: isDay ? r.hour_ts : ymd(r.day_start), last: !isDay && j === n - 1 }; }).filter((c) => c.i >= 0 && c.i < n), tot = sum(cols.map((c) => c.all)) || 1;
      const hs = Array(26).fill(0); if (isDay) cols.forEach((c) => (hs[c.i + 1] = c.h)); const hill = (X) => { const f = clamp((X - x0) / sw + .5, 0, 25), i = min(24, floor(f)), z = f - i; return hs[i] + (hs[i + 1] - hs[i]) * z * z * (3 - 2 * z); }, high = (X) => (isDay ? hill(X) : cols.find((c) => abs(c.cx - X) < bw / 2 + 3)?.h || 0);

      const old = was && was.W === W && was.H === H && was.view === v.view && was.ring === o.ring ? was : null, live = (v.live || marks.filter((a) => a.kind === 'running')).map((a) => a.talkId); if (!old) seen = fog = new Map();
      /* 빛은 진짜 시각의 해와 달 쪽에서 온다: 새벽은 왼쪽, 한낮은 위, 저녁은 오른쪽, 밤은 달이 다시 왼쪽부터. 돌에 닿는 빛은 한 시간에 한 번 기운다 */
      const clock = hourOf(v.now || 0), noon = clock >= 6 && clock < 18, arc = (c) => (c >= 6 && c < 18 ? c - 6 : (c + 6) % 24) / 12 * 3.1416, bow = arc(round(clock) % 24); if (isDay && v.now) sun = [-.7 * cos(bow), .45 + .35 * sin(bow)];

      /* 바탕: 그날의 하늘과 땅. 빛은 창 끝까지 번진다 */
      const [back, p] = sheetOf('back', W, H); let veil;
      const h0 = hourOf(end), sky = (dl) => ramp(p, [0, 0, W, 0], ...Array.from({ length: 49 }, (_, i) => { const a = [0, 0, 0]; for (let j = -2; j <= 2; j++) o.sky(h0 + clamp((i / 48 * W - x0) / sw, -5, 27) + j * .6).forEach((z, c) => { a[c] += z / 5; }); return [i / 48, css([a[0] + dl, a[1], a[2]])]; }));
      /* 지금의 해나 달이 뒤에서 비추는 빛 */
      const shine = (b, now) => { if (small || !v.now) return; const clock = hourOf(now), noon = clock >= 6 && clock < 18; const a = arc(clock), X = x0 + (x1 - x0) * a / 3.1416, Y = gy - room * (.2 + .6 * sin(a)), c = o.sky(clock), R = min(W, H) * (noon ? .5 : .34), l = noon ? [min(.9, c[0] + .1), c[1], c[2]] : [.8, 0, -.03]; b.save(); b.beginPath(); b.rect(0, 0, W, gy); b.clip(); b.globalAlpha = noon ? .42 : .26; b.fillStyle = ramp(b, [X, Y, 0, X, Y, R], [0, css(l)], [.4, css(l, .42)], [1, css(l, 0)]); b.fillRect(X - R, Y - R, R * 2, R * 2); b.restore(); };
      const ground = (now) => {
      const [base, b] = sheet(W, H); b.fillStyle = o.ring; b.fillRect(0, 0, W, H);
      if (isDay) {
        b.fillStyle = sky(0); b.globalAlpha = o.strong; b.fillRect(0, 0, W, gy); b.globalAlpha = o.strong * .5; b.fillRect(0, gy, W, H - gy); b.globalAlpha = 1; b.fillStyle = ramp(b, [0, 0, 0, gy], [0, o.ring + 'f2'], [.34, o.ring + 'dc'], [.74, o.ring + '9c'], [1, o.ring + '62']); b.fillRect(0, 0, W, gy); for (const [a, z] of [[x0, 0], [x1, W]]) if (abs(a - z) > 60) { b.fillStyle = ramp(b, [a, 0, z, 0], [0, o.ring + '00'], [1, o.ring + 'b0']); b.fillRect(min(a, z), 0, abs(a - z), H); }
        if (now) shine(b, now);
        /* 철: 땅 가까이의 빛만 조금 따뜻하거나 차다 */
        if (o[v.season]) { b.fillStyle = ramp(b, [0, 0, 0, gy], [.25, o[v.season] + '00'], [1, o[v.season] + '2e']); b.fillRect(0, 0, W, gy); }
        /* 한도에 가까우면 어둠이 돌의 결처럼 겹겹이 내려온다 */
        if (now && v.low > 0) for (let j = 0; j < 3; j++) { const d = gy * (.16 + .34 * min(1, v.low)) * (1 - j * .2), e = (X) => d + gy * .016 * (sin(X / 97 + j * 2.1) + .6 * sin(X / 41 + j * 4)); const f = new Path2D(), g = new Path2D(); f.moveTo(-60, -60); for (let X = -60; X <= W + 60; X += 6) f.lineTo(X, e(X)); f.lineTo(W + 60, -60); f.closePath(); g.rect(-60, -60, W + 120, H + 120); g.addPath(f); b.save(); b.fillStyle = o.low; b.globalAlpha = .45; b.fill(f); b.clip(g, 'evenodd'); b.globalAlpha = .6; b.shadowColor = o.cast; b.shadowBlur = 20 * DPR(); b.fill(f); b.restore(); }
      } else {
        b.fillStyle = ramp(b, [0, 0, 0, gy], [0, o.ring], [1, o.face]); b.fillRect(0, 0, W, gy);
      }
      b.fillStyle = ramp(b, [0, gy, 0, H], [0, o.ring + '66'], [1, o.ring]); b.fillRect(0, gy, W, H - gy); return [base, b]; }, skyKey = [W, H, k, v.scale.ticks, end, floor((v.now || 0) / 6e5), v.low, v.season, o.ring, q.dark, DPR(), x0, x1, gy].join(), [base, b] = old && old.skyKey === skyKey ? [old.base, old.base.getContext('2d')] : ground(v.now || 0);
      if (isDay) {
        /* 언덕 */
        p.beginPath(); p.moveTo(x0 - sw / 2, gy); for (let X = x0 - sw / 2; X <= x1 + sw / 2; X += 2) p.lineTo(X, gy - hill(X)); p.lineTo(x1 + sw / 2, gy); p.fillStyle = veil = sky(q.dark ? .1 : -.1); p.globalAlpha = q.dark ? .5 : .46; p.fill();
      } else {
        for (const c of cols) if (c.h) pillar(p, grain([...Array(max(1, round(c.h / 46)))].flatMap((_, j) => tone(toLab(c.last ? o['brand-mark'] : o['weave-2']), hash(c.at) + j, 1, .1))), c.i * 7 + 3, c.x, gy - c.h, bw, c.h, min(bw * .22, c.h / 2));
      }
      const ay = gy + (small ? 14 : 26), says = []; let mid = 0; const put = (...a) => says.push(a);
      if (isDay) { const h0 = round(hourOf(end)); for (let i = 1; i < 23; i++) { const h = (h0 + i) % 24; if (h % (small ? 6 : 3)) continue; const X = x0 + i * sw; if (!small && h === 0) { mid = X; says.unshift([T.yesterday || '어제', X - 9, ay, o.sub, 12, 600, 'right']); put(T.today || '오늘', X + 9, ay, o.ink, 12, 600); continue; } const t = T.hour ? T.hour(end - (24 - i) * HOUR) : h ? (h === 12 ? '정오' : h + '시') : '자정'; if (t) put(t, X, ay, o.sub, fs, 600, 'center'); } if (small) put(T.now || '지금', x1, ay, o.ink, fs, 750, 'right'); }
      else cols.forEach((c, j) => { if (!c.last && (n > 10 ? (n - 1 - j) % 5 : 0)) return; put(c.last ? T.today || '오늘' : T.day ? T.day(c.at) : n > 10 ? md(c.at) : '일월화수목금토'[new Date(c.at).getDay()], min(c.cx, x1 - 12), ay, c.last ? o.ink : o.sub, fs, c.last ? 750 : 600, 'center'); });
      /* 안쪽을 벗어나거나 어제, 오늘, 지금에 닿는 것은 빠진다. 이 셋은 늘 있다 */
      const seat = q.seat({ left: x0 - 12, top: 0, right: x1 + 12, bottom: H + 20 }, [], says.map((a) => ({ rank: [T.yesterday || '어제', T.today || '오늘', T.now || '지금'].includes(a[0]) ? 1 : 5, text: a[0], size: a[4], weight: a[5], spots: [{ x: a[1], y: a[2] - 4, align: a[6] || 'left' }] })), wide).flatMap((z, i) => (z ? [{ a: says[i], l: z.left, w: z.right - z.left }] : []));

      /* 돌: 큰 것부터 그 시각의 땅에 놓이고, 자리가 차면 위에 쌓인다. 다 못 들어가면 모두 같은 몫으로 줄인다. 너무 작은 것은 지름 6으로 그린다 */
      const all = isDay ? cols.flatMap((c) => ids.filter((id) => c.r[id] > 0).map((id) => ({ id, c, v: c.r[id], key: id + c.id }))).sort((a, z) => z.v - a.v) : [], rank = (s) => seen.get(s.key)?.n ?? 1e3, lastOf = (id) => all.filter((s) => s.id === id).sort((a, z) => z.c.i - a.c.i)[0], lo = small ? 4 : 6;
      for (const a of marks) { const s = lastOf(a.talkId); if (!s) continue; if (a.kind === 'waiting') s.m = a; else if (a.kind === 'stuck') (all.filter((s) => s.id === a.talkId).sort((x, y) => abs(x.c.at + HOUR / 2 - a.at) - abs(y.c.at + HOUR / 2 - a.at))[0]).stuck = a; }
      for (const id of live) { const s = lastOf(id); if (s) s.run = 1; } const peak = all[0]?.v, slid = old ? (end - old.end) / HOUR * sw : 0; if (seen.size) all.sort((a, z) => rank(a) - rank(z) || z.v - a.v);
      const roof = max(top, gy - min(300, (x1 - x0) * .38)), place = (s, set, pull) => {
        const r = s.r, far = max(sw * 1.7, r), a = x0 + r, z = x1 - r, by = set.filter((t) => abs(t.x - s.c.cx) < far + r * 2 + t.r + 3), home = seen.get(s.key); let best;
        for (let X = clamp(s.c.cx - far, a, z); X <= clamp(s.c.cx + far, a, z) + .1; X += max(2, r / 7)) { let y = gy - r; for (const t of by) { const d = abs(t.x - X), e = t.r + r; if (d < e) y = min(y, t.y - sqrt(e * e - d * d)); } /* 바로 밑이나 양옆이 받쳐 줄 때만 선다 */ let under = y > gy - r - 1, L = 0, R = 0; if (!under) for (const t of by) if (hypot(t.x - X, t.y - y) < t.r + r + 2.5 && t.y > y) { const d = (t.x - X) / (t.r + r); if (abs(d) < .24) under = 1; else if (d < 0) L = 1; else R = 1; } const cost = gy - y + abs(X - (home ? home.x - slid : s.c.cx)) * (home ? 1.5 : pull) + (home ? abs(y - home.y) - (gy - y) : 0) + (under || (L && R) ? 0 : 400) + (under && y < gy - r - 1 && !(L && R) ? r * 1.3 : 0); if (!best || cost < best.cost) best = { X, y, cost }; }
        s.x = best.X; s.y = best.y; set.push(s); return s.y - r >= roof;
      };
      const tuck = (s, set) => {
        const r = s.r, far = s.bead ? sw * 1.5 : max(sw * 1.7, r), a = x0 + r, z = x1 - r, by = set.filter((t) => abs(t.x - s.c.cx) < far + t.r + r * 2), home = seen.get(s.key), stay = home && clamp(home.x - slid, a, z); let best;
        for (let i = home ? -1 : 0, X; (X = i < 0 ? stay : clamp(s.c.cx - far, a, z) + i * 2.5) <= clamp(s.c.cx + far, a, z) + .1 || i < 0; i++) {
          const near = by.filter((t) => abs(t.x - X) < t.r + r + 3), from = abs(X - (home ? home.x - slid : s.c.cx)) * (home ? 1.5 : .9);
          for (const t of [null, ...near]) { const e = t && t.r + r, y = t ? t.y - sqrt(max(0, e * e - (t.x - X) ** 2)) : gy - r, c = (home ? abs(y - home.y) : gy - r - y) + from; if (y > gy - r + .1 || (best && c >= best.c)) continue; let ok = 1, L = !t, R = !t; for (const u of near) { const d = hypot(u.x - X, u.y - y); if (d < u.r + r - .4) { ok = 0; break; } if (d < u.r + r + 2 && u.y > y) { if (u.x < X) L = 1; else R = 1; } } if (ok && ((L && R) || (t && home && abs(X - stay) < 5))) best = { X, y, c }; }
        }
        if (best) { s.x = best.X; s.y = best.y; set.push(s); } return best;
      };
      let size = old && !slid ? old.size : min(150, room * (small ? .5 : .46), (x1 - x0) * .2), set = []; for (let go = 0; go < 40; go++, size *= .94) { set = []; let fits = 1; for (const s of all) { s.D = max(lo, size * sqrt(s.v / peak)); s.r = s.D * .415; if (seen.has(s.key) && tuck(s, set) ? s.y - s.r < roof : !place(s, set, .5)) fits = 0; } if (fits) break; }
      /* 끝난 부탁 하나가 크기가 모두 같은 작은 돌 하나. 큰 돌의 틈과 곁에 쌓인다. 다섯까지 하나씩, 여섯부터는 큰 것 하나가 다섯 */
      const beads = small ? [] : cols.flatMap((c) => ids.flatMap((id) => { const d = c.r.done?.[id] || 0, five = d > 5 ? floor(d / 5) : 0; return Array.from({ length: five + d - five * 5 }, (_, j) => ({ id, c, v: c.r[id] || 0, need: (j < five ? j * 5 + 5 : five * 5 + j - five + 1) / d, key: id + c.id + (j < five ? '+' + j : '#' + (j - five)), D: j < five ? 23 : 13, r: j < five ? 9.55 : 5.4, bead: 1 })); })).filter((s) => tuck(s, set));
      if (seen.size) for (const s of [...all, ...beads]) { const f = seen.get(s.key); if (!f) { s.born = s.lit = t; continue; } const a = spot(f, t); if (hypot(a[0] - s.x, a[1] - s.y) > 1 || abs(a[2] - s.D) > 1) { s.a = a; s.t0 = t; } s.glowD = f.glowD ?? f.D; s.lit = f.lit; if (!s.bead && s.D - s.glowD > 1) { s.lit = t; s.glowD = s.D; } }
      /* 방금 일어난 것만 빛난다. 프로젝트를 바꿔 늘어난 지난 일은 아니다 */
      const recent = (id, at) => !v.just || v.just.some((a) => a.id === id && a.at === at);
      const face = (s, made = s.made) => {
        const turn = s.bead ? 0 : (s.c.i * 37 % 11 - 5) * .12, dim = mid && s.c.cx < mid, key = [s.id, round(s.D), s.stuck ? 1 : 0, turn, dim, made && s.key, min(5, made), o.ring, DPR(), late, sun].join();
        if (!kept.has(key)) { const c = own(s.id, labOf(s.id), s.D, ids.indexOf(s.id), s.stuck ? 1 : 0, turn), z = s.D * 1.5, [e, y] = sheet(z, z), x = c.getContext('2d'); if (made && !late) grow(x, s.D, labOf(s.id), ids.indexOf(s.id), made, hash(s.key)); if (dim) { x.globalCompositeOperation = 'source-atop'; x.globalAlpha = .38; x.fillStyle = o.ring; x.fillRect(0, 0, s.D + 1, s.D + 1); } /* 그림자는 여기서 한 번 굽는다 */ y.shadowColor = o.cast; y.shadowBlur = s.D * .12 * DPR(); y.shadowOffsetX = -s.D * .05 * sun[0] * DPR(); y.shadowOffsetY = s.D * .04 * DPR(); y.drawImage(c, s.D / 4, s.D / 4, s.D, s.D); kept.set(key, [c, e]); }
        return kept.get(key);
      };
      for (const s of [...all, ...beads]) { s.made = s.bead || small || s.r < 8 ? 0 : s.c.r.made?.[s.id] || 0; [s.img, s.pic] = face(s); const f = seen.get(s.key); s.wink = f && !f.bead && s.made > (f.made || 0) && recent(s.id, s.c.at) ? t : f?.wink; if (s.wink === t) { const [c, x] = sheet(s.D, s.D); grow(x, s.D, labOf(s.id), ids.indexOf(s.id), s.made, hash(s.key)); s.gems = c; } else s.gems = f?.gems;
      } if (kept.size > 400) kept.clear();
      /* 재발 없음이 된 문제 하나에 바닥의 수정 하나. 셋까지이고, 넘거나 붙으면 큰 것 하나가 여럿이다. 돌 사이의 빈 곳에 선다 */
      const spots = [], pile0 = [...all, ...beads]; if (!small) { for (const a of marks.filter((a) => a.kind === 'clear').sort((a, z) => a.at - z.at)) { const c = isDay ? a.at >= end - 24 * HOUR && { cx: x0 + (24 - (end - a.at) / HOUR) * sw } : cols.find((c) => c.id === ymd(a.at)); if (c) spots.push({ x: clamp(c.cx, x0 + 12, x1 - 12), s: 21, list: [a] }); }
        while (spots.length > 1) { let n = 1; spots.forEach((q, i) => { if (i && q.x - spots[i - 1].x < spots[n].x - spots[n - 1].x) n = i; }); if (spots.length < 4 && spots[n].x - spots[n - 1].x >= 34) break; const z = spots[n]; spots.splice(n - 1, 2, { ...z, s: 27, list: [...spots[n - 1].list, ...z.list] }); }
        for (const q of spots) { const open = (set) => [0, 4, -4, 8, -8, 12, -12, 18, -18, 24, -24, 32, -32, 42, -42].find((d) => q.x + d > x0 && q.x + d < x1 && !set.some((s) => hypot(s.x - q.x - d, s.y - gy + 8) < s.r + 7)); if (isDay) q.x += open(pile0) ?? open(all) ?? 0; q.new = old && !old.clears.includes(q.list.at(-1).id) && recent(q.list.at(-1).id, q.list.at(-1).at); const z = q.s * 2.4, [c, y] = sheet(z, z); y.shadowColor = o.cast; y.shadowBlur = 5 * DPR(); for (const [d, l, a] of [[-.3, .62, -.42], [.32, .7, .36], [.02, 1, -.03]]) gem(y, z / 2 + d * q.s * .6, z * .72, q.s * l, a, toLab(o['brand-mark'])); q.img = c; q.z = z; } }
      /* 나를 기다리는 대화: 그 돌에서 작은 돌이 이어져 올라가 글 옆에 크게 떠 있다. 이 크기는 쓴 양이 아니라 기다림이다 */
      const ask = all.find((s) => s.m), hi = W - x1 < 60 ? 92 : 50, low = min(gy, ...all.filter((s) => s.x + s.r > x1 - 280).map((s) => s.y - s.r)) - 46, most = min(88, (x1 - x0) * .14), side = min(most, (max(top + 24, low) - hi) / 2, ins.say ? (x1 - ins.say - 14) / 2.45 : 99), under = min(most, (low - top) / 2), below = side < 44 && under > side, R = below ? under : side; let big = null; // 글의 오른쪽에 설 자리가 없으면 글 밑에 선다
      if (ask && !small && R > 34) { const from = all.filter((s) => s.id === ask.id).sort((a, z) => a.y - z.y)[0], X = x1 - R * 1.45, Y = below ? top + R : max(R + hi, top - R * 1.4), lab = labOf(ask.id), n = ids.indexOf(ask.id), a = [from.x, from.y - from.r], z = [X - R * .2, Y + R], [pic, g] = sheet(R * 3, R * 3), [halo, j] = sheet(R * 4.6, R * 4.6), c = [a[0] + (z[0] - a[0]) * .1 - 26, (a[1] + z[1]) / 2], dist = hypot(a[0] - z[0], a[1] - z[1]), N = clamp(round(dist / 34), 2, 7); big = { s: ask, x: X, y: Y, r: R, D: R / .415, a: [from.x, from.y, from.D], c, pic, halo, dots: Array.from({ length: N }, (_, i) => { const t = (i + 1) / (N + .7), D = 15 + t * 7; return { x: (1 - t) ** 2 * a[0] + 2 * t * (1 - t) * c[0] + t * t * z[0], y: (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * c[1] + t * t * z[1], D, t, img: own(ask.id, lab, D, n, 0, i * 1.3) }; }).filter((d) => !all.some((s) => hypot(s.x - d.x, s.y - d.y) < s.r + d.D * .42)) };
        const w = R * 2.3, h = R * 1.5, D = big.D; j.fillStyle = ramp(j, [w, w, R * .7, w, w, w], [0, o.call + '78'], [.45, o.call + '2e'], [1, o.call + '00']); j.fillRect(0, 0, w * 2, w * 2); g.save(); g.shadowColor = o.cast; g.shadowBlur = 24 * DPR(); g.shadowOffsetY = 8 * DPR(); g.drawImage(own(ask.id, lab, D, n), h - D / 2, h - D / 2, D, D); g.restore(); badge(g, o, 'waiting', h + R * .76, h - R * .76, 1.15); }
      if (big) lift = lift?.b ? { ...lift, big } : { big, a: old ? lifted(t) : 1, b: 1, t0: t }; else if (!old) lift = null; else if (lift?.b) lift = { ...lift, a: lifted(t), b: 0, t0: t }; if (lift && !lift.b && t > lift.t0 + 2400) lift = null;
      /* 거듭 막힌 시각: 그 시각의 돌에 뿌연 막, 심하면 물방울. 풀리면 닦이고 옅은 자국만 남는다 */
      const when = (T) => x0 + (24 - (end - T) / HOUR) * sw, skies = isDay && !small ? v.sky || [] : [], clouds = new Map(); for (const k of skies) { const f = fog.get(k.from); clouds.set(k.from, !f ? { a: old ? 0 : k.level, b: k.level, t0: t, k } : f.b === k.level ? { ...f, k } : { a: level(f, t), b: k.level, t0: t, k }); } fog = clouds;
      for (const f of fog.values()) { f.w = max(sw * 2, when(f.k.to) - when(f.k.from) + sw * 1.4); f.x = min((when(f.k.from) + when(f.k.to)) / 2, when(v.now) - f.w / 2); for (const s of all) if (s.c.at + HOUR > f.k.from && s.c.at <= f.k.to) { s.fog = f; const [c, y] = sheet(s.D, s.D), R = rnd(hash(s.key)); y.drawImage(s.img, 0, 0, s.D, s.D); y.globalCompositeOperation = 'source-in'; y.fillStyle = ramp(y, [0, 0, 0, s.D], [0, o.mist + '70'], [1, o.mist + 'e8']); y.fillRect(0, 0, s.D, s.D); if (f.k.kind === 'rain') { y.globalCompositeOperation = 'source-atop'; for (let i = 0; i < 9 + s.D / 9; i++) { const X = s.D * (.14 + R() * .72), Y = s.D * (.14 + R() * .72), r = 1.4 + R() * s.D * .03; y.fillStyle = o.ring + '8c'; y.beginPath(); y.ellipse(X, Y, r, r * 1.25, 0, 0, 7); y.fill(); y.fillStyle = o.mist; y.beginPath(); y.arc(X - r * .3, Y - r * .4, r * .38, 0, 7); y.fill(); } } s.film = c; } }
      let haze; if (fog.size) { const [c, y] = sheet(200, 200); y.fillStyle = ramp(y, [100, 100, 0, 100, 100, 100], [0, o.mist + 'a0'], [.5, o.mist + '58'], [1, o.mist + '00']); y.fillRect(0, 0, 200, 200); haze = c; }
      const stones = all.slice().sort((a, z) => a.y - z.y), pile = [...stones, ...beads]; if (mid) { p.globalCompositeOperation = 'destination-out'; p.globalAlpha = .4; p.fillStyle = o.ink; p.fillRect(0, 0, mid, gy); }
      let pool; const glass = (X, pile, set, from = back) => { const [mir, r] = set ? (pool ||= sheet(W, H)) : sheetOf('mir', W, H); r.save(); r.clearRect(0, gy, W, H - gy); box(r, 0, gy, W, H - gy); r.translate(0, gy); r.scale(1, -.5); r.globalAlpha = .45; box(r, 0, 0, X, W); r.drawImage(from, 0, -gy, W, H); r.restore(); for (const s of pile) { const [y, e] = set ? set.get(s) : [s.y, 1], D = s.D * e; r.drawImage(s.img, s.x - D / 2, y - D / 2 - gy, D, D); } r.restore(); r.globalCompositeOperation = 'destination-out'; r.fillStyle = ramp(r, [0, gy, 0, H], [0, o.ink + '33'], [.75, o.ink]); r.fillRect(0, gy, W, H - gy); r.restore(); return mir; }, mir = glass(W, pile);

      /* 기간을 바꾼 때: 보이던 윤곽에서 새 윤곽으로 간다. line 은 2px 마다의 높이, slot 은 기둥 사이의 틈을 기둥의 높이로 메운 것. 새 그림이 낮은 기슭에서는 나눌 비율이 없어 rest 가 메운다 */
      const cell = (X) => clamp(round(X / 2), 0, N - 1), brim = (ys) => { for (const s of pile) for (let i = max(0, ceil((s.x - s.r) / 2)); i < N && i * 2 <= s.x + s.r; i++) ys[i] = max(ys[i], gy - s.y + sqrt(max(0, s.r ** 2 - (i * 2 - s.x) ** 2))); return ys; }, slope = () => Array.from({ length: N }, (_, i) => (abs(i * 2 - (x0 + x1) / 2) > (x1 - x0 + sw) / 2 ? 0 : hill(i * 2)));
      let rims; const rim = () => (rims ||= brim(slope())), gone = (now) => (C ? glide(clamp((now - C.t0) / C.ms)) : 1), borne = (y, i, e) => y * e + C.line[i] * (1 - e) * y / max(rim()[i], SLIM), rest = (i, e) => C.line[i] * (1 - e) * clamp(2 - rim()[i] / SLIM), tall = (c, e) => (e < 1 ? c.h * e + C.slot[cell(c.cx)] * (1 - e) : c.h);
      const moved = (e) => {
        const [pic, p] = sheetOf('moved', W, H), d = DPR();
        if (isDay) { p.fillStyle = veil; p.globalAlpha = q.dark ? .5 : .46; for (const f of [(X) => rest(cell(X), e), (X) => borne(hill(X), cell(X), e)]) { p.beginPath(); p.moveTo(x0 - sw / 2, gy); for (let X = x0 - sw / 2; X <= x1 + sw / 2; X += 2) p.lineTo(X, gy - f(X)); p.lineTo(x1 + sw / 2, gy); p.fill(); } if (mid) { p.globalCompositeOperation = 'destination-out'; p.globalAlpha = .4; p.fillStyle = o.ink; p.fillRect(0, 0, mid, gy); } }
        else for (const c of cols) { const h = tall(c, e); if (h < .5) continue; if (c.h) p.drawImage(back, c.x * d, (gy - c.h) * d, bw * d, c.h * d, c.x, gy - h, bw, h); else { p.globalAlpha = .5; p.fillStyle = o.rest; p.fillRect(c.x, gy - h, bw, h); p.globalAlpha = 1; } }
        return pic;
      }, seenLine = (now) => { const e = gone(now); if (isDay) { const line = e < 1 ? rim().map((y, i) => max(borne(y, i, e), rest(i, e))) : rim(); return { line, slot: line }; } const fill = (half) => { const ys = Array(N).fill(0); for (const c of cols) for (let i = max(0, ceil((c.cx - half) / 2)); i < N && i * 2 <= c.cx + half; i++) ys[i] = tall(c, e); return ys; }; return { line: fill(bw / 2), slot: fill(sw / 2) }; };
      /* 되감기: 돌을 다시 쌓지 않고 그 시각까지의 것만 바로 아래로 내려앉혀 보인다. 빛은 그 시각의 해로 옮겨 간다 */
      const past = () => (isDay && v.until && v.until < v.now ? v.until : 0), part = (at, P) => (P && !v.cut ? clamp((P - at) / min(HOUR, v.now - at)) : 1), grown = (s, P) => { const k = part(s.c.at, P); return s.bead ? +(k >= s.need - 1e-9) : sqrt(k); }, grip = () => clamp(when(past() || v.now), x0 + 22, x1 - 22); let sky1, sat;
      const settle = (P) => { if (sat?.P === P) return sat.set; const set = new Map(); for (const s of low1) { const m = grown(s, P), r = s.r * m; if (!m) continue; let y = gy - r; for (const [t, [ty, tm]] of set) { const e = t.r * tm + r, d = abs(t.x - s.x); if (d < e - .5) y = min(y, ty - sqrt(e * e - d * d)); } set.set(s, [y, m]); } sat = { P, set }; return set; }, low1 = pile.slice().sort((a, z) => z.y - a.y);
      const corner = (s0) => { const a = past() && settle(past()).get(s0), s = a ? { ...s0, y: a[0], r: s0.r * a[1] } : s0; if (s.m && !big) return [s.x, s.y - s.r - (small ? 5 : 11)]; const e = max(s.r * .74, 12), z = s.x + e + 13 > x1 ? -1 : 1; return [s.x + z * e, s.y - e]; }, at = (c) => new Date(c.at).getHours() + '시';
      /* 높이 y 에서 그림에 걸리지 않는 첫 자리 */
      const free = (y, w) => { for (let X = x0; X < x1 - w; X += 6) { let ok = !pile.some((s) => hypot(max(0, abs(s.x - X - w / 2) - w / 2), max(0, abs(s.y - y + 11) - 8)) < s.r + 4); for (let Z = X; ok && Z <= X + w; Z += 6) ok = high(Z) < gy - y - 2; if (ok) return X; } return null; };
      /* 높은 눈금, 평소의 이름이 먼저 앉고, 이름표 뒤에 낮은 눈금이 앉는다. 돌과 언덕에 걸리지 않는 자리부터 댄다 */
      const topTick = max(...v.scale.ticks), hill24 = isDay ? 24 : 0, rows1 = small ? [] : [...v.scale.ticks.map((t) => ({ t, rank: t === topTick ? 2 : 6, size: 12, weight: 600, text: t === topTick && word ? [say(t), num(t)] : num(t), y: gy - t * k - 10 })), ...(v.typical ? [{ t: 0, rank: 3, size: 12, weight: 600, text: T.typical || '평소', y: gy - v.typical * k, pad: { x: 8, y: 3.8 } }] : [])];
      const widthOf = (a, t) => wide(t, 12, 600) + (a.t === topTick ? hill24 : 0), sitting = (list, held) => { const all = list.map((a) => ({ ...a, spots: [...[a.text].flat().map((t) => free(a.y + 4, widthOf(a, t) + (a.pad ? 16 : 0))).filter((X) => X != null), ...(a.rank < 4 ? Array.from({ length: max(1, floor((x1 - x0) / 24)) }, (_, i) => x0 + i * 24) : [])].map((X) => ({ x: X, y: a.y, align: 'left' })) })); const big = new Set(all.filter((a) => a.t && a.t === topTick).flatMap((a) => a.text)); return q.seat({ left: x0, top: 0, right: x1, bottom: gy + 12 }, held, all, (t, z, w) => wide(t, z, w) + (big.has(t) ? hill24 : 0)).map((z, i) => z && { ...z, t: list[i].t }); };
      /* 손잡이가 어제나 오늘에 닿으면 둘을 자정의 금 위쪽으로 함께 올린다 */
      const dates = seat.filter((z) => mid && [T.yesterday || '어제', T.today || '오늘'].includes(z.a[0])), held = ({ l, w }, gx) => abs(l + w / 2 - gx) <= w / 2 + 34, raise = (gx) => dates.some((z) => held(z, gx)), skyward = top + 18, dated = raise(grip()) ? dates.map(({ l, w }) => ({ left: l, top: skyward - 14, right: l + w, bottom: skyward + 4 })) : [];
      const signs = [...dated, ...(ins.say || ins.text ? [{ left: 0, top: 0, right: ins.say || ins.text, bottom: top }] : []), ...stones.filter((s) => s.stuck || (s.m && !big)).map((s) => blot(...corner(s), 12)), ...(big ? [blot(big.x, big.y, big.r + 6), ...big.dots.map((d) => blot(d.x, d.y, d.D * .42))] : []), ...spots.map((z) => ({ left: z.x - z.s * .6, top: gy - z.s, right: z.x + z.s * .6, bottom: gy }))];
      const said = sitting(rows1.filter((a) => a.rank < 4), signs).filter(Boolean);
      /* 이름표: 가장 많이 쓴 대화 하나에만 이름과 몫. 큰 돌이 둘러싸여 있으면 선이 다른 돌을 건너지 않는 그 대화의 바깥쪽 돌에 붙인다 */
      const amt = (id) => sum(cols.map((c) => c.r[id] || 0)), share = (id) => `${round(amt(id) / tot * 100)}%`, lead = ids.filter(amt).sort((a, z) => amt(z) - amt(a))[0], s1 = !small && all.find((s) => s.id === lead); let tag;
      if (s1) { b.font = `650 13px ${FONT}`; const nm = fit(b, names[lead], min(260, (x1 - x0) * .4)), pc = share(lead); const w1 = b.measureText(nm).width, w = w1 + b.measureText(pc).width + 24, things = [...pile, ...stones.filter((s) => s.stuck).map((s) => ({ x: corner(s)[0], y: corner(s)[1], r: 13 })), ...(big ? [big, ...big.dots.map((d) => ({ x: d.x, y: d.y, r: d.D * .42 }))] : [])], clear = (X, Y, g, h) => !things.some((a) => hypot(max(0, abs(a.x - X) - g), max(0, abs(a.y - Y) - h)) < a.r + 3);
        for (const s of stones.filter((s) => s.id === lead && s.r > 9).sort((a, z) => z.v - a.v)) for (const e of [-1, 0, 1]) for (let d = 14; d < 380; d += 7) { const least = d + (1 - s.v / s1.v) * 90; /* 이미 찾은 것보다 나을 수 없으면 그만 본다 */ if (tag && least >= tag.bad) break; for (const u of e ? [0, -.5, .5] : [0]) { const X = e ? s.x + e * (s.r + d + w / 2) : clamp(s.x, x0 + w / 2, x1 - w / 2), Y = e ? s.y + u * s.r : s.y - s.r - d - 6; if (X - w / 2 < x0 || X + w / 2 > x1 || Y < max(14, top - 14) || Y > gy - 14 || [...said, ...dated].some((z) => X - w / 2 < z.right + 8 && X + w / 2 > z.left - 8 && Y - 12 < z.bottom + 4 && Y + 12 > z.top - 4) || (tag && least + abs(u) * 8 >= tag.bad)) continue; if (!clear(X, Y, w / 2, 12)) continue; let bad = least + abs(u) * 8; for (let z = 6; z < d; z += 7) if (!(e ? clear(s.x + e * (s.r + z), Y, 0, 0) : clear(s.x, s.y - s.r - z, 0, 0))) bad += stones.some((a) => a.id === lead && hypot(a.x - (e ? s.x + e * (s.r + z) : s.x), a.y - (e ? Y : s.y - s.r - z)) < a.r) ? 30 : 60; if (!tag || bad < tag.bad) tag = { nm, pc, w1, w, X, Y, bad, s, e, u }; } } }
      if (tag && tag.nm.endsWith('…') && [...tag.nm].length < 7) tag = null;
      const ticks = [...said, ...sitting(rows1.filter((a) => a.rank > 4), [...signs, ...said, ...(tag ? [{ left: tag.X - tag.w / 2, top: tag.Y - 12, right: tag.X + tag.w / 2, bottom: tag.Y + 12 }] : [])]).filter(Boolean)], usual = ticks.find((z) => !z.t), lines = small ? v.scale.ticks : ticks.filter((z) => z.t).map((z) => z.t);
      /* 도는 대화의 돌: 결이 밝아진 한 장과 테두리 선을, 도는 부채로 비춘다 */
      const runs = stones.filter((s) => s.run), boxes = []; for (const s of runs) { const z = s.z = s.D * 1.16 + 12, [c, y] = sheet(z, z), at = (x, d) => { const w = s.D * (s.r + d) / s.r; x.drawImage(s.img, (z - w) / 2, (z - w) / 2, w, w); }, w = small ? 2 : 3.2; at(y, w + 1.5); y.globalCompositeOperation = 'source-in'; y.fillStyle = o.live; y.fillRect(0, 0, z, z); y.globalCompositeOperation = 'destination-out'; at(y, 1.5); y.globalCompositeOperation = 'source-over'; const [ring, k] = sheet(z, z); k.drawImage(c, 0, 0, z, z); s.ring = ring; at(y, 0); y.globalCompositeOperation = 'lighter'; y.globalAlpha = .75; at(y, 0); s.glow = c; boxes.push([s.x - z / 2, s.y - z / 2, s.x + z / 2, s.y + z / 2], ...(s.a ? [[s.a[0] - z / 2, s.a[1] - z / 2, s.a[0] + z / 2, s.a[1] + z / 2]] : [])); }
      const up = lift?.big, hull = up && [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1].reduce((b, e) => { const [X, Y, h] = track(up, e); return [min(b[0], X - h), min(b[1], Y - h - 4), max(b[2], X + h), max(b[3], Y + h + 4)]; }, [W, H, 0, 0]);
      const box4 = boxes.length && boxes.reduce((a, b) => [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]), now = Object.fromEntries(pile.map((s) => [s.key, s]));
      const fresh = (s) => (v.hours || []).find((h) => h.hour_ts === s.c.at)?.[s.id] ?? s.v, last = was; sun = LIT; seen = new Map([...all, ...beads].map((s, n) => [s.key, Object.assign(s, { n })])); was = { W, H, ring: o.ring, skyKey, view: v.view, end, size, base, back, mir, hs, k, clears: marks.filter((a) => a.kind === 'clear').map((a) => a.id) };
      /* 바뀔 때 다시 그릴 자리: 움직이거나 빛나는 돌과, 높이가 달라진 언덕과, 그 비침. 눈에 보이는 것이 없으면 한 장으로 끝낸다. 시각이 넘어가거나 안개가 바뀌거나 큰 돌이 뜨는 동안만 모두 */
      const slow = max(0, ...[...fog.values()].map((f) => (f.a === f.b ? 0 : f.t0 + 4000)), lift ? lift.t0 + (lift.b ? 1600 : 2400) : 0), dirty = []; let far = 0; if (old) { for (const s of pile) { const on = (z) => z && t - z < 1200, p = [[s.x, s.y, s.D]]; if (s.a) { p.push(s.a); far = max(far, hypot(s.a[0] - s.x, s.a[1] - s.y), abs(s.a[2] - s.D)); } if (s.born === t) { p.push([s.x, s.y - 150, s.D]); far = 150; } if (p[1] || on(s.lit) || on(s.wink)) for (const [X, Y, D] of p) dirty.push([X - D * .8 - 8, Y - D * .8 - 8, X + D * .8 + 8]); } for (const q of spots) if (q.new) dirty.push([q.x - q.z, gy - q.z, q.x + q.z]); if (isDay && old.end === end) hs.forEach((h, i) => { const d = abs(h - old.hs[i]); far = max(far, d); if (d > 1.5) dirty.push([x0 + (i - 2.5) * sw, gy - max(h, old.hs[i]) - 4, x0 + (i + 1.5) * sw]); }); }
      const whole = old && (!isDay || old.end !== end || v.scale.ticks.some((a) => abs(a * (k - old.k)) > 1.5) || slow > t), moves = old && (whole || dirty.length), until = moves ? max(t + 1200, slow) : 0; let zone = null, shown = 0;
      if (moves && !whole) { const X = max(0, floor(min(...dirty.map((b) => b[0])))), Y = max(0, floor(min(...dirty.map((b) => b[1])))), R = min(W, ceil(max(...dirty.map((b) => b[2])))), B = min(H, ceil(gy + (gy - Y) * .5) + 2); zone = [X, Y, R - X, B - Y]; }
      if (C && !C.on) { C.on = 1; C.t0 = performance.now(); } /* 그림을 세우는 시간은 가는 시간에 넣지 않는다 */
      return {
        rush: C ? C.t0 + C.ms : 0, seenLine,
        /* 한 장에 반 점쯤 움직일 만큼만 장을 나눈다: 모두 바뀌면 시계처럼 75ms(1.2초보다 길면 50ms), 돌 하나가 떨어지면 33ms, 나머지는 50~90ms. 장마다 그림 전체가 화면에 다시 겹친다 */
        until, gap: whole ? (slow > t ? 50 : 75) : far >= 150 ? 33 : clamp(600 / max(1, far), 50, 90), zone: (t) => (shown && zone && !past() && t < until ? zone : null), pick() { shown = 0; }, get alive() { return !past() && (runs.length || lift); }, rate: max(0, ...(v.live || []).map((a) => clamp(a.rate || 0))), boxes(t) { const f = (b) => b && [b[0], b[1], b[2] - b[0], b[3] - b[1]]; if (!up) return [f(box4)]; const [X, Y, h] = track(up, 1); return [f(box4), f(past() || t >= lift.t0 + 2400 ? [X - h, Y - h - 5, X + h, Y + h + 1] : hull)]; },
        /* 얇은 겹: 도는 빛과 기다리는 큰 돌 */
        /* 떠오른 돌: 얼마나 떠올랐고 얼마나 옅은가 */
        afloat(t, pr) { const P = past(), pk = q.pick; if (!lift || (P && !(lift.b && lift.big.s.m.at <= P))) return null; const e = (P ? 1 : lifted(t)) * ease(clamp(pr * 2 - 1)); return e < .005 ? null : { u: lift.big, e, dim: pk && (pk.kind === 'talk' || pk.kind === 'mark') && whose(pk) !== lift.big.s.id ? .4 : 1 }; },
        over(x, y, t, pr, u0 = 0) {
          const P = past(), calm = P || t > 1e14 || u0 <= 0 || u0 >= 1, go = u0 * u0 * (3 - 2 * u0); if (hull) y.clearRect(hull[0], hull[1], hull[2] - hull[0], hull[3] - hull[1]);
          if (!P) for (const s of runs) { const [X, Y, D] = spot(s, t), z = s.z; if (calm || pr < 1 || gone(t) < 1) { x.clearRect(X - z / 2, Y - z / 2, z, z); continue; } const L = floor(X - z / 2) - 1, M = floor(Y - z / 2) - 1, S = ceil(z) + 3, k = z * D / s.D; x.save(); x.beginPath(); x.rect(L, M, S, S); x.clip(); x.clearRect(L, M, S, S); x.globalAlpha = sqrt(sin(3.1415 * go)); x.drawImage(s.glow, X - k / 2, Y - k / 2, k, k); x.globalAlpha = 1; x.globalCompositeOperation = 'destination-in'; x.translate(X, Y); x.rotate(go * 6.283); x.drawImage(wedge(), -z * .75, -z * .75, z * 1.5, z * 1.5); x.restore(); }
          const f = this.afloat(t, pr); if (!f) return; const { u, e, dim } = f, [X, Y, h] = track(u, e), sway = calm ? 0 : (cos(go * 6.283) - 1) * 2 * e; y.globalAlpha = dim * min(1, e * 4); y.drawImage(u.pic, X - h, Y + sway - h, h * 2, h * 2); y.globalAlpha = 1;
        },
        frame(x, pr, now, only) {
          shown = pr === 1; const off = (X, Y, r) => only && (X + r < only[0] || X - r > only[0] + only[2] || Y + r < only[1] || Y - r > only[1] + only[3]), pk = q.pick, one = pk && (pk.kind === 'talk' || pk.kind === 'mark'), e0 = ease(pr), P = past(), g = moves && !P ? clamp((now - t) / 1200) : 1, PX = P ? when(P) : W; if (P) { x.drawImage(sky1 ||= ground(0)[0], 0, 0, W, H); shine(x, P); } else fade(x, last?.base, base, g, W, H); x.fillStyle = o.line; for (const t of lines) x.fillRect(x0, gy - t * k, x1 - x0, 1); const e1 = P || pr < 1 ? 1 : gone(now), pass = e1 < 1, view = pass ? moved(e1) : back, set = P ? settle(P) : pass ? new Map(pile.map((s) => [s, [gy - borne(gy - s.y, cell(s.x), e1), 1]])) : null; if (P || pass) { const d = DPR(); x.drawImage(glass(PX, [...set.keys()], set, view), 0, gy * d, W * d, (H - gy) * d, 0, gy, W, H - gy); } else if (g < 1) fade(x, last.mir, mir, g, W, H); else { x.globalAlpha = e0; x.drawImage(mir, 0, 0, W, H); x.globalAlpha = 1; }
          box(x, 0, 0, PX, H); x.translate(0, gy); x.scale(1, e0); x.translate(0, -gy); fade(x, old && last.back, view, g, W, H); x.restore(); x.fillStyle = o.line; x.fillRect(0, gy, W, 1); const gx = small || !isDay ? -1e3 : grip(); const risen = raise(gx); for (const z of seat) { const { a, l, w } = z, high = risen && dates.includes(z), Y = high ? skyward : ay; if ((!high && held(z, gx)) || off(l + w / 2, Y, w / 2 + 24)) continue; hush(x, o.ring, l, Y, w, q.dark ? .6 : .38); text(x, a[0], a[1], high ? Y : a[2], deep(x, q, o, a[3]), a[4], a[5], a[6]); x.globalAlpha = 1; }
          if (mid) { x.fillStyle = ramp(x, [0, top, 0, gy], [0, o.ink + '00'], [1, o.ink + '66']); x.fillRect(mid - .5, top, 1, room); x.fillStyle = o.sub; x.fillRect(mid - .5, gy, 1, 30); }
          for (const { t, text: tx, left: X, right: R } of ticks) if (t) { const y = gy - t * k, g = t === topTick ? hill24 : 0; if (q.dark) hush(x, o.face, X, y - 6, R - X, .46, 18); if (g) { x.fillStyle = o.sub; x.globalAlpha = .6; x.beginPath(); x.moveTo(X, y - 5); x.bezierCurveTo(X + 7, y - 5, X + 5, y - 17, X + 9, y - 17); x.bezierCurveTo(X + 13, y - 17, X + 12, y - 5, X + 19, y - 5); x.fill(); x.globalAlpha = 1; } text(x, tx, X + g, y - 6, deep(x, q, o, o.sub)); x.globalAlpha = 1; }
          if (v.typical && (small || usual)) { const y = gy - v.typical * k; x.strokeStyle = o.usual; x.lineWidth = 2; x.setLineDash([2, 5]); x.beginPath(); x.moveTo(x0, y); x.lineTo(x1, y); x.stroke(); x.setLineDash([]); if (usual) { const { left: X, right: R } = usual; pill(x, o.lift, X, y - 11, R - X, 22, 6); text(x, usual.text, (X + R) / 2, y + 4.5, o.ink, 12, 600, 'center'); } }
          if (pk && !(one && isDay)) for (const c of cols) if (isDay ? c.id === pk.id : c.id !== pk.id) { if (isDay) { box(x, c.cx - sw / 2, 0, sw, gy); x.drawImage(view, 0, 0, W, H); x.drawImage(view, 0, 0, W, H); x.restore(); } else { const h = tall(c, e1); x.globalAlpha = .62; x.fillStyle = o.ring; x.fillRect(c.x, gy - h, bw, h); x.globalAlpha = 1; /* 고른 대화가 그날 쓴 만큼만 아래에서부터 본래 빛 */ const mh = one && c.h && (c.r[whose(pk)] || 0) * k * h / c.h; if (mh) { box(x, c.x, gy - mh, bw, mh); x.drawImage(view, 0, 0, W, H); x.restore(); } } }
          if (P) { x.fillStyle = ramp(x, [0, top, 0, gy], [0, o['brand-mark'] + '00'], [.4, o['brand-mark']]); x.fillRect(PX - .75, top, 1.5, room + 8); }
          for (const s of pile) {
            const [sy, m] = set ? set.get(s) || [] : [0, 1]; if (!m) continue;
            const e = ease(clamp(pr * 1.8 - s.c.i / 24 * .8)); if (!e) continue; const [X, Y, D0, al] = spot(s, P ? 1e15 : now); if (off(X, Y, D0 * .8 + 8)) continue; const D = D0 * m, y = set ? sy : Y - (1 - e) * 110, dim = pk && (one ? whose(pk) !== s.id : s.c.id !== pk.id) ? .4 : 1, lit = s.lit && !P ? 1 - (now - s.lit) / 1200 : 0, d = (c, z, a) => { if (a > 0) { x.globalAlpha = min(1, a) * e * al * dim; x.drawImage(c, X - z / 2, y - z / 2, z, z); } };
            if (s.m && !big && (!P || s.m.at <= P)) { x.globalAlpha = e; const g = max(s.r * 2, small ? 20 : 58); x.fillStyle = ramp(x, [s.x, y, s.r * .6, s.x, y, g], [0, o.call + 'a0'], [1, o.call + '00']); x.fillRect(s.x - g, y - g, g * 2, g * 2); }
            d(s.made && P && part(s.c.at, P) < 1 ? face(s, floor(s.made * part(s.c.at, P) + 1e-9))[1] : s.pic, D * 1.5, 1); /* 방금 쓴 대화의 돌은 켜졌다가 가라앉는다 */ if (lit > 0) { x.globalCompositeOperation = 'lighter'; d(s.img, D, lit * .32); x.globalCompositeOperation = 'source-over'; } if (s.gems && s.wink && !P && now - s.wink < 1200) { x.globalCompositeOperation = 'lighter'; d(s.gems, D, sin(clamp((now - s.wink) / 1200) * 3.1416) * .9); x.globalCompositeOperation = 'source-over'; } if (s.fog && (!P || s.fog.k.from <= P)) d(s.film, D, level(s.fog, now) ** .65); if (s.run && !P) d(s.ring, s.z * D / s.D, now > 1e14 ? 1 : .34);
          }
          for (const q of spots) if (!P || q.list[0].at <= P) { const u = q.new && !P ? clamp((now - t) / 1200) : 1, put = (a) => { x.globalAlpha = a * e0 * (pk ? .5 : 1); x.drawImage(q.img, q.x - q.z / 2, gy + 3 - q.z * .72, q.z, q.z); }; put(min(1, u * 3)); if (u < 1) { x.globalCompositeOperation = 'lighter'; put(sin(u * 3.1416) * .8); x.globalCompositeOperation = 'source-over'; } x.globalAlpha = 1; }
          box(x, 0, 0, PX, H); for (const f of fog.values()) if (!P || f.k.from <= P) { x.globalAlpha = level(f, now) * .45 * e0; x.drawImage(haze, f.x - f.w / 2, gy - room * .2, f.w, room * .3); } x.restore();
          const f = this.afloat(now, pr); if (f) { const [X, Y, h0] = track(f.u, f.e), h = h0 * HALO; x.globalAlpha = f.dim * min(1, f.e * 4); x.drawImage(f.u.halo, X - h, Y - h, h * 2, h * 2); for (const d of f.u.dots) { x.globalAlpha = clamp(f.e * 2.4 - 1 - d.t * .4) * f.dim * (1 - d.t * .35); x.drawImage(d.img, d.x - d.D / 2, d.y - d.D / 2, d.D, d.D); } x.globalAlpha = 1; }
          if (pr < 1) return; /* 돌에 붙는 표와 이름에서 내린 선은 돌이 거의 선 뒤에 나타난다 */ const near = pass ? clamp((now - C.t0) / C.ms * 3 - 2) : 1; if (!pass) for (const s of stones) if (((s.m && !big) || s.stuck) && (!P || (((!big && s.m) || s.stuck).at <= P && grown(s, P)))) badge(x, o, s.m && !big ? 'waiting' : 'stuck', ...corner(s), small ? .6 : .85);
          if (tag && !P) { const { nm, pc, w1, w, X, Y } = tag; const { s, e, u } = tag; const ln = e ? [X - e * w / 2, Y, s.x + e * (s.r * sqrt(1 - u * u) - 6), Y] : [s.x, Y + 12, s.x, s.y - s.r + 6]; for (const [c, t, rr] of [[o.lift, 4, 4.5], [o.ink, 1.5, 3]]) { if (!near) break; x.globalAlpha = near; x.strokeStyle = x.fillStyle = c; x.lineWidth = t; x.beginPath(); x.moveTo(ln[0], ln[1]); x.lineTo(ln[2], ln[3]); x.stroke(); x.beginPath(); x.arc(ln[2], ln[3], rr, 0, 7); x.fill(); } x.globalAlpha = 1; pill(x, o.lift, X - w / 2, Y - 12, w, 24, 7); text(x, nm, X - w / 2 + 8, Y + 4.5, o.ink, 13, 650); text(x, pc, X - w / 2 + 16 + w1, Y + 4.5, o.sub, 13, 650); }
        },
        handle: () => (small || !isDay ? null : { x: grip(), y: ay - 4 }), timeAt: (a) => clamp(end - (24 - (a - x0) / sw) * HOUR, end - 24 * HOUR, v.now),
        hit(a, y) {
          const bud = (s, a, y, P) => { const n = floor(s.made * part(s.c.at, P) + 1e-9); if (!n) return; const [k, g] = budAt(ids.indexOf(s.id), hash(s.key)), r = s.r * grown(s, P), Y = P ? settle(P).get(s)[0] : s.y; return hypot(a - s.x - cos(g) * r * (k + .2), y - Y - sin(g) * r * (k + .2)) < max(7, r * .42) ? { made: n } : undefined; };
          const P = past(), seenAt = (s) => grown(s, P); if (big && (!P || big.s.m.at <= P) && hypot(a - big.x, y - big.y) < big.r + 6) return { kind: 'mark', id: big.s.id + 'waiting', name: names[big.s.id], value: big.s.m.text, x: big.x, y: big.y - big.r };
          for (const s of stones) { const z = [!big && s.m, s.stuck].find((m) => m && (!P || (m.at <= P && seenAt(s)))), [X, Y] = corner(s); if (z && (hypot(a - X, y - Y) < 14 || (z === s.m && hypot(a - s.x, y - s.y) < s.r + 3))) return { kind: 'mark', id: s.id + z.kind, name: names[s.id], value: z.text, x: X, y: Y - 12 }; const d = hypot(a - s.x, y - s.y), g = s.run && !P && d > s.r * .7 && d < s.r + 3 && !bud(s, a, y, P) && marks.find((m) => m.kind === 'running' && m.talkId === s.id); if (g) return { kind: 'mark', id: s.id + g.kind, name: names[s.id], value: g.text, x: s.x, y: s.y - s.r }; } // 도는 돌은 빛나는 테두리가 도는 일, 안쪽은 쓴 양이다
          const wet = spots.find((q) => (!P || q.list[0].at <= P) && abs(q.x - a) < q.s * .6 && y > gy - q.s && y < gy + 8); if (wet) { const list = wet.list.filter((z) => !P || z.at <= P); return { kind: 'clear', id: list[0].id, name: list[0].name, list, at: list[0].at, value: '', x: wet.x, y: gy - wet.s }; }
          const s = pile.find((s) => seenAt(s) && hypot(a - s.x, y - (P ? settle(P).get(s)[0] : s.y)) < max(6, s.r * seenAt(s) + 1)); if (s) return { kind: 'talk', id: s.id, name: names[s.id], value: round(fresh(s) * part(s.c.at, P)), at: s.c.at, ...bud(s, a, y, P), ...(s.c.r.done && { done: floor((s.c.r.done[s.id] || 0) * part(s.c.at, P) + 1e-9) }), x: s.x, y: s.y - s.r };
          if (P && a > when(P)) return null; const c = cols.find((c) => abs(c.cx - a) <= sw / 2); if (!c || !c.all || y > gy + 34 || y < gy - (isDay ? hill(a) + 6 : room + 20)) { const f = y < gy && y > top && [...fog.values()].find((f) => (!P || f.k.from <= P) && abs(f.x - a) < f.w / 2); return f ? { kind: 'sky', id: f.k.from, name: f.k.text, x: a, y } : null; } return { kind: !isDay ? 'day' : y < gy ? 'rest' : 'hour', id: c.id, name: isDay ? at(c) : md(c.at), value: isDay ? round(c.all * part(c.at, P)) : c.all, ...(!isDay && q.pick?.kind === 'talk' && { mine: c.r[q.pick.id] || 0 }), x: c.cx, y: gy - c.h };
        }
      };
    });
    /* 눈에 보이는 것만: 양은 가장 큰 것의 1.5%, 시각은 10분을 한 칸으로 */
    const gist = (v) => { const step = v.scale.max * .015; return JSON.stringify([v.view, v.talks, round(Math.log(v.scale.max) * 66), v.typical, floor((v.now || 0) / 6e5), v.hours?.map((h) => Object.entries(h).map(([k, n]) => (k === 'hour_ts' || typeof n !== 'number' ? n : round(n / step)))), v.days, v.marks?.map((m) => [m.kind, m.talkId || m.id, m.kind !== 'running' && m.text]), v.live?.map((a) => a.talkId), v.sky?.map((k) => [k.from, k.level, k.kind, k.text, floor(k.to / 6e5)]), v.low && round(v.low * 20), v.season]); };
    /* 기간이나 프로젝트를 바꿨나. 새 기록은 마지막 날이나 요즘 두 시간만 바꾸므로, 지난 자리가 달라졌으면 사람이 바꾼 것이다 */
    const sums = (q) => new Map(q.view === 'day' ? q.hours.map((h) => [h.hour_ts, sum(q.talks.map((t) => h[t.id] || 0)) + (h.rest || 0)]) : q.days.map((d) => [d.day_start, d.weight]));
    const turned = (n) => { if (!was) return false; if (n.view !== v.view) return true; const D = n.view === 'day' ? abs(floor(n.now / HOUR) - floor(v.now / HOUR)) : 0; if (D) return D >= 24; const old = sums(v), now = [...sums(n)]; if (n.view !== 'day' && (now.length !== old.size || now[0]?.[0] !== [...old.keys()][0])) return true; return now.some(([t, used]) => t < (n.view === 'day' ? n.now - 2 * HOUR : now.at(-1)[0]) && abs(used - (old.get(t) || 0)) * was.k > 3); };
    /* 지금 보이는 윤곽을 적어 둔다. 바로 뒤에 서는 그림이 이것에서 이어진다 */
    const hold = () => { const up = m.risen(), { line, slot } = m.now().seenLine(performance.now()), low = (ys) => (up < 1 ? ys.map((y) => y * up) : ys); carry = { line: low(line), slot: low(slot), ms: (parseFloat(getComputedStyle(el).getPropertyValue('--move')) || .32) * 1000 }; };
    let whole = v.until ? null : v; if (!whole) v = { ...v, cut: 1 };
    const { update, ...rest } = out(m, (n) => { if (!n.until) return (v = whole = n); return (v = whole && whole.view === n.view ? { ...whole, until: n.until } : { ...n, cut: 1 }); }, gist); return { ...rest, update(n) { if (n.until || v.until || m.still()) carry = null; else if (m.now() && turned(n)) hold(); update(n); if (carry && !carry.on) carry = null; }, handle: () => m.now()?.handle(), timeAt: (x) => m.now()?.timeAt(x) };
  }

  /* ── talk ── 왼쪽은 그 대화의 돌(가운데가 처음, 결의 두께가 쓴 양), 오른쪽은 돌을 켠 단면: 차례마다 기둥 하나, 뒤의 물이 찬 정도 */
  function talk(el, values, opts) {
    let v = values; const m = mount(el, opts, (q, o) => {
      const W = q.width, H = q.height, C = v.cells, n = C.length, sd = hash(v.id || C[0]?.at), low = H < 190, ticks = low ? v.scale.ticks.slice(-1) : v.scale.ticks, D = min(H * .98, W * .36), broad = W > 560, cx = D / 2, cy = H / 2, x0 = broad ? D + 34 : 12, T = q.text || {}, full = C.some((c) => c.peak / c.window_max > .2), lastFull = C.findLast((c) => c.peak != null), brim = T.full || '컨텍스트 한도', x1 = W - (full && !low ? 22 + max(28, wide(brim, 12, 600), T.of ? wide(T.of, 12, 600) : 0) : 12), gy = H - (low ? 22 : 30), top = low ? 10 : 26, crest = full ? top + H * .15 : top /* 사용량과 컨텍스트는 자가 다르다. 가장 큰 막대도 한도의 줄에 닿지 않는다 */, stuck = (v.marks || []).some((a) => a.kind === 'stuck');
      const bands = C.flatMap((c, i) => { const h = hourOf(c.at), lab = o.sky(h), R = rnd(sd + i), kinds = n > 8 ? [did(c)] : ['talk', ...Object.entries(c.tools || {}).filter(([, k]) => k).flatMap(([k, z]) => Array(min(3, z)).fill(MAIN[k] || 'talk')), 'talk']; return kinds.map((kind, j) => ({ v: c.weight / kinds.length, i, kind, edge: j ? .12 : n > 24 ? .5 : 1, lab: [clamp(lab[0] + (R() - .5) * .16 + (kind === 'talk' ? .06 : kind === 'edit' ? -.05 : 0), .2, .95), lab[1] * 1.1, lab[2] * 1.1] })); });
      const g = grain(bands), at = C.map((_, i) => { const s = g.seg.filter((a) => a.t.i === i); return [s[0].a, s.at(-1).b]; }); let img, mapped;
      const draw = () => { const p = q.pick, i = p && p.kind === 'turn' ? C.findIndex((c, j) => (c.turnId ?? j) === p.id) : -1; img = pebble(g, sd, D, { core: n > 400 ? .5 : n > 24 ? .8 : 1.5, crack: stuck ? 1 : 0, hover: at[i] && [at[i][0], max(at[i][1], at[i][0] + .006)] }); };
      if (broad) draw();
      const ring = (X, Y) => { if (!U || !broad) return null; if (!mapped) { const M = 220, a = new Uint8Array(M * M * 4); paint(g, sd, M, M, { mode: 1 }); gl.readPixels(0, 0, M, M, gl.RGBA, gl.UNSIGNED_BYTE, a); mapped = (u, w) => { const z = (floor((1 - w) * M) * M + floor(u * M)) * 4; return a[z + 3] ? (a[z] * 256 + a[z + 1]) / 65535 : null; }; } const u = X / D, w = (Y - cy + D / 2) / D; if (u < 0 || u >= 1 || w <= 0 || w >= 1) return null; const t = mapped(u, w); return t == null ? null : g.seg.find((s) => t >= s.a && t < s.b)?.t.i ?? n - 1; };
      const gaps = C.filter((c) => c.rest_before_min).length, gap = 9, sw = (x1 - x0 - gaps * gap) / n, bw = max(1.5, min(44, sw * (sw > 8 ? .78 : .82))); let X = x0; const B = C.map((c, i) => { if (c.rest_before_min) X += gap; const b = { c, i, x: X + (sw - bw) / 2, l: X, h: max(2, (gy - crest) * c.weight / v.scale.max) }; X += sw; return b; });
      const [back, k] = sheet(W, H), wy = (c) => gy - (gy - top) * c.peak / c.window_max, base = H - (low ? 6 : 10), first = v.tint && v.id ? (low ? 20 : 28) : 0, up = (t) => gy - (gy - crest) * t / v.scale.max, topTick = max(...ticks), num = v.scale.format || fmt;
      /* 글의 자리: 0 지금, 1 처음, 2~ 눈금, 그 뒤에 컨텍스트의 둘. 눈금의 글은 막대를 피해 오른쪽 빈자리부터 선다 */
      const says = [{ rank: 1, text: v.ended ? T.last || '마지막' : T.now || '지금', size: 12, weight: 750, spots: [{ x: x1, y: base - 4, align: 'right' }] }, { rank: 5, text: T.first || '처음', size: 12, weight: 600, spots: [{ x: x0 + (first && first + 3), y: base - 4, align: 'left' }] },
        ...ticks.map((t) => ({ rank: t === topTick ? 2 : 6, text: t === topTick && v.scale.word ? [`${v.scale.word} ${num(t)}`, num(t)] : num(t), size: 12, weight: 600, pad: { x: 6, y: 2.3 }, spots: [-10.5, 10.5].flatMap((d) => Array.from({ length: max(1, floor((x1 - x0) / 12)) }, (_, i) => ({ x: x1 + 6 - i * 12, y: up(t) + d, align: 'right' }))) })),
        ...(full && !low ? [{ rank: 1, text: round(lastFull.peak / lastFull.window_max * 100) + '%', size: 13, weight: 700, spots: [{ x: x1 + 10, y: max(top + 21, wy(lastFull) + 4.5) - 4.5, align: 'left' }] }, ...(T.of ? [{ rank: 1, text: T.of, size: 12, weight: 600, spots: [19, -19].map((d) => ({ x: x1 + 10, y: max(top + 21, wy(lastFull) + 4.5) - 4.5 + d, align: 'left' })) }] : []), { rank: 3, text: brim, size: 12, weight: 600, spots: [{ x: x1 + 10, y: top, align: 'left' }] }] : [])];
      const seats = q.seat({ left: broad ? D : 0, top: -4, right: W, bottom: H + 4 }, [...(full ? [{ left: x0, right: x1, top, bottom: top + 1 }] : []), ...B.map((b) => ({ left: b.x, right: b.x + bw, top: gy - b.h, bottom: gy })), ...B.filter((b) => b.c.failed).map((b) => blot(b.x + bw / 2, gy - b.h - 9, 4))], says, wide), rows = ticks.flatMap((t, i) => (seats[i + 2] ? [{ t, z: seats[i + 2] }] : [])), brimmed = low || seats.at(-1);
      if (full) { k.fillStyle = o.water; k.globalAlpha = .3; k.beginPath(); k.moveTo(B[0].l, gy); for (const b of B) { k.lineTo(b.l, wy(b.c)); k.lineTo(b.l + sw, wy(b.c)); } k.lineTo(B.at(-1).l + sw, gy); k.fill(); k.globalAlpha = .95; k.strokeStyle = o.water; k.lineWidth = 2; k.beginPath(); B.forEach((b, i) => { k[i ? 'lineTo' : 'moveTo'](b.l, wy(b.c)); k.lineTo(b.l + sw, wy(b.c)); }); k.stroke(); k.globalAlpha = 1; k.fillStyle = o.line; if (brimmed) k.fillRect(x0, top, x1 - x0, 1); if (!low) { const y = wy(lastFull); if (brimmed) text(k, brim, x1 + 10, top + 4, o.sub); k.fillStyle = o.water; k.fillRect(x1, y - 1, 6, 2); text(k, round(lastFull.peak / lastFull.window_max * 100) + '%', x1 + 10, max(top + 21, y + 4.5), o.ink, 13, 700); const of = T.of && seats.at(-2); if (of) text(k, of.text, of.left, (of.top + of.bottom) / 2 + 4, o.sub); } for (const b of B) if (b.c.compacted) { k.strokeStyle = o.ink; k.lineWidth = 2; k.beginPath(); k.moveTo(b.l, top + 1); k.lineTo(b.l, gy); k.globalAlpha = .55; k.stroke(); k.globalAlpha = 1; } }
      for (const { t } of rows) { k.fillStyle = o.line; k.fillRect(x0, up(t), x1 - x0, 1); }
      const [pil, p] = sheet(W, H); for (const b of B) { p.globalAlpha = q.lit && !q.lit.includes(b.c.turnId ?? b.i) ? .09 : 1; pill(p, css(o.sky(hourOf(b.c.at))), b.x, gy - b.h, bw, b.h, min(bw * .24, b.h / 2, 8)); } p.globalAlpha = 1; veil(pil, W, H, sd, .85); if (q.lit) { p.fillStyle = o['brand-mark']; for (const b of B) if (q.lit.includes(b.c.turnId ?? b.i)) { p.beginPath(); p.roundRect(b.x, gy - b.h - 6, bw, 3, 1.5); p.fill(); } } /* 도구로 거른 요청은 위에 한 획 */
      for (const { z } of rows) { p.fillStyle = o.face; p.globalAlpha = .86; p.beginPath(); p.roundRect(z.left, z.top, z.right - z.left, z.bottom - z.top, 6); p.fill(); p.globalAlpha = 1; text(p, z.text, z.right - 6, (z.top + z.bottom) / 2 + 4.5, o.sub, 12, 600, 'right'); }
      p.fillStyle = o.line; p.fillRect(x0, gy, x1 - x0, 1); if (first) p.drawImage(own(v.id, tint(o[v.tint]), first, v.tint[1] - 1), x0 - 2, gy + (H - gy - first) / 2 + 1, first, first); if (seats[1]) text(p, seats[1].text, seats[1].left, base, o.sub); text(p, seats[0].text, x1, base, o.ink, 12, 750, 'right'); for (const b of B) if (b.c.rest_before_min) { p.strokeStyle = o.sub; p.lineWidth = 1.5; p.beginPath(); p.moveTo(b.l - 6, gy + 5); p.lineTo(b.l - 3, gy - 4); p.stroke(); }
      for (const b of B) if (b.c.failed) sign(p, 'stuck', b.x + bw / 2, gy - b.h - 9, o.call, .62);
      const one = (b) => ({ kind: 'turn', id: b.c.turnId ?? b.i, name: `${b.i + 1}번째 ${n > 100 ? '묶음' : '요청'}`, value: b.c.weight, x: b.x + bw / 2, y: gy - b.h });
      return { pick: () => broad && draw(), frame(x, pr) { const e = ease(pr), pk = q.pick; x.globalAlpha = e; x.drawImage(back, 0, 0, W, H); x.globalAlpha = 1; box(x, 0, H - H * e, W, H); x.drawImage(pil, 0, 0, W, H); x.restore(); const b = pk && B.find((b) => (b.c.turnId ?? b.i) === pk.id); if (b) { x.strokeStyle = o.ink; x.lineWidth = 2; x.beginPath(); x.roundRect(b.x - 3, gy - b.h - 3, bw + 6, b.h + 3, 5); x.stroke(); } if (broad) { const s = D * (.9 + .1 * e); x.save(); x.globalAlpha = e; x.shadowColor = o.cast; x.shadowBlur = D * .07 * DPR(); x.shadowOffsetY = D * .03 * DPR(); x.drawImage(img, cx - s / 2, cy - s / 2, s, s); x.restore(); } }, hit(a, y) { const r = a < D && ring(a, y); if (r != null && r !== false) return { ...one(B[r]), x: a, y: y - 4 }; const b = B.find((b) => a >= b.l && a < b.l + sw); return b ? one(b) : null; } };
    });
    return out(m, (n) => (v = n));
  }

  /* ── talkMini ── 색이 시각, 크기가 쓴 양, 무늬가 한 일 */
  function talkMini(el, values, opts) {
    let v = values; const m = mount(el, { ...opts, motion: false }, (q, o) => { const S = min(q.width, q.height), D = S * (.52 + .48 * sqrt(clamp(v.size))), l = v.tint ? tint(o[v.tint]) : o.far(v.hour), sd = hash(v.id), R = rnd(sd), kind = { edit: 'edit', read: 'read', run: 'run' }[v.did] || 'talk', B = (w, dl, kd, edge, s = 1.15) => ({ v: w, kind: kd, edge, lab: [clamp(l[0] + dl, .22, .93), l[1] * s, l[2] * s] }), list = [B(.7 + R() * .8, .12, 'talk', 0, .8), B(.5 + R() * .5, -.1, 'talk', .5), B(1.5 + R() * .5, kind === 'edit' ? -.18 : kind === 'talk' ? .05 : 0, kind, .9, kind === 'edit' ? 1.5 : 1.1), B(.5 + R() * .4, .06, 'talk', .9), B(.35, -.1, 'talk', .3)], img = pebble(grain(list), sd, D, { core: 1, dot: 6 }); return { frame(x) { x.drawImage(img, round((q.width - D) / 2), round((q.height - D) / 2), round(D), round(D)); }, hit: () => ({ kind: 'talk', id: v.id, name: v.name, value: v.weight, x: q.width / 2, y: 0 }) }; });
    return out(m, (n) => (v = n));
  }

  /* ── path ── 켠 돌 한 줄에 결이 흐른다. 막힘은 돌을 가른 금, 또 한 말은 결에 박힌 눈, 문은 금을 메운 이음매, 트인 날은 공작석, 안 지난 날은 아직 파기만 한 홈 */
  function path(el, row, opts) {
    let v = row; const m = mount(el, opts, (q, o) => {
      const W = q.width, H = q.height, N = 30 + (v.ahead || 0), cw = W / N, X = (i) => i * cw, mid = H / 2, sh = min(30, H * .62), y0 = mid - sh / 2, sd = hash(v.id), T = X(30), D = v.door, [pic, x] = sheet(W, H), said = v.kind === 'said', top = v.top || 1;
      const wave = (Z) => mid + sin(Z / 46 + sd % 7) * 2.2, line = (g, a, b) => { g.beginPath(); for (let Z = a; Z < b; Z += 3) g.lineTo(Z, wave(Z)); g.lineTo(b, wave(b)); };
      const crack = (i, hh) => { const R = rnd(sd + i * 13), n = max(2, round(hh / 9)), Z = X(i) + cw / 2, amp = min(4.5, cw * .34), lean = (R() - .5) * amp * 1.4; return Array.from({ length: n + 1 }, (_, j) => [Z + lean * (j / n - .5) * 2 + (j && j < n ? (R() - .5) * amp * 2 : 0), mid - hh / 2 + hh * (j + (j && j < n ? (R() - .5) * .5 : 0)) / n]); }, seam = () => { const h = H - 5, Z = X(D), p = []; for (let j = 0; j <= 12; j++) p.push([Z + sin(j / 12 * 6.28 + sd % 3) * 1.8, mid - h / 2 + h * j / 12]); return p; }, trace = (g, p) => { g.beginPath(); p.forEach(([a, b]) => g.lineTo(a, b)); };
      const slab = (a, b, lab, seed) => { const [c, g] = sheet(W, H); g.fillStyle = css(lab); g.fillRect(a, y0, b - a, sh); if (ready()) { const k = DPR(), tx = grain([0, 1, 2, 3, 4].flatMap((z) => tone(lab, seed + z, 1, .5))), e = 24; blit(g, paint(tx, seed, (b - a + e * 2) * k, (sh + 20) * k, { mode: 3, wav: .55 }), a - e, y0 - 10, b - a + e * 2, sh + 20); } return c; };
      x.save(); const from = max(0, v.hits.findIndex((n) => n != null)); if (from) { x.strokeStyle = o.line; x.lineWidth = 1.5; x.setLineDash([2, 6]); line(x, 0, X(from) - 4); x.stroke(); x.setLineDash([]); } x.beginPath(); x.roundRect(X(from), y0, T - X(from), sh, 8); x.clip(); x.drawImage(slab(0, T, toLab(o['weave-1']), sd), 0, 0, W, H);
      /* 문 뒤의 안 나온 날: 돌의 그 자리가 공작석이 된다 */
      const open = []; if (D != null) for (let i = D; i < 30; i++) if (v.hits[i] === 0) { const z = open.at(-1); if (z && z[1] === i) z[1]++; else open.push([i, i + 1]); }
      if (open.length) { const g = slab(X(D), T, toLab(o['brand-mark']), sd + 9); for (const [a, b] of open) { box(x, X(a), y0, (b - a) * cw, sh); x.globalAlpha = .62; x.drawImage(g, 0, 0, W, H); x.restore(); } }
      x.lineCap = 'butt'; x.lineWidth = 3; x.strokeStyle = o['weave-3']; line(x, 0, D != null ? X(D) : T); x.stroke(); for (const [a, b] of open) { x.strokeStyle = o.brand; x.lineWidth = 6; line(x, X(a), X(b)); x.stroke(); x.strokeStyle = o.seam; x.lineWidth = 1.5; x.stroke(); }
      x.restore();
      /* 아직 안 지난 날 */
      if (D != null && v.goal > 30) { const b = X(v.goal) - 7; x.strokeStyle = o['brand-mark']; x.lineWidth = 1.5; x.beginPath(); x.moveTo(T + 3, mid - 5); x.lineTo(b, mid - 5); x.moveTo(T + 3, mid + 5); x.lineTo(b, mid + 5); x.stroke(); x.lineWidth = 2; x.beginPath(); x.arc(X(v.goal), mid, 7, 0, 7); x.stroke(); }
      v.hits.forEach((n, i) => {
        if (!n) return; const Z = X(i) + cw / 2, f = n / top;
        if (said) { const R = min(sh * .47, 6 + 8 * sqrt(f)), Y = wave(Z); [[R, o['weave-3']], [R - 2.5, o.face], [R - 4.5, o['weave-3']], [R - 7, o.face], [R - 9, o['weave-3']]].forEach(([a, c]) => { if (a < 1) return; x.fillStyle = c; x.beginPath(); x.ellipse(Z, Y, a * 1.12, a, 0, 0, 7); x.fill(); }); return; }
        x.lineJoin = 'miter'; x.save(); x.globalCompositeOperation = 'destination-out'; x.lineWidth = min(8, cw * .58); trace(x, crack(i, max(sh + 6, min(H - 4, 12 + (H - 14) * f)))); x.stroke(); x.restore(); const hh = 12 + (H - 14) * f; x.strokeStyle = o.call; x.lineCap = 'butt'; x.lineWidth = 2.5 + 1.5 * f; trace(x, crack(i, min(H - 4, hh))); x.stroke();
      });
      if (D != null) { const p = seam(); x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = o.face; x.lineWidth = 10; trace(x, p); x.stroke(); x.strokeStyle = o.ink; x.lineWidth = 5; x.stroke(); }
      if (v.stopped) { const Z = X(min(v.goal, 29)) + cw / 2; x.fillStyle = o.face; x.beginPath(); x.arc(Z, mid, 11, 0, 7); x.fill(); x.fillStyle = o.brand; x.beginPath(); x.arc(Z, mid, 8, 0, 7); x.fill(); }
      return { frame(g, pr) { const e = ease(pr); box(g, 0, 0, W * e, H); g.drawImage(pic, 0, 0, W, H); g.restore(); const p = q.pick; if (p && p.kind === 'day') { g.strokeStyle = o.ink; g.lineWidth = 2; g.beginPath(); g.roundRect(X(p.id) + 1, 1, cw - 2, H - 2, 5); g.stroke(); } }, hit(a) { const i = floor(a / cw); return i < 0 || i >= N || (i > 29 && (D == null || i > v.goal)) ? null : { kind: 'day', id: i, value: v.hits[i] ?? (i < 30 ? null : 0), x: X(i) + cw / 2, y: y0 }; } };
    });
    return out(m, (n) => (v = n));
  }
  boot(); (window.SpyTheme ??= {}).stone = { label: '돌', day, talk, talkMini, path };
})();
