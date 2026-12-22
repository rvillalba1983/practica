/*
 * notas.js — Practica: pasa un tarareo (o una guitarra nota a nota) a notas y tablatura (nivel 3).
 *
 * El análisis es de melodia.js y el recorrido por el mástil de tablatura.js (comunes). Aquí: grabar o elegir el audio, dibujar
 * la voz, las notas y la tablatura en la misma línea de tiempo, y oír la voz y la guitarra a la vez. La guitarra se afina
 * a la voz (desvio), porque casi nadie tararea justo en el La 440. Con cejilla la tablatura cambia pero suena igual.
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica, G = window.Grabacion;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);
  const MAX = 60;                 // segundos por tarareo
  const PX = 84, IZQ = 30;       // píxeles por segundo y sitio para los nombres de las cuerdas
  const ALTO_VOZ = 170, CUERDA = 20, CAB = 26;

  const SORDO = 0.0015;            // pico por debajo del cual el micro no está recogiendo nada
  const MUDO = 'El micrófono casi no recoge sonido. Mira que no esté tapado y que no haya otra app usándolo, y quita los auriculares Bluetooth.';

  let ui = {}, cap = null, abriendo = false, reloj = 0, trabajo = 0;
  let cosa = null;                // {pcm, sr, nombre, notas, desvio, linea, paso, inicio, seg}
  let tab = null, oct = 0, son = null, buf = null;
  const op = Object.assign({ zona: 'abajo', cejilla: 0, voz: 0.8, guitarra: 0.8 }, M.ajustes.get('notas', {}));
  const guardarOp = () => M.ajustes.set('notas', op);

  function crear(cuerpo) {
    cuerpo.innerHTML = `
<div class="notas">
  <p class="nota">Una sola voz, sin música de fondo. Canta con ta, ta, ta, una sílaba por nota: así se separan mejor. También vale una guitarra tocada nota a nota.</p>
  <div class="grabar-fila">
    <button type="button" class="boton-grabar" id="ntGrabar"><span class="punto" aria-hidden="true"></span><span id="ntGrabarTxt">Grabar tarareo</span></button>
    <span class="nt-crono" id="ntCrono" translate="no" hidden></span>
    <div class="nivel" id="ntNivel" aria-hidden="true" hidden><i></i></div>
  </div>
  <div class="fila-botones">
    <button type="button" class="boton" id="ntMis"><span aria-hidden="true">🎧</span> <span>Abrir de Mis grabaciones</span></button>
    <label class="boton"><span aria-hidden="true">📂</span> <span>Abrir un audio</span><input type="file" id="ntArchivo" accept="audio/*" class="oculto"></label>
  </div>
  <p class="carga" id="ntEstado" role="status" hidden></p>
  <p id="ntFallo" hidden><button type="button" class="boton" id="ntOirFallo">▶ <span>Oír lo grabado</span></button> <span class="nota" id="ntDb"></span></p>
  <div id="ntResultado" hidden>
    <p class="titulo-cancion" id="ntNombre" dir="auto" translate="no"></p>
    <p class="nota" id="ntCuantas"></p>
    <div class="nt-caja" id="ntCaja" tabindex="0" role="group" aria-label="Notas y tablatura"></div>
    <p class="nota">Arriba, tu voz y las notas. Abajo, la tablatura: cada número es un traste. Toca una nota para oírla.</p>
    <div class="grabar-fila">
      <button type="button" class="boton primario grande" id="ntOir"></button>
    </div>
    <div class="nt-volumenes">
      <label><span>Tu voz</span><input type="range" id="ntVoz" min="0" max="1" step="0.05"></label>
      <label><span>Guitarra</span><input type="range" id="ntGuitarra" min="0" max="1" step="0.05"></label>
    </div>
    <div class="nt-ajustes">
      <label><span>Dónde tocarla</span><select id="ntZona"><option value="abajo">Primeros trastes</option><option value="medio">Mitad del mástil</option><option value="pocas">En pocas cuerdas</option></select></label>
      <label><span>Cejilla</span><select id="ntCejilla"></select></label>
    </div>
    <p class="nota" id="ntOctava" hidden></p>
  </div>
</div>`;
    const $ = id => cuerpo.querySelector('#' + id);
    ui = { grabar: $('ntGrabar'), grabarTxt: $('ntGrabarTxt'), crono: $('ntCrono'), nivel: $('ntNivel'), fallo: $('ntFallo'), db: $('ntDb'), estado: $('ntEstado'), res: $('ntResultado'), nombre: $('ntNombre'), cuantas: $('ntCuantas'), caja: $('ntCaja'), oir: $('ntOir'), voz: $('ntVoz'), guitarra: $('ntGuitarra'), zona: $('ntZona'), cejilla: $('ntCejilla'), octava: $('ntOctava'), mis: $('ntMis') };
    ui.cejilla.innerHTML = '<option value="0">' + tr('Sin cejilla') + '</option>' + [1, 2, 3, 4, 5, 6, 7].map(n => `<option value="${n}" translate="no">${n}</option>`).join('');
    ui.voz.value = op.voz; ui.guitarra.value = op.guitarra; ui.zona.value = op.zona; ui.cejilla.value = op.cejilla;
    ui.grabar.addEventListener('click', () => (cap ? parar() : grabar()));
    ui.mis.hidden = !G;
    ui.mis.addEventListener('click', () => { M.ctx(); P.elegirDeMis((t, m) => abrir(t.pcm, t.sr, m.nombre), tr('Elige un tarareo o una melodía de guitarra nota a nota.')); });
    $('ntArchivo').addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      const ctx = M.ctx();
      callar();
      try {
        const b = await ctx.decodeAudioData(await f.arrayBuffer()), pcm = new Float32Array(b.length);
        for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) pcm[i] += d[i] / b.numberOfChannels; }
        abrir(pcm, b.sampleRate, f.name.replace(/\.[^.]+$/, ''));
      } catch (er) { console.warn(er); estado(tr('Este audio no se puede abrir.')); }
    });
    $('ntOirFallo').addEventListener('click', oirFallo);
    ui.oir.addEventListener('click', () => (son ? callar() : tocar(0)));
    ui.voz.addEventListener('input', () => { op.voz = +ui.voz.value; guardarOp(); if (son) son.gv.gain.setTargetAtTime(op.voz, M.ctx().currentTime, 0.03); });
    ui.guitarra.addEventListener('input', () => { op.guitarra = +ui.guitarra.value; guardarOp(); if (son) son.gg.gain.setTargetAtTime(op.guitarra, M.ctx().currentTime, 0.03); });
    ui.zona.addEventListener('change', () => { op.zona = ui.zona.value; guardarOp(); pintar(); });
    ui.cejilla.addEventListener('change', () => { op.cejilla = +ui.cejilla.value; guardarOp(); callar(); pintar(); });
    ui.caja.addEventListener('click', e => { const g = e.target.closest('[data-i]'); if (g) notaSola(+g.dataset.i); });
    M.on('sonando', si => { if (si) callar(); });
    M.on('notacion', pintar);
    addEventListener('pagehide', callar);
    botonOir();
  }

  const estado = t => { ui.estado.textContent = t || ''; ui.estado.hidden = !t; };
  function botonOir() { ui.oir.textContent = son ? '⏹ ' + tr('Parar') : '▶ ' + tr('Oír voz y guitarra'); }

  // ---------- grabar ----------
  async function grabar() {
    if (abriendo) return;
    const ctx = M.ctx();
    P.pausa(); callar();
    abriendo = true;
    try { cap = await G.grabar({ ctx, maxSeg: MAX, alLimite: () => { M.aviso(tr('Máximo un minuto por tarareo')); parar(); } }); }
    catch (e) { estado(tr((e && e.message) || String(e))); return; }
    finally { abriendo = false; }
    estado('');
    ui.grabar.classList.add('rojo'); ui.grabarTxt.textContent = tr('Parar');
    ui.crono.hidden = ui.nivel.hidden = false; ui.fallo.hidden = true;
    medir(cap.flujo);
    const tic = () => { if (cap) ui.crono.textContent = G.mmss(cap.segundos()) + ' / 1:00'; };
    tic(); reloj = setInterval(tic, 250);
    M.despierto(true);
  }
  // barra con lo que oye el micro; si en 3 s no llega nada, se dice sin esperar al final
  function medir(flujo) {
    const ctx = M.ctx(), an = ctx.createAnalyser(), mic = ctx.createMediaStreamSource(flujo), x = new Float32Array(2048), c = cap, t0 = performance.now();
    an.fftSize = 2048; mic.connect(an);
    let max = 0, dicho = false;
    (function paso() {
      if (cap !== c) { mic.disconnect(); return; }
      an.getFloatTimeDomainData(x);
      let pk = 0; for (let i = 0; i < x.length; i++) pk = Math.max(pk, Math.abs(x[i]));
      max = Math.max(max, pk);
      ui.nivel.style.setProperty('--nivel', Math.min(1, Math.sqrt(pk) * 1.1).toFixed(3));
      if (!dicho && max < SORDO && performance.now() - t0 > 3000) { dicho = true; estado(tr(MUDO)); }
      if (dicho && max >= SORDO) { dicho = false; max = 1; estado(''); }
      requestAnimationFrame(paso);
    })();
  }
  async function parar() {
    const c = cap; if (!c) return;
    cap = null; clearInterval(reloj);
    ui.grabar.classList.remove('rojo'); ui.grabarTxt.textContent = tr('Grabar tarareo'); ui.crono.hidden = ui.nivel.hidden = true;
    M.despierto(false);
    const t = await c.parar();
    if (t.mic.length < 0.5 * t.sr) { estado(tr('La grabación es demasiado corta.')); return; }
    const nombre = tr('Tarareo') + ' ' + new Date().toLocaleString(window.I18N ? I18N.lang : 'es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    G.biblioteca.guardar({ nombre, pcm: t.mic, sr: t.sr }).catch(e => { console.warn(e); M.aviso(tr('No queda sitio para guardar el tarareo en Mis grabaciones.')); });
    abrir(t.mic, t.sr, nombre);
  }

  // ---------- analizar ----------
  async function abrir(pcm, sr, nombre) {
    const yo = ++trabajo;
    callar();
    if (pcm.length > MAX * sr) { pcm = pcm.slice(0, MAX * sr); M.aviso(tr('Solo se usa el primer minuto')); }
    ui.res.hidden = ui.fallo.hidden = true;
    estado(tr('Buscando las notas…'));
    let r;
    try { r = await Melodia.analizar(pcm, sr, { progreso: x => { if (yo === trabajo) estado(tr('Buscando las notas…') + ' ' + Math.round(x * 100) + ' %'); } }); }
    catch (e) { console.error(e); if (yo === trabajo) estado(tr('No se han podido sacar las notas.')); return; }
    if (yo !== trabajo) return;
    if (!r.notas.length) {
      const pico = picoDe(pcm);
      estado(tr(pico < SORDO ? MUDO : 'No se oye ninguna nota clara. Prueba más cerca del micrófono y sin música de fondo.'));
      fallida = { pcm, sr }; ui.fallo.hidden = false;
      ui.db.textContent = tr('Volumen recogido') + ': ' + Math.round(20 * Math.log10(pico + 1e-5)) + ' dB';
      return;
    }
    cosa = Object.assign(r, { pcm, sr, nombre }); buf = null;
    estado('');
    ui.res.hidden = false;
    ui.nombre.textContent = nombre;
    ui.caja.scrollLeft = 0;
    pintar();
  }

  const picoDe = x => { let p = 0; for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i])); return p; };
  function sonido(pcm, sr) {      // para oírlo, subido de volumen
    const b = M.ctx().createBuffer(1, pcm.length, sr), d = b.getChannelData(0), p = picoDe(pcm), k = p ? Math.min(60, 0.7 / p) : 1;
    for (let i = 0; i < d.length; i++) d[i] = pcm[i] * k;
    return b;
  }
  let fallida = null, srcFallo = null;
  function oirFallo() {
    const ctx = M.ctx();
    if (srcFallo) { srcFallo.stop(); srcFallo = null; return; }
    if (!fallida) return;
    P.pausa();
    const s = srcFallo = ctx.createBufferSource();
    s.buffer = sonido(fallida.pcm, fallida.sr); s.connect(M.salida); s.start();
    s.onended = () => { if (srcFallo === s) srcFallo = null; };
  }

  // ---------- dibujar ----------
  function pintar() {
    if (!cosa) return;
    const ms = cosa.notas.map(n => n.m), o = { cejilla: op.cejilla, zona: op.zona };
    const cabe = Tablatura.octava(ms, o);
    oct = cabe || 0;
    tab = cabe == null ? null : Tablatura.digitar(ms.map(m => m + 12 * oct), o);
    ui.octava.hidden = !!tab && !oct;
    ui.octava.textContent = !tab ? tr('Esta melodía no cabe entera en el mástil con esa cejilla.')
      : oct > 0 ? tr('La guitarra suena más aguda que tu voz, para que todas las notas quepan en el mástil.')
        : oct < 0 ? tr('La guitarra suena más grave que tu voz, para que todas las notas quepan en el mástil.') : '';
    ui.cuantas.textContent = tr('Notas encontradas') + ': ' + ms.length;

    const t0 = Math.max(0, cosa.notas[0].t - 0.3), fin = cosa.notas[ms.length - 1], ancho = IZQ + (fin.t + fin.d + 0.5 - t0) * PX;
    const X = t => IZQ + (t - t0) * PX;
    const alta = Math.max(...ms) + 1.5, baja = Math.min(...ms) - 2.5, e = Math.min(14, (ALTO_VOZ - 10) / (alta - baja)), Y = m => 5 + (alta - m) * e;
    const yT = ALTO_VOZ + CAB, alto = yT + CUERDA * 5 + 16, grueso = Math.min(16, Math.max(8, e));
    cosa.t0 = t0;
    let s = `<svg width="${Math.ceil(ancho)}" height="${alto}" viewBox="0 0 ${Math.ceil(ancho)} ${alto}" translate="no" aria-hidden="true">`;
    for (let c = 0; c < 6; c++) s += `<path class="nt-cuerda" d="M${IZQ} ${yT + c * CUERDA}H${ancho}"/>`;
    cosa.notas.forEach((n, i) => {
      const x = X(n.t), w = Math.max(8, n.d * PX - 2), p = tab && tab[i];
      s += `<g class="nt-nota" data-i="${i}"><rect class="nt-toque" x="${x - 4}" y="0" width="${Math.max(24, w + 6)}" height="${alto}"/>`
        + `<rect class="nt-bloque" x="${x}" y="${Y(n.m) - grueso / 2}" width="${w}" height="${grueso}" rx="4"/>`
        + `<text class="nt-letra" x="${x}" y="${Y(n.m) + grueso / 2 + 14}">${M.notas.clase(n.m % 12)}</text>`
        + (p ? `<rect class="nt-hueco" x="${x - 1}" y="${yT + p.c * CUERDA - 9}" width="${p.f > 9 ? 21 : 12}" height="18"/><text class="nt-traste" x="${x}" y="${yT + p.c * CUERDA + 6}">${p.f}</text>` : '') + '</g>';
    });
    let d = '', sigue = false;
    for (let i = 0; i < cosa.linea.length; i += 3) {
      const m = cosa.linea[i], t = cosa.inicio + i * cosa.paso;
      if (!m || t < t0 || m > alta + 1 || m < baja) { sigue = false; continue; }
      d += (sigue ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(m - cosa.desvio).toFixed(1); sigue = true;
    }
    s += `<path class="nt-voz" d="${d}"/>`;
    s += `<g class="nt-nombres"><rect class="nt-hueco" x="0" y="${ALTO_VOZ + 8}" width="${IZQ - 4}" height="${alto}"/>`;
    Tablatura.GUITARRA.forEach((a, c) => { s += `<text x="2" y="${yT + c * CUERDA + 5}">${M.notas.clase(a % 12)}</text>`; });
    s += `</g><path class="nt-cabeza" d="M0 0V${alto}" hidden/></svg>`;
    ui.caja.innerHTML = s;
    ui.caja.setAttribute('aria-label', tr('Notas y tablatura') + ': ' + cosa.notas.map(n => M.notas.clase(n.m % 12)).join(' '));
    ui.nombres = ui.caja.querySelector('.nt-nombres'); ui.cabeza = ui.caja.querySelector('.nt-cabeza');
    ui.caja.onscroll = () => ui.nombres.setAttribute('transform', 'translate(' + ui.caja.scrollLeft + ' 0)');
    ui.caja.onscroll();
  }

  // ---------- oír ----------
  const altura = n => n.m + 12 * oct + cosa.desvio;
  async function notaSola(i) {
    const ctx = M.ctx(), n = cosa && cosa.notas[i]; if (!n) return;
    if (son) { callar(); }
    await Nylon.cargar().catch(() => {});
    Nylon.pulsar(altura(n), { t: ctx.currentTime + 0.02, dur: 1.4, vol: 0.6 });
  }
  let pidiendo = 0;
  async function tocar() {
    if (!cosa) return;
    const ctx = M.ctx(), yo = ++pidiendo, c = cosa;
    P.pausa();
    await Nylon.cargar().catch(() => {});
    if (yo !== pidiendo || c !== cosa || son || cap) return;
    buf = buf || sonido(c.pcm, c.sr);
    const gv = ctx.createGain(), gg = ctx.createGain(), src = ctx.createBufferSource();
    gv.gain.value = op.voz; gg.gain.value = op.guitarra;
    gv.connect(M.salida); gg.connect(M.salida);
    const t = ctx.currentTime + 0.12, fin = c.notas[c.notas.length - 1];
    src.buffer = buf; src.connect(gv); src.start(t, c.t0);
    c.notas.forEach(n => Nylon.pulsar(altura(n), { t: t + n.t - c.t0, dur: Math.max(0.4, n.d + 0.35), vol: 0.7, destino: gg }));
    son = { gv, gg, src, t, dura: fin.t + fin.d + 0.5 - c.t0 };
    botonOir();
    ui.cabeza.removeAttribute('hidden');
    M.despierto(true);
    if (window.Movil) Movil.sonando(true, c.nombre);
    requestAnimationFrame(mover);
  }
  function mover() {
    if (!son) return;
    const ctx = M.ctx(), pos = ctx.currentTime - son.t;
    if (pos > son.dura) { callar(); return; }
    const x = IZQ + Math.max(0, pos) * PX;
    ui.cabeza.removeAttribute('hidden');
    ui.cabeza.setAttribute('transform', 'translate(' + x.toFixed(1) + ' 0)');
    ui.caja.scrollLeft = x - ui.caja.clientWidth * 0.4;
    ui.caja.querySelectorAll('.nt-nota').forEach((g, i) => { const n = cosa.notas[i], a = pos + cosa.t0; g.classList.toggle('ahora', a >= n.t && a < n.t + n.d); });
    requestAnimationFrame(mover);
  }
  function callar() {
    if (srcFallo) { try { srcFallo.stop(); } catch (e) {} srcFallo = null; }
    pidiendo++;
    if (!son) return;
    const s = son, ctx = M.ctx(); son = null;
    [s.gv, s.gg].forEach(g => { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); });
    setTimeout(() => { try { s.src.stop(); } catch (e) {} s.gv.disconnect(); s.gg.disconnect(); }, 150);
    ui.caja.querySelectorAll('.ahora').forEach(g => g.classList.remove('ahora'));
    if (ui.cabeza) ui.cabeza.setAttribute('hidden', '');
    M.despierto(false);
    if (window.Movil) Movil.sonando(false);
    botonOir();
  }

  M.registrar({
    id: 'notas',
    titulo: 'Pasar a notas',
    icono: '<svg viewBox="0 0 24 24"><path d="M3 9h18M3 14h18M3 19h18" stroke-width="1.4"/><circle cx="8" cy="14" r="2.4" fill="currentColor" stroke="none"/><path d="M10.4 14V4l6 2" stroke-width="1.8"/><circle cx="17" cy="19" r="2.4" fill="currentColor" stroke="none"/></svg>',
    resumen: 'Tararea una melodía y sale en notas y en tablatura de guitarra.',
    crear
  });
})();
