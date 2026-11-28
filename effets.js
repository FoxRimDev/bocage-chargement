/* Effets de l'écran de chargement BOCAGE
   - RELIEF : le rendu Blender est déformé en WebGL avec sa carte de profondeur (profondeur.jpg, calculée par lancer
     de rayons depuis la même caméra) : la caméra « glisse » lentement, les objets proches bougent plus que le fond.
     Le plan net (la carte) reste fixe, donc le tracé au crayon reste dessus.
   - FLAMME : la lumière de la lampe-tempête respire (bruit irrégulier, pas une boucle), surtout autour d'elle.
   - POUSSIÈRE : grains qui flottent dans le halo de la lampe ; à chaque impact il en tombe du plafond.
   - ARTILLERIE : vrais enregistrements CC0 filtrés « entendus depuis une cave » (sons/), joués rarement ; chaque coup
     (repères dans sons/impacts.js) fait vaciller la flamme, tomber de la poussière et trembler très légèrement l'image.
   Sans WebGL (vieux navigateur) : image fixe + vacillement CSS, la poussière et le son restent. */
(function () {
  const LAMPE = window.LAMPE || [406, 216];        // flamme, repère 1280 x 720
  const FOCUS = 0.60;                               // disparité du plan net (centre de la carte)
  const scene = document.getElementById('scene');
  const img = document.getElementById('fond');
  const trace = document.getElementById('trace');

  // ------------------------------------------------------------------ état partagé
  const E = { flamme: 1, choc: 0, secX: 0, secY: 0, t0: performance.now() };
  // bruit lisse 1D (somme de sinus incommensurables + petit aléa) : la flamme ne se répète jamais
  let alea = 0, aleaCible = 0;
  function bruitFlamme(t) {
    if (Math.random() < 0.06) aleaCible = (Math.random() - 0.5) * 0.5;
    alea += (aleaCible - alea) * 0.12;
    return 0.5 + 0.22 * Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1.3) + 0.12 * Math.sin(t * 17.1 + 0.7) + alea * 0.6;
  }

  // ------------------------------------------------------------------ repère image (cover 1280x720) -> écran
  function repere() {
    const W = scene.clientWidth, H = scene.clientHeight, s = Math.max(W / 1280, H / 720);
    return { W, H, s, ox: (W - 1280 * s) / 2, oy: (H - 720 * s) / 2 };
  }

  // ------------------------------------------------------------------ RELIEF (WebGL)
  const gl_c = document.createElement('canvas');
  gl_c.id = 'relief';
  gl_c.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;display:block';
  let gl = null;
  if (!new URLSearchParams(location.search).get('plat')) try { gl = gl_c.getContext('webgl', { antialias: false, alpha: false }) || gl_c.getContext('experimental-webgl'); } catch (e) { gl = null; }
  let prog = null, uni = {};
  const etat = s => document.documentElement.setAttribute('data-relief', s);   // diagnostic (visible dans le DOM)
  etat(gl ? 'contexte' : 'pas-de-webgl');
  if (gl) {
    const vs = 'attribute vec2 p; varying vec2 v; void main(){ v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
    const fs = [
      'precision mediump float;',
      'varying vec2 v;',
      'uniform sampler2D img, prof;',
      'uniform vec2 ech, dec;',          // cover : uv image = v * ech + dec
      'uniform vec2 cam;',               // déplacement de la caméra (uv)
      'uniform vec2 sec;',               // secousse (uv)
      'uniform vec2 lampe;',             // flamme (uv image, origine en haut)
      'uniform float flamme, choc, focus, rapport;',
      'void main(){',
      '  vec2 uv = vec2(v.x, 1.0 - v.y) * ech + dec;',
      // parallaxe : quelques itérations pour trouver le bon texel (occlusion approchée)
      '  vec2 o = uv;',
      '  for (int i = 0; i < 4; i++) { float d = texture2D(prof, o).r; o = uv - cam * (d - focus); }',
      '  o += sec;',
      '  vec3 c = texture2D(img, o).rgb;',
      // lumière de la flamme : tout ce que la lampe éclaire suit son intensité, et plus fort près d'elle
      '  vec2 dl = (uv - lampe) * vec2(rapport, 1.0);',
      '  float pres = exp(-dot(dl, dl) * 9.0);',
      '  float halo = exp(-dot(dl, dl) * 60.0);',
      '  float f = flamme;',
      '  c *= mix(1.0, 0.86 + 0.20 * f, 0.55 + 0.45 * pres);',
      '  c += vec3(1.0, 0.55, 0.22) * halo * (0.05 + 0.07 * f);',
      '  c *= 1.0 - choc * 0.10;',
      '  gl_FragColor = vec4(c, 1.0);',
      '}'].join('\n');
    function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw gl.getShaderInfoLog(s); return s; }
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog); gl.useProgram(prog);
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const a = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      ['img', 'prof', 'ech', 'dec', 'cam', 'sec', 'lampe', 'flamme', 'choc', 'focus', 'rapport'].forEach(n => uni[n] = gl.getUniformLocation(prog, n));
    } catch (e) { gl = null; etat('shader: ' + e); }
  }
  let pretes = 0;
  function texture(unite, src, apres) {
    const t = gl.createTexture(), im = new Image();
    im.onload = () => {
      gl.activeTexture(gl.TEXTURE0 + unite); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      etat('texture ' + src); if (++pretes === 2) apres();
    };
    im.onerror = () => { gl = null; etat('erreur ' + src); };
    im.src = src;
  }
  if (gl) {
    const activer = () => {
      if (!gl) return;
      scene.insertBefore(gl_c, img); img.style.display = 'none';
      document.body.classList.add('relief'); etat('actif');
    };
    texture(0, 'fond.jpg', activer);
    texture(1, 'profondeur.jpg', activer);   // activer() n'est appelé qu'une fois, quand les DEUX sont chargées
  }
  if (!gl) document.body.classList.add('sansrelief');

  function dessinerRelief(t) {
    if (!gl || pretes < 2) return;
    const r = repere();
    const res = Math.min(1, 2560 / r.W);                      // pas besoin de plus que l'image source
    const cw = Math.round(r.W * res), ch = Math.round(r.H * res);
    if (gl_c.width !== cw || gl_c.height !== ch) { gl_c.width = cw; gl_c.height = ch; gl.viewport(0, 0, cw, ch); }
    // cover : partie visible de l'image (en uv)
    const ex = r.W / (1280 * r.s), ey = r.H / (720 * r.s);
    gl.uniform2f(uni.ech, ex, ey); gl.uniform2f(uni.dec, (1 - ex) / 2, (1 - ey) / 2);
    // caméra : lent mouvement de travelling (ellipse de ~45 s), amplitude faible : on le sent plus qu'on ne le voit
    const k = t / 1000;
    gl.uniform2f(uni.cam, 0.016 * Math.sin(k * 0.14) + 0.006 * Math.sin(k * 0.37), 0.009 * Math.cos(k * 0.11));
    gl.uniform2f(uni.sec, 0, 0);   // la secousse est faite en CSS sur tous les calques
    gl.uniform2f(uni.lampe, LAMPE[0] / 1280, LAMPE[1] / 720);
    gl.uniform1f(uni.flamme, E.flamme); gl.uniform1f(uni.choc, E.choc);
    gl.uniform1f(uni.focus, FOCUS); gl.uniform1f(uni.rapport, 16 / 9);
    gl.uniform1i(uni.img, 0); gl.uniform1i(uni.prof, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ------------------------------------------------------------------ POUSSIÈRE (canvas 2D)
  const pc = document.createElement('canvas');
  pc.id = 'poussiere';
  pc.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none';
  scene.appendChild(pc);
  const ctx = pc.getContext('2d');
  const grains = [];
  function grain(tombe) {
    // position en repère 1280x720 ; flottants : autour de la lampe ; tombants : depuis le haut, au-dessus de la table
    const flou = Math.random() < 0.18;                         // quelques grains hors du plan net (gros et flous)
    return tombe ? {
      x: LAMPE[0] + (Math.random() - 0.3) * 700, y: -20 - Math.random() * 200,
      vx: (Math.random() - 0.5) * 6, vy: 18 + Math.random() * 30, r: flou ? 1.6 + Math.random() * 2.2 : 0.35 + Math.random() * 0.7,
      flou, vie: 1, tombe: true, ph: Math.random() * 6.28
    } : {
      x: LAMPE[0] + (Math.random() - 0.5) * 420, y: LAMPE[1] + (Math.random() - 0.5) * 300,
      vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 2, r: flou ? 1.4 + Math.random() * 2 : 0.3 + Math.random() * 0.55,
      flou, vie: 1, tombe: false, ph: Math.random() * 6.28
    };
  }
  for (let i = 0; i < 70; i++) grains.push(grain(false));

  function dessinerPoussiere(dt) {
    const r = repere();
    if (pc.width !== r.W || pc.height !== r.H) { pc.width = r.W; pc.height = r.H; }
    ctx.clearRect(0, 0, r.W, r.H);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = grains.length - 1; i >= 0; i--) {
      const g = grains[i];
      g.ph += dt * 0.6;
      g.x += (g.vx + Math.sin(g.ph) * 2.2) * dt; g.y += (g.vy + Math.cos(g.ph * 0.7) * 1.5) * dt;
      if (g.tombe) { g.vy += 4 * dt; g.vx *= 0.995; if (g.y > 760) { grains.splice(i, 1); continue; } }
      else {
        // les grains flottants restent dans le halo (rappel doux vers la lampe)
        g.vx += (LAMPE[0] - g.x) * 0.0006 * dt * 60 * 0.02; g.vy += (LAMPE[1] - g.y) * 0.0006 * dt * 60 * 0.02;
        if (Math.abs(g.x - LAMPE[0]) > 380 || Math.abs(g.y - LAMPE[1]) > 300) { grains[i] = grain(false); continue; }
      }
      // visibles seulement s'ils sont éclairés par la lampe
      const dx = (g.x - LAMPE[0]) / 260, dy = (g.y - LAMPE[1]) / 220;
      const lum = Math.exp(-(dx * dx + dy * dy)) * (0.55 + 0.45 * E.flamme);
      if (lum < 0.02) continue;
      const X = r.ox + g.x * r.s, Y = r.oy + g.y * r.s, R = Math.max(0.6, g.r * r.s);
      const a = lum * (g.flou ? 0.16 : 0.55);
      if (g.flou) {
        const gr = ctx.createRadialGradient(X, Y, 0, X, Y, R * 2.2);
        gr.addColorStop(0, `rgba(255,200,140,${a})`); gr.addColorStop(1, 'rgba(255,200,140,0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(X, Y, R * 2.2, 0, 6.283); ctx.fill();
      } else {
        ctx.fillStyle = `rgba(255,214,160,${a})`; ctx.beginPath(); ctx.arc(X, Y, R, 0, 6.283); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------------ IMPACTS (son + lampe + poussière + secousse)
  let choc = 0, secousse = 0;
  function coup(force) {
    if (force > 0.6 && window.BOCAGE_PARASITE) window.BOCAGE_PARASITE(force);
    choc = Math.max(choc, force);
    secousse = Math.max(secousse, force);
    const n = Math.round(40 + 90 * force);
    for (let i = 0; i < n; i++) grains.push(grain(true));
  }
  const IMP = window.IMPACTS || [];
  const sons = [];
  let dernier = -1;
  window.BOCAGE_VOLUME_IMPACTS = 0.9;
  function impact() {
    if (!IMP.length) return;
    let k; do { k = Math.floor(Math.random() * IMP.length); } while (k === dernier && IMP.length > 1);
    dernier = k;
    const it = IMP[k], a = new Audio(it.f);
    a.volume = Math.min(1, (window.BOCAGE_VOLUME_MUSIQUE || 0.6) * window.BOCAGE_VOLUME_IMPACTS);
    sons.push(a);
    a.addEventListener('playing', () => { it.coups.forEach(([t, f]) => setTimeout(() => coup(f), t * 1000)); }, { once: true });
    a.addEventListener('ended', () => sons.splice(sons.indexOf(a), 1));
    a.play().catch(() => {});
  }
  function programmer(premier) {
    const d = premier ? 9000 + Math.random() * 7000 : 22000 + Math.random() * 26000;
    setTimeout(() => { impact(); programmer(false); }, d);
  }
  if (!new URLSearchParams(location.search).get('fin')) programmer(true);
  window.BOCAGE_IMPACT = impact;
  if (new URLSearchParams(location.search).get('choc')) setTimeout(() => coup(1), 2500);   // test visuel      // test : BOCAGE_IMPACT() dans la console

  // ------------------------------------------------------------------ boucle
  let avant = performance.now();
  function boucle(t) {
    const dt = Math.min(0.05, (t - avant) / 1000); avant = t;
    const k = t / 1000;
    choc *= Math.pow(0.18, dt); secousse *= Math.pow(0.04, dt);
    // flamme : respiration + chute brutale au choc (le souffle fait plonger la mèche)
    E.flamme = Math.max(0, Math.min(1.2, bruitFlamme(k) - choc * 0.9));
    E.choc = choc;
    const amp = secousse * 0.0022;
    E.secX = amp * Math.sin(k * 61) * Math.sin(k * 13); E.secY = amp * Math.cos(k * 53);
    // le tracé au crayon et la poussière tremblent avec l'image
    // tous les calques de la scène bougent ensemble (image ou relief, tracé, poussière) ; #scene lui-même porte déjà
    // l'animation de zoom CSS, qui écraserait un transform posé dessus
    const rr = repere(), tr = `translate(${(-E.secX * 1280 * rr.s).toFixed(2)}px, ${(-E.secY * 720 * rr.s).toFixed(2)}px)`;
    for (const el of scene.children) el.style.transform = tr;
    dessinerRelief(t);
    dessinerPoussiere(dt);
    requestAnimationFrame(boucle);
  }
  requestAnimationFrame(boucle);
})();
