/*
 * tempo.js — Practica: saca el tempo (BPM) de la canción y tempo con toques (nivel 3).
 *
 * Al abrir una canción se analiza en el aparato: se pasa a mono a ~11 kHz, se calcula la «novedad
 * espectral» (cuánto crece la energía en cada banda, trozos de 46 ms cada 11,6 ms), se le quita la media
 * local y se busca por autocorrelación el periodo que más se repite entre 40 y 240 BPM, con preferencia
 * suave por tempos medios (alrededor de 110). Se ofrecen también la mitad y el doble, que es el error
 * típico. El resultado se guarda con la canción. Los toques miden el tempo a la velocidad que suena.
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);

  // ---------- análisis ----------
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < len / 2; j++) {
          const a = i + j, b = a + len / 2;
          const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }

  async function analizar(buf) {
    const pausa = () => new Promise(r => setTimeout(r, 0));
    const sr0 = buf.sampleRate, d = Math.max(1, Math.round(sr0 / 11025)), sr = sr0 / d;
    const ch = [];
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) ch.push(buf.getChannelData(c));
    const n = Math.floor(buf.length / d), x = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const i0 = i * d;
      for (let k = 0; k < d; k++) for (let c = 0; c < ch.length; c++) s += ch[c][i0 + k];
      x[i] = s / (d * ch.length);
    }
    await pausa();
    const N = 512, H = 128, frames = Math.floor((n - N) / H);
    if (frames < 200) return null;
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const re = new Float32Array(N), im = new Float32Array(N);
    const B = N / 2, prev = new Float32Array(B), nov = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const o = f * H;
      for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
      fft(re, im);
      let s = 0;
      for (let k = 1; k < B; k++) {
        const m = Math.log(1 + 100 * Math.sqrt(re[k] * re[k] + im[k] * im[k]));
        const dlt = m - prev[k];
        if (dlt > 0) s += dlt;
        prev[k] = m;
      }
      nov[f] = s;
      if (f % 4000 === 3999) await pausa();
    }
    // quitar la media local (~0,6 s) y quedarse con lo positivo
    const fps = sr / H, ven = Math.round(fps * 0.3);
    const env = new Float32Array(frames);
    let acum = 0;
    const pref = new Float64Array(frames + 1);
    for (let i = 0; i < frames; i++) { acum += nov[i]; pref[i + 1] = acum; }
    for (let i = 0; i < frames; i++) {
      const a = Math.max(0, i - ven), b = Math.min(frames, i + ven + 1);
      const v = nov[i] - (pref[b] - pref[a]) / (b - a);
      env[i] = v > 0 ? v : 0;
    }
    await pausa();
    // autocorrelación en los periodos de 40 a 240 BPM (y hasta el doble para los armónicos)
    const lMin = Math.floor(fps * 60 / 240), lMax = Math.ceil(fps * 60 / 40);
    const ac = new Float32Array(2 * lMax + 2);
    for (let l = lMin; l < ac.length; l++) {
      let s = 0;
      for (let i = 0; i + l < frames; i++) s += env[i] * env[i + l];
      ac[l] = s / (frames - l);
    }
    let mejor = -1, mejorL = 0;
    const pesos = [];
    for (let l = lMin; l <= lMax; l++) {
      const bpm = 60 * fps / l;
      const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.9, 2));
      const v = (ac[l] + 0.5 * (ac[2 * l] || 0) + 0.25 * (ac[Math.round(l / 2)] || 0)) * w;
      pesos[l] = v;
      if (v > mejor) { mejor = v; mejorL = l; }
    }
    // afinar el periodo (parábola) y comprobar con la canción entera
    const y0 = pesos[mejorL - 1] || 0, y1 = pesos[mejorL], y2 = pesos[mejorL + 1] || 0;
    const den = y0 - 2 * y1 + y2;
    let L = mejorL + (den ? 0.5 * (y0 - y2) / den : 0);
    L = afinar(env, L);
    const bpm = 60 * fps / L;
    // fase: dónde cae el primer pulso
    let mejorF = 0, mf = -1;
    for (let ph = 0; ph < L; ph += 0.5) {
      let s = 0;
      for (let t = ph; t < frames; t += L) s += env[Math.round(t)] || 0;
      if (s > mf) { mf = s; mejorF = ph; }
    }
    // seguridad: claridad del pico (para avisar si el resultado es dudoso)
    let media = 0, cnt = 0;
    for (let l = lMin; l <= lMax; l++) { media += pesos[l]; cnt++; }
    const claridad = mejor / (media / cnt);
    return { bpm, beat0: (mejorF * H + N / 2) / sr, claridad };
  }

  // Afina el periodo buscando, alrededor del candidato, el que mejor alinea un peine de pulsos en toda la canción
  function afinar(env, L) {
    let mejor = -1, mL = L;
    for (let c = L * 0.985; c <= L * 1.015; c += L * 0.0005) {
      let top = 0;
      for (let ph = 0; ph < c; ph += 1) {
        let s = 0;
        for (let t = ph; t < env.length; t += c) s += env[Math.round(t)] || 0;
        if (s > top) top = s;
      }
      if (top > mejor) { mejor = top; mL = c; }
    }
    return mL;
  }
  P.analizarTempo = analizar;

  // ---------- interfaz ----------
  let ui = {};
  function crear(cuerpo) {
    cuerpo.innerHTML = `
<div class="tempo">
  <div class="tempo-cancion">
    <p class="etiqueta">Tempo de la canción</p>
    <p class="bpm-grande"><span id="bpmCancion" translate="no">–</span> <small>BPM</small></p>
    <p class="nota" id="bpmEstado">Abre una canción en el reproductor y aquí sale su tempo.</p>
    <div class="fila-botones" id="bpmAlt" hidden>
      <button type="button" class="boton" data-x="0.5">Es la mitad</button>
      <button type="button" class="boton" data-x="2">Es el doble</button>
      <button type="button" class="boton" id="bpmRepetir">Volver a calcular</button>
    </div>
    <p class="bpm-ahora" id="bpmVel" hidden></p>
    <p class="fila-botones"><button type="button" class="boton primario" id="bpmMetro" aria-haspopup="menu" aria-expanded="false" hidden>Practicar con metrónomo</button></p>
  </div>
  <div class="tempo-toques">
    <p class="etiqueta">Tempo con toques</p>
    <button type="button" class="toque" id="toque" aria-describedby="toqueAyuda"><span id="toqueBpm" translate="no">–</span><small>BPM</small></button>
    <p class="nota" id="toqueAyuda">Toca al ritmo (o pulsa la tecla T) cuatro veces o más.</p>
    <button type="button" class="boton" id="toqueUsar" hidden>Usar como tempo de la canción</button>
  </div>
</div>`;
    const $ = id => cuerpo.querySelector('#' + id);
    ui = { metro: $('bpmMetro'), bpm: $('bpmCancion'), estado: $('bpmEstado'), alt: $('bpmAlt'), vel: $('bpmVel'), toque: $('toque'), toqueBpm: $('toqueBpm'), usar: $('toqueUsar') };
    ui.alt.addEventListener('click', e => {
      const b = e.target.closest('[data-x]'); if (!b || !P.cancion || !P.cancion.bpm) return;
      ponerBpm(P.cancion.bpm * +b.dataset.x, P.cancion.beat0, true);
    });
    // el tempo a la velocidad que suena (o el de los toques, sin canción) se lleva al metrónomo
    ui.metro.addEventListener('click', () => {
      const v = P.cancion && P.cancion.bpm ? P.cancion.bpm * P.estado.rate : bpmToque;
      if (window.Enlaces) Enlaces.menuMetronomos(ui.metro, v);
    });
    $('bpmRepetir').addEventListener('click', () => { if (P.cancion) calcular(P.cancion, true); });
    ui.toque.addEventListener('pointerdown', e => { e.preventDefault(); tocar(); });
    ui.toque.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); tocar(); } });
    document.addEventListener('keydown', e => {
      if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.metaKey && !(e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== 'range')) tocar();
    });
    ui.usar.addEventListener('click', () => {
      if (!P.cancion || !bpmToque) return;
      ponerBpm(bpmToque / P.estado.rate, P.cancion.beat0, true);
      M.aviso(tr('Tempo guardado con la canción'));
    });
  }

  let trabajo = 0;
  async function calcular(c, forzar) {
    if (!ui.estado) return;
    const yo = ++trabajo;
    if (c.bpm && !forzar) { pintar(); return; }
    ui.bpm.textContent = '…';
    ui.estado.textContent = tr('Escuchando la canción para sacar el tempo…');
    ui.alt.hidden = true;
    await new Promise(r => setTimeout(r, 60));
    let r = null;
    try { r = await analizar(c.buffer); } catch (e) { console.warn(e); }
    if (yo !== trabajo || P.cancion !== c) return;
    if (!r) { ui.bpm.textContent = '–'; ui.estado.textContent = tr('No se ha podido sacar el tempo: la canción es muy corta o no tiene un pulso claro. Prueba con los toques.'); return; }
    c.dudoso = r.claridad < 1.6;
    ponerBpm(r.bpm, r.beat0, true);
  }

  function ponerBpm(bpm, beat0, guardar) {
    const c = P.cancion; if (!c) return;
    c.bpm = Math.round(bpm * 10) / 10;
    c.beat0 = beat0 || 0;
    pintar();
    M.emitir('bpm', c.bpm);
    if (guardar) { P.guardarCancion(); if (P.listar) P.listar(); }
  }

  function pintar() {
    const c = P.cancion;
    if (!c || !c.bpm) { ui.bpm.textContent = '–'; ui.alt.hidden = true; ui.vel.hidden = true; ui.metro.hidden = !bpmToque; return; }
    ui.metro.hidden = !window.Enlaces;
    ui.bpm.textContent = String(Math.round(c.bpm));
    ui.estado.textContent = c.dudoso ? tr('El pulso no está muy claro: compruébalo con los toques.') : tr('Si no te cuadra, prueba con la mitad o el doble, o con los toques.');
    ui.alt.hidden = false;
    const r = P.estado.rate;
    ui.vel.hidden = Math.abs(r - 1) < 0.005;
    ui.vel.textContent = tr('A la velocidad que suena') + ' (' + Math.round(r * 100) + ' %): ' + Math.round(c.bpm * r) + ' BPM';
  }

  // ---------- toques ----------
  let toques = [], bpmToque = 0;
  function tocar() {
    const t = performance.now();
    if (toques.length && t - toques[toques.length - 1] > 2500) toques = [];
    toques.push(t);
    if (toques.length > 12) toques.shift();
    ui.toque.classList.remove('late'); void ui.toque.offsetWidth; ui.toque.classList.add('late');
    if (toques.length < 3) { ui.toqueBpm.textContent = toques.length === 1 ? '·' : '··'; return; }
    const iv = [];
    for (let i = 1; i < toques.length; i++) iv.push(toques[i] - toques[i - 1]);
    iv.sort((a, b) => a - b);
    const med = iv[Math.floor(iv.length / 2)];
    const buenos = iv.filter(v => Math.abs(v - med) < med * 0.25);
    const media = buenos.reduce((s, v) => s + v, 0) / buenos.length;
    bpmToque = 60000 / media;
    ui.toqueBpm.textContent = String(Math.round(bpmToque));
    ui.usar.hidden = !P.cancion || toques.length < 4;
    if (!P.cancion || !P.cancion.bpm) ui.metro.hidden = !window.Enlaces || toques.length < 4;
  }

  M.on('cancion', c => { if (c) calcular(c); else { trabajo++; if (ui.bpm) { ui.bpm.textContent = '–'; ui.alt.hidden = true; ui.vel.hidden = true; ui.estado.textContent = tr('Abre una canción en el reproductor y aquí sale su tempo.'); } } });
  M.on('velocidad', () => { if (ui.vel && P.cancion && P.cancion.bpm) pintar(); });

  M.registrar({
    id: 'tempo',
    titulo: 'Tempo',
    icono: '<svg viewBox="0 0 24 24"><path d="M9 3h6l4 18H5z M12 17 16 6" fill="none" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    resumen: 'El tempo de la canción, calculado al abrirla, y el de lo que suena a la velocidad elegida. También con toques.',
    crear
  });
})();
