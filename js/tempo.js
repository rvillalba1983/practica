/*
 * tempo.js — Practica: saca el tempo (BPM) de la canción y tempo con toques (nivel 3).
 *
 * Al abrir una canción se analiza en el aparato (pulso.js, común). Se ofrecen también la mitad y el doble, que es el error
 * típico. El resultado se guarda con la canción. Los toques miden el tempo a la velocidad que suena.
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);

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
    try { r = await Pulso.analizar(c.buffer); } catch (e) { console.warn(e); }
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
