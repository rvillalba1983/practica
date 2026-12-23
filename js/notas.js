/*
 * notas.js — Practica: pasa un tarareo (o una guitarra nota a nota) a notas y tablatura (nivel 3).
 *
 * El análisis es de melodia.js y el recorrido por el mástil de tablatura.js (comunes). Aquí: grabar o elegir el audio, dibujar
 * la voz, las notas y la tablatura en la misma línea de tiempo, y oír la voz y la guitarra a la vez. La guitarra se afina
 * a la voz (desvio), porque casi nadie tararea justo en el La 440. Con cejilla la tablatura cambia pero suena igual.
 * Las notas se corrigen a mano (con deshacer). Los tonos y los acordes son de armonizar.js, sobre las notas corregidas; los
 * acordes se escriben como se tocan, contando la cejilla, igual que los trastes. El círculo enseña los tonos de verdad.
 * Con metrónomo: suena un compás de entrada y el clic (a 4 kHz, por encima de lo que mira melodia.js, para que no estorbe
 * aunque lo coja el micro), y las notas se cuadran con cuadrar.js. cosa.compas = {tipo, bpm, uno, si}; sin él, ritmo libre.
 * Si lo grabado es una guitarra con acordes (op.que === 'acordes'), aquí solo se graba o se elige: lo demás es de notas-acordes.js.
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica, G = window.Grabacion;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);
  const deAcordes = () => op.que === 'acordes';
  const maximo = () => (deAcordes() ? 300 : 60);      // segundos: una melodía o una guitarra con acordes
  const conMetro = () => op.metro && !deAcordes();
  const PX = 84, IZQ = 30;       // píxeles por segundo y sitio para los nombres de las cuerdas
  const ALTO_VOZ = 170, CUERDA = 20, CAB = 46;

  const SORDO = 0.0015;            // pico por debajo del cual el micro no está recogiendo nada
  const MUDO = 'El micrófono casi no recoge sonido. Mira que no esté tapado y que no haya otra app usándolo, y quita los auriculares Bluetooth.';

  let ui = {}, cap = null, abriendo = false, reloj = 0, trabajo = 0;
  let cosa = null;                // {pcm, sr, nombre, notas, desvio, linea, paso, inicio, seg}
  let tab = null, oct = 0, son = null, buf = null;
  let elegida = -1, atras = [];   // nota elegida para corregir y pasos para deshacer
  let tonos = [], tono = null, acordes = [], elegido = -1, cambios = {};   // tono null: el más probable; cambios: acordes puestos a mano
  const op = Object.assign({ que: 'melodia', zona: 'abajo', cejilla: 0, voz: 0.8, guitarra: 0.8, acordes: 0.5, estilo: 'sencillo', afin: '', metro: false, bpm: 90, tipo: '4/4' }, M.ajustes.get('notas', {}));
  const guardarOp = () => M.ajustes.set('notas', op);

  function crear(cuerpo) {
    cuerpo.innerHTML = `
<div class="notas">
  <div class="fila-botones" id="ntQue" role="group" aria-label="Qué quieres pasar">
    <button type="button" class="boton" data-q="melodia">Una melodía</button>
    <button type="button" class="boton" data-q="acordes">Guitarra con acordes</button>
  </div>
  <p class="nota" id="ntAyudaAcordes">Una guitarra sola, rasgueada o arpegiada, sin voz ni otros instrumentos. Salen los acordes y el momento en que entra cada uno. Hasta cinco minutos.</p>
  <p class="nota" id="ntAyudaMel">Una sola voz, sin música de fondo. Canta con ta, ta, ta, una sílaba por nota: así se separan mejor. También vale una guitarra tocada nota a nota.</p>
  <div class="grabar-fila">
    <button type="button" class="boton-grabar" id="ntGrabar"><span class="punto" aria-hidden="true"></span><span id="ntGrabarTxt">Grabar tarareo</span></button>
    <span class="nt-crono" id="ntCrono" translate="no" hidden></span>
    <div class="nivel" id="ntNivel" aria-hidden="true" hidden><i></i></div>
  </div>
  <div class="nt-metro" id="ntMetroCaja">
    <label class="nt-si"><input type="checkbox" id="ntMetro"> <span>Con metrónomo, para que salga a compás</span></label>
    <div id="ntMetroOp" hidden>
      <div class="nt-ajustes">
        <label><span>Pulsos por minuto</span><input type="number" id="ntBpm" min="40" max="200" step="1" inputmode="numeric"></label>
        <label><span>Compás</span><select id="ntTipo" translate="no"><option>2/4</option><option>3/4</option><option>4/4</option><option>6/8</option></select></label>
      </div>
      <p class="nota">Primero suena un compás de entrada y luego cantas tú. Mejor con auriculares.</p>
    </div>
  </div>
  <div class="fila-botones">
    <button type="button" class="boton" id="ntMis"><span aria-hidden="true">🎧</span> <span>Abrir de Mis grabaciones</span></button>
    <label class="boton"><span aria-hidden="true">📂</span> <span>Abrir un audio</span><input type="file" id="ntArchivo" accept="audio/*" class="oculto"></label>
  </div>
  <p class="carga" id="ntEstado" role="status" hidden></p>
  <p id="ntFallo" hidden><button type="button" class="boton" id="ntOirFallo">▶ <span>Oír lo grabado</span></button> <span class="nota" id="ntDb"></span></p>
  <div id="ntResAcordes" hidden></div>
  <div id="ntResultado" hidden>
    <p class="titulo-cancion" id="ntNombre" dir="auto" translate="no"></p>
    <p class="nota" id="ntCuantas"></p>
    <div class="nt-caja" id="ntCaja" tabindex="0" role="group" aria-label="Notas y tablatura"></div>
    <p class="nota">Arriba, tu voz y las notas. Abajo, los acordes y la tablatura: cada número es un traste. Toca una nota para oírla.</p>
    <div class="nt-editar" id="ntEditar" role="group" aria-label="Corregir la nota">
      <p class="nota" id="ntElegida" role="status"></p>
      <div class="fila-botones">
        <button type="button" class="boton" data-e="sube">↑ <span>Subir</span></button>
        <button type="button" class="boton" data-e="baja">↓ <span>Bajar</span></button>
        <button type="button" class="boton" data-e="parte">✂ <span>Partir en dos</span></button>
        <button type="button" class="boton" data-e="une">⊔ <span>Unir con la siguiente</span></button>
        <button type="button" class="boton" data-e="borra">✕ <span>Borrar nota</span></button>
        <button type="button" class="boton" data-e="deshace">↶ <span>Deshacer</span></button>
      </div>
    </div>
    <div class="grabar-fila">
      <button type="button" class="boton primario grande" id="ntOir"></button>
    </div>
    <div class="nt-volumenes">
      <label><span>Tu voz</span><input type="range" id="ntVoz" min="0" max="1" step="0.05"></label>
      <label><span>Guitarra</span><input type="range" id="ntGuitarra" min="0" max="1" step="0.05"></label>
      <label><span>Acordes</span><input type="range" id="ntVolAc" min="0" max="1" step="0.05"></label>
    </div>
    <label class="nt-si" id="ntCuadrarFila" hidden><input type="checkbox" id="ntCuadrar"> <span>Cuadrar a compás</span> <small id="ntCompas" translate="no"></small></label>
    <div class="nt-ajustes">
      <label><span>Afinación</span><select id="ntAfin"></select></label>
      <label><span>Dónde tocarla</span><select id="ntZona"><option value="abajo">Primeros trastes</option><option value="medio">Mitad del mástil</option><option value="pocas">En pocas cuerdas</option></select></label>
      <label><span>Cejilla</span><select id="ntCejilla"></select></label>
    </div>
    <p class="nota" id="ntOctava" hidden></p>
    <h3 class="sub">Acordes para tu melodía</h3>
    <div class="fila-botones" id="ntEstilo" role="group" aria-label="Acordes para tu melodía">
      <button type="button" class="boton" data-a="sencillo">Propuesta sencilla</button>
      <button type="button" class="boton" data-a="color">Propuesta con más color</button>
      <button type="button" class="boton" data-a="no">Sin acordes</button>
    </div>
    <div id="ntAcordes">
      <ol class="nt-rueda" id="ntRueda" translate="no"></ol>
      <p class="nota" id="ntAyudaAc"></p>
      <div class="fila-botones" id="ntOpciones" hidden></div>
    </div>
    <h3 class="sub">Tonos en los que encaja</h3>
    <p class="nota" id="ntTonos"></p>
    <div class="nt-quintas" id="ntQuintas"></div>
    <p class="nota">Iluminados, los tonos del círculo de quintas que tienen todas las notas de tu melodía. Toca otro para sacar los acordes en ese tono.</p>
    <h3 class="sub">Guardar y llevar</h3>
    <p class="nota" id="ntGuardado"></p>
    <div class="fila-botones" id="ntLlevar">
      <button type="button" class="boton" data-l="guardar">Guardar en Mis grabaciones</button>
      <button type="button" class="boton" data-l="directo">Enviar a Directo</button>
      <button type="button" class="boton" data-l="copiar">Copiar la tablatura</button>
      <button type="button" class="boton" data-l="texto">Tablatura en texto</button>
      <button type="button" class="boton" data-l="midi">Archivo MIDI</button>
      <button type="button" class="boton" data-l="otra">Volver a detectar las notas</button>
    </div>
  </div>
</div>`;
    const $ = id => cuerpo.querySelector('#' + id);
    ui = { que: $('ntQue'), ayudaAcordes: $('ntAyudaAcordes'), ayudaMel: $('ntAyudaMel'), metroCaja: $('ntMetroCaja'), grabar: $('ntGrabar'), grabarTxt: $('ntGrabarTxt'), crono: $('ntCrono'), nivel: $('ntNivel'), fallo: $('ntFallo'), db: $('ntDb'), estado: $('ntEstado'), res: $('ntResultado'), nombre: $('ntNombre'), cuantas: $('ntCuantas'), caja: $('ntCaja'), oir: $('ntOir'), editar: $('ntEditar'), elegida: $('ntElegida'), volAc: $('ntVolAc'), estilo: $('ntEstilo'), zonaAc: $('ntAcordes'), rueda: $('ntRueda'), ayudaAc: $('ntAyudaAc'), opciones: $('ntOpciones'), tonos: $('ntTonos'), quintas: $('ntQuintas'), voz: $('ntVoz'), guitarra: $('ntGuitarra'), zona: $('ntZona'), cejilla: $('ntCejilla'), octava: $('ntOctava'), mis: $('ntMis'), metro: $('ntMetro'), metroOp: $('ntMetroOp'), bpm: $('ntBpm'), tipo: $('ntTipo'), afin: $('ntAfin'), cuadrar: $('ntCuadrar'), cuadrarFila: $('ntCuadrarFila'), compas: $('ntCompas'), llevar: $('ntLlevar'), guardado: $('ntGuardado') };
    P.acordes.crear($('ntResAcordes'), { sonido, estado, op, guardarOp, fallo });
    ui.que.addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b && !cap && !abriendo && b.dataset.q !== op.que) { ponQue(b.dataset.q); limpio(); } });
    ponQue(op.que);
    ui.llevar.addEventListener('click', e => { const b = e.target.closest('[data-l]'); if (b && cosa) LLEVAR[b.dataset.l](); });
    ui.cejilla.innerHTML = '<option value="0">' + tr('Sin cejilla') + '</option>' + [1, 2, 3, 4, 5, 6, 7].map(n => `<option value="${n}" translate="no">${n}</option>`).join('');
    ui.afin.innerHTML = Tablatura.AFINACIONES.map(([id, n]) => `<option value="${id}"${/^(Drop|Open|DAD)/.test(n) ? ' translate="no"' : ''}>${n}</option>`).join('');
    ui.afin.value = op.afin; ui.metro.checked = op.metro; ui.metroOp.hidden = !op.metro; ui.bpm.value = op.bpm; ui.tipo.value = op.tipo;
    ui.metro.addEventListener('change', () => { op.metro = ui.metro.checked; ui.metroOp.hidden = !op.metro; guardarOp(); });
    ui.bpm.addEventListener('change', () => { op.bpm = Math.max(40, Math.min(200, Math.round(+ui.bpm.value) || 90)); ui.bpm.value = op.bpm; guardarOp(); });
    ui.tipo.addEventListener('change', () => { op.tipo = ui.tipo.value; guardarOp(); });
    ui.afin.addEventListener('change', () => { op.afin = ui.afin.value; guardarOp(); callar(); pintar(); apuntar(); });
    ui.cuadrar.addEventListener('change', () => cuadrar(ui.cuadrar.checked));
    ui.voz.value = op.voz; ui.guitarra.value = op.guitarra; ui.zona.value = op.zona; ui.cejilla.value = op.cejilla;
    ui.grabar.addEventListener('click', () => (cap ? parar() : grabar()));
    ui.mis.hidden = !G;
    ui.mis.addEventListener('click', () => { M.ctx(); P.elegirDeMis((t, m) => deMis(t, m), tr(deAcordes() ? 'Elige una guitarra con acordes.' : 'Elige un tarareo o una melodía de guitarra nota a nota.')); });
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
    ui.zona.addEventListener('change', () => { op.zona = ui.zona.value; guardarOp(); pintar(); apuntar(); });
    ui.cejilla.addEventListener('change', () => { op.cejilla = +ui.cejilla.value; guardarOp(); callar(); pintar(); apuntar(); });
    ui.volAc.value = op.acordes;
    ui.volAc.addEventListener('input', () => { op.acordes = +ui.volAc.value; guardarOp(); if (son) son.ga.gain.setTargetAtTime(op.acordes, M.ctx().currentTime, 0.03); });
    ui.caja.addEventListener('click', e => {
      const a = e.target.closest('[data-ac]'), g = e.target.closest('[data-i]');
      if (a) elegirAcorde(+a.dataset.ac); else if (g) { elegida = +g.dataset.i; marcar(); notaSola(elegida); }
    });
    ui.caja.addEventListener('keydown', e => {
      const n = cosa ? cosa.notas.length : 0, k = { ArrowUp: 'sube', ArrowDown: 'baja', Delete: 'borra', Backspace: 'borra' }[e.key];
      if (!n) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { elegida = Math.max(0, Math.min(n - 1, elegida + (e.key === 'ArrowRight' ? 1 : -1))); marcar(true); notaSola(elegida); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') editar('deshace');
      else if (k && elegida >= 0) editar(k); else return;
      e.preventDefault();
    });
    ui.editar.addEventListener('click', e => { const b = e.target.closest('[data-e]'); if (b) editar(b.dataset.e); });
    ui.estilo.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; op.estilo = b.dataset.a; guardarOp(); callar(); elegido = -1; pintar(); apuntar(); });
    ui.rueda.addEventListener('click', e => { const b = e.target.closest('[data-ac]'); if (b) elegirAcorde(+b.dataset.ac); });
    ui.opciones.addEventListener('click', e => {
      const b = e.target.closest('[data-pc]'), a = acordes[elegido]; if (!b || !a) return;
      callar();
      cambios[op.estilo + clave(a)] = { pc: +b.dataset.pc, q: b.dataset.q };
      pintar(); apuntar(); sonarAcorde(acordes[elegido]);
    });
    M.on('sonando', si => { if (si) callar(); });
    M.on('notacion', pintar);
    addEventListener('pagehide', callar);
    botonOir();
  }

  // melodía o guitarra con acordes
  function ponQue(q) {
    op.que = q; guardarOp();
    ui.que.querySelectorAll('[data-q]').forEach(b => { const si = b.dataset.q === q; b.classList.toggle('primario', si); b.setAttribute('aria-pressed', si); });
    ui.ayudaMel.hidden = ui.metroCaja.hidden = deAcordes(); ui.ayudaAcordes.hidden = !deAcordes();
    ui.grabarTxt.textContent = textoGrabar();
  }
  const textoGrabar = () => tr(deAcordes() ? 'Grabar guitarra' : 'Grabar tarareo');
  function limpio() { trabajo++; callar(); P.acordes.cerrar(); cosa = null; ui.res.hidden = ui.fallo.hidden = true; estado(''); }
  // si ya se corrigió como melodía o como acordes, se abre como estaba
  function deMis(t, m) {
    const d = t.datos || {};
    if (d.acordes && !d.notas) ponQue('acordes'); else if (d.notas && !d.acordes) ponQue('melodia');
    abrir(t.pcm, t.sr, m.nombre, m.id, deAcordes() ? d.acordes : d.notas, d.compasNotas);
  }

  const estado = t => { ui.estado.textContent = t || ''; ui.estado.hidden = !t; };
  function botonOir() { ui.oir.textContent = son ? '⏹ ' + tr('Parar') : '▶ ' + tr('Oír todo junto'); }

  // ---------- grabar ----------
  async function grabar() {
    if (abriendo) return;
    const ctx = M.ctx();
    P.pausa(); callar(); P.acordes.callar();
    abriendo = true;
    try { cap = await G.grabar({ ctx, maxSeg: maximo() + (conMetro() ? Cuadrar.medidas(op).compas + 0.2 : 0), alLimite: () => { M.aviso(tr(deAcordes() ? 'Máximo cinco minutos por grabación' : 'Máximo un minuto por tarareo')); parar(); } }); }
    catch (e) { estado(tr((e && e.message) || String(e))); return; }
    finally { abriendo = false; }
    estado('');
    ui.grabar.classList.add('rojo'); ui.grabarTxt.textContent = tr('Parar');
    ui.crono.hidden = ui.nivel.hidden = false; ui.fallo.hidden = true;
    medir(cap.flujo);
    metro = conMetro() ? metronomo() : null;
    const tic = () => {
      if (!cap) return;
      const falta = metro ? metro.uno - ctx.currentTime : 0;
      ui.crono.classList.toggle('entrada', falta > 0);
      ui.crono.textContent = falta > 0 ? Math.min(metro.pulsos, metro.pulsos + 1 - Math.ceil(falta / metro.pulso)) + ' / ' + metro.pulsos : G.mmss(cap.segundos()) + ' / ' + G.mmss(maximo());
    };
    tic(); reloj = setInterval(tic, metro ? 60 : 250);
    M.despierto(true);
  }
  // clics hasta el final del minuto, ya apuntados: no dependen de que la página vaya fina
  let metro = null;
  function metronomo() {
    const ctx = M.ctx(), g = ctx.createGain(), c = { tipo: op.tipo, bpm: op.bpm }, m = Cuadrar.medidas(c), t0 = ctx.currentTime + 0.2;
    g.connect(M.salida);
    for (let i = 0; i * m.pulso < maximo() + m.compas; i++) {
      const o = ctx.createOscillator(), e = ctx.createGain(), t = t0 + i * m.pulso, uno = i % m.pulsos === 0;
      o.frequency.value = uno ? 5200 : 4000;
      e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(uno ? 0.5 : 0.3, t + 0.002); e.gain.exponentialRampToValueAtTime(0.0005, t + 0.045);
      o.connect(e); e.connect(g); o.start(t); o.stop(t + 0.05);
    }
    return Object.assign(c, m, { uno: t0 + m.compas, parar() { g.disconnect(); } });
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
    ui.grabar.classList.remove('rojo'); ui.grabarTxt.textContent = textoGrabar(); ui.crono.hidden = ui.nivel.hidden = true;
    M.despierto(false);
    const m = metro; metro = null; if (m) m.parar();
    const t = await c.parar();
    if (t.mic.length < 0.5 * t.sr) { estado(tr('La grabación es demasiado corta.')); return; }
    let compas = null;
    if (m) {      // fuera el compás de entrada, menos un pulso por si la melodía empieza antes del uno
      const uno = m.uno - t.inicio + (t.latencia || 0), quita = Math.max(0, Math.round((uno - m.pulso * 1.2) * t.sr));
      if (t.mic.length - quita < 0.5 * t.sr) { estado(tr('La grabación es demasiado corta.')); return; }
      t.mic = t.mic.slice(quita);
      compas = { tipo: m.tipo, bpm: m.bpm, uno: uno - quita / t.sr, si: true };
    }
    const nombre = tr(deAcordes() ? 'Guitarra' : 'Tarareo') + ' ' + new Date().toLocaleString(window.I18N ? I18N.lang : 'es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const id = G.biblioteca.guardar({ nombre, pcm: t.mic, sr: t.sr, datos: compas ? { compasNotas: compas, bpm: compas.bpm } : null }).catch(e => { console.warn(e); M.aviso(tr(deAcordes() ? 'No queda sitio para guardar la grabación en Mis grabaciones.' : 'No queda sitio para guardar el tarareo en Mis grabaciones.')); return null; });
    abrir(t.mic, t.sr, nombre, id, null, compas);
  }

  // ---------- analizar ----------
  // id: el de Mis grabaciones (o la promesa de tenerlo); hecho: lo que se apuntó con ella la última vez; compas: el del metrónomo
  async function abrir(pcm, sr, nombre, id, hecho, compas) {
    const yo = ++trabajo;
    callar();
    const max = maximo() * sr;
    if (pcm.length > max) { pcm = pcm.slice(0, max); M.aviso(tr(deAcordes() ? 'Solo se usan los cinco primeros minutos' : 'Solo se usa el primer minuto')); }
    ui.res.hidden = ui.fallo.hidden = true;
    if (deAcordes()) { cosa = null; P.acordes.abrir({ pcm, sr, nombre, id }, hecho); return; }
    P.acordes.cerrar();
    estado(tr('Buscando las notas…'));
    let r;
    if (hecho && hecho.notas && hecho.notas.length) r = Object.assign({}, hecho);
    else try { r = await Melodia.analizar(pcm, sr, { progreso: x => { if (yo === trabajo) estado(tr('Buscando las notas…') + ' ' + Math.round(x * 100) + ' %'); } }); }
    catch (e) { console.error(e); if (yo === trabajo) estado(tr('No se han podido sacar las notas.')); return; }
    if (yo !== trabajo) return;
    if (!r.notas.length) {
      fallo({ pcm, sr }, 'No se oye ninguna nota clara. Prueba más cerca del micrófono y sin música de fondo.');
      return;
    }
    const c = cosa = { notas: r.notas, desvio: r.desvio, linea: r.linea, paso: r.paso, inicio: r.inicio, seg: r.seg, pcm, sr, nombre, id: null, compas: compas ? Object.assign({}, compas, hecho && hecho.compas) : null }; buf = null;
    elegida = elegido = -1; atras = []; tono = null; cambios = {};
    if (c.compas && !hecho) { c.compas.uno += Cuadrar.fase(c.notas, c.compas); if (c.compas.si) c.notas = Cuadrar.notas(c.notas, c.compas); }
    if (hecho && r.tono !== undefined) {
      c.tocada = true;
      tono = r.tono; cambios = r.cambios || {};
      op.zona = ui.zona.value = r.zona; op.cejilla = r.cejilla; ui.cejilla.value = r.cejilla; op.estilo = r.estilo; op.afin = ui.afin.value = r.afin || '';
    }
    Promise.resolve(id).then(x => { c.id = x || null; if (c === cosa) { if (c.tocada) apuntar(); pintarGuardado(); } });
    estado('');
    ui.res.hidden = false;
    ui.nombre.textContent = nombre;
    ui.caja.scrollLeft = 0;
    pintar();
  }

  // no ha salido nada: se dice por qué y se deja oír lo que se grabó
  function fallo(audio, texto) {
    const pico = picoDe(audio.pcm);
    estado(tr(pico < SORDO ? MUDO : texto));
    fallida = audio; ui.fallo.hidden = false;
    ui.db.textContent = tr('Volumen recogido') + ': ' + Math.round(20 * Math.log10(pico + 1e-5)) + ' dB';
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

  // ---------- corregir ----------
  function editar(que) {
    if (!cosa) return;
    const L = cosa.notas, n = L[elegida];
    if (que === 'deshace') {
      if (!atras.length) return;
      const a = atras.pop(); callar(); cosa.notas = a.notas; elegida = a.elegida; pintar(); apuntar(); return;
    }
    if (!n) return;
    const sig = L[elegida + 1], N = L.map(x => Object.assign({}, x));
    if (que === 'sube' || que === 'baja') {
      const m = n.m + (que === 'sube' ? 1 : -1);
      if (m < 28 || m > 96) return;
      N[elegida].m = m;
    } else if (que === 'parte') {
      if (n.d < 0.12) return;
      N.splice(elegida, 1, { t: n.t, d: n.d / 2 - (n.r ? 0 : 0.02), m: n.m }, { t: n.t + n.d / 2, d: n.d / 2, m: n.m });
    } else if (que === 'une') {
      if (!sig) return;
      N.splice(elegida, 2, { t: n.t, d: sig.t + sig.d - n.t, m: n.d >= sig.d ? n.m : sig.m });
    } else if (que === 'borra') {
      if (L.length < 2) return;
      N.splice(elegida, 1);
    }
    callar();
    atras.push({ notas: L, elegida }); if (atras.length > 50) atras.shift();
    cosa.notas = N;
    elegida = Math.min(elegida, N.length - 1);
    pintar(); apuntar();
    if (que !== 'borra') notaSola(elegida);
  }
  function cuadrar(si) {
    const c = cosa; if (!c || !c.compas) return;
    callar(); atras = [];                                  // deshacer no mezcla lo cuadrado con lo libre
    c.compas.si = si; cambios = {}; elegido = -1;
    c.notas = si ? Cuadrar.notas(c.notas, c.compas) : c.notas.map(n => (n.r ? { t: n.r[0], d: n.r[1], m: n.m } : n));
    pintar(); apuntar();
  }
  function marcar(mover) {
    const n = cosa.notas[elegida];
    ui.caja.querySelectorAll('.nt-nota').forEach((g, i) => g.classList.toggle('elegida', i === elegida));
    ui.elegida.textContent = n ? tr('Nota elegida') + ': ' + M.notas.clase(n.m % 12) : tr('Toca una nota para corregirla.');
    ui.editar.querySelectorAll('[data-e]').forEach(b => {
      const q = b.dataset.e;
      b.disabled = q === 'deshace' ? !atras.length : !n || (q === 'une' && !cosa.notas[elegida + 1]) || (q === 'parte' && n.d < 0.12) || (q === 'borra' && cosa.notas.length < 2);
    });
    if (mover && n) ui.caja.scrollLeft = IZQ + (n.t - cosa.t0) * PX - ui.caja.clientWidth * 0.4;
  }

  // ---------- acordes y tonos ----------
  const clave = a => '@' + a.t.toFixed(3);
  const nombreAc = a => Posturas.nombre(a.pc - op.cejilla, a.q);     // como se toca, con la cejilla puesta
  const elTono = () => tonos.find(t => tono && t.pc === tono.pc && t.menor === tono.menor) || tonos[0];
  const nombreTono = (pc, menor) => Posturas.nombre(pc, menor ? 'm' : '');
  const enCompas = () => (cosa.compas && cosa.compas.si ? Object.assign({ uno: cosa.compas.uno }, Cuadrar.medidas(cosa.compas)) : null);
  const cuerdas = () => Tablatura.afinacion(op.afin), aire = () => cuerdas().slice().reverse();
  const postura = a => Posturas.de(a.pc - op.cejilla, a.q, aire());
  function armonizar() {
    tonos = Armonizar.tonos(cosa.notas);
    acordes = op.estilo === 'no' ? [] : Armonizar.acordes(cosa.notas, elTono(), op.estilo, enCompas()).map(a => Object.assign(a, cambios[op.estilo + clave(a)]));
    if (elegido >= acordes.length) elegido = -1;
  }
  function pintarArmonia() {
    const t = elTono(), caben = tonos.filter(x => x.cabe);
    ui.estilo.querySelectorAll('[data-a]').forEach(b => { const si = b.dataset.a === op.estilo; b.classList.toggle('primario', si); b.setAttribute('aria-pressed', si); });
    ui.zonaAc.hidden = !acordes.length;
    ui.ayudaAc.textContent = tr('Toca un acorde para oírlo o cambiarlo por otro.') + (op.cejilla ? ' ' + tr('Los acordes están escritos como se tocan con la cejilla puesta.') : '');
    ui.rueda.innerHTML = acordes.map((a, i) => `<li><button type="button" data-ac="${i}" class="nt-ac${i === elegido ? ' elegida' : ''}" aria-pressed="${i === elegido}"><b>${nombreAc(a)}</b>${Posturas.dibujo(postura(a))}</button></li>`).join('');
    const a = acordes[elegido];
    ui.opciones.hidden = !a;
    if (a) ui.opciones.innerHTML = Armonizar.opciones(t).map(b => `<button type="button" class="boton${b.pc === a.pc && b.q === a.q ? ' primario' : ''}" data-pc="${b.pc}" data-q="${b.q}" translate="no">${nombreAc(b)}</button>`).join('');
    ui.tonos.innerHTML = (caben.length ? tr('Encaja en') + ': <b translate="no">' + caben.map(x => nombreTono(x.pc, x.menor)).join(' · ') + '</b>'
      : tr('Ningún tono tiene todas las notas: puede haber alguna mal detectada.')) + '<br>' + tr('Acordes sacados en') + ': <b translate="no">' + nombreTono(t.pc, t.menor) + '</b>';
    Quintas.pintar(ui.quintas, {
      etiqueta: tr('Círculo de quintas'), nombre: nombreTono,
      clase: (pc, menor) => (tonos.find(x => x.pc === pc && x.menor === menor).cabe ? 'cabe ' : '') + (t.pc === pc && t.menor === menor ? 'elegido' : ''),
      alPulsar: (pc, menor) => { tono = { pc, menor }; cambios = {}; elegido = -1; callar(); pintar(); apuntar(); sonarAcorde({ pc, q: menor ? 'm' : '' }); }
    });
  }
  function elegirAcorde(i) {
    elegido = i; pintar();
    sonarAcorde(acordes[i]);
  }
  function rasguear(a, o) {
    Posturas.midis(postura(a), op.cejilla, aire()).forEach((m, i) => Nylon.pulsar(m + cosa.desvio, { t: o.t + i * 0.022, vol: o.vol, dur: o.dur, destino: o.destino }));
  }
  async function sonarAcorde(a) {
    if (!a) return;
    const ctx = M.ctx();
    if (son) callar();
    await Nylon.cargar().catch(() => {});
    rasguear(a, { t: ctx.currentTime + 0.02, vol: 0.32, dur: 2 });
  }

  // ---------- dibujar ----------
  function pintar() {
    if (!cosa) return;
    armonizar();
    const ms = cosa.notas.map(n => n.m), o = { cejilla: op.cejilla, zona: op.zona, afinacion: cuerdas() }, barra = enCompas();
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
    ui.cuadrarFila.hidden = !cosa.compas;
    if (cosa.compas) { ui.cuadrar.checked = cosa.compas.si; ui.compas.textContent = cosa.compas.tipo + ' · ' + cosa.compas.bpm; }
    if (barra) for (let t = barra.uno + Math.ceil((t0 - barra.uno) / barra.compas) * barra.compas; X(t) < ancho; t += barra.compas) s += `<path class="nt-barra" d="M${(X(t) - 5).toFixed(1)} 0V${ALTO_VOZ}M${(X(t) - 5).toFixed(1)} ${yT}v${CUERDA * 5}"/>`;
    cosa.notas.forEach((n, i) => {
      const x = X(n.t), w = Math.max(8, n.d * PX - 2), p = tab && tab[i];
      s += `<g class="nt-nota" data-i="${i}"><rect class="nt-toque" x="${x - 4}" y="0" width="${Math.max(24, w + 6)}" height="${ALTO_VOZ}"/><rect class="nt-toque" x="${x - 4}" y="${yT - 14}" width="${Math.max(24, w + 6)}" height="${alto - yT + 14}"/>`
        + `<rect class="nt-bloque" x="${x}" y="${Y(n.m) - grueso / 2}" width="${w}" height="${grueso}" rx="4"/>`
        + `<text class="nt-letra" x="${x}" y="${Y(n.m) + grueso / 2 + 14}">${M.notas.clase(n.m % 12)}</text>`
        + (p ? `<rect class="nt-hueco" x="${x - 1}" y="${yT + p.c * CUERDA - 9}" width="${p.f > 9 ? 21 : 12}" height="18"/><text class="nt-traste" x="${x}" y="${yT + p.c * CUERDA + 6}">${p.f}</text>` : '') + '</g>';
    });
    acordes.forEach((a, i) => {
      const x = X(a.t), w = nombreAc(a).length * 10 + 12;
      s += `<g class="nt-acorde${i === elegido ? ' elegida' : ''}" data-ac="${i}"><rect x="${x - 4}" y="${ALTO_VOZ + 2}" width="${w}" height="26" rx="7"/><text x="${x + 2}" y="${ALTO_VOZ + 20}">${nombreAc(a)}</text></g>`;
    });
    let d = '', sigue = false;
    for (let i = 0; i < cosa.linea.length; i += 3) {
      const m = cosa.linea[i], t = cosa.inicio + i * cosa.paso;
      if (!m || t < t0 || m > alta + 1 || m < baja) { sigue = false; continue; }
      d += (sigue ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(m - cosa.desvio).toFixed(1); sigue = true;
    }
    s += `<path class="nt-voz" d="${d}"/>`;
    s += `<g class="nt-nombres"><rect class="nt-hueco" x="0" y="${yT - 12}" width="${IZQ - 4}" height="${alto}"/>`;
    cuerdas().forEach((a, c) => { s += `<text x="2" y="${yT + c * CUERDA + 5}">${M.notas.clase(a % 12)}</text>`; });
    s += `</g><path class="nt-cabeza" d="M0 0V${alto}" hidden/></svg>`;
    ui.caja.innerHTML = s;
    ui.caja.setAttribute('aria-label', tr('Notas y tablatura') + ': ' + cosa.notas.map(n => M.notas.clase(n.m % 12)).join(' '));
    ui.nombres = ui.caja.querySelector('.nt-nombres'); ui.cabeza = ui.caja.querySelector('.nt-cabeza');
    ui.caja.onscroll = () => ui.nombres.setAttribute('transform', 'translate(' + ui.caja.scrollLeft + ' 0)');
    ui.caja.onscroll();
    marcar(); pintarArmonia(); pintarGuardado();
  }

  // ---------- guardar y llevar ----------
  // Con la grabación se guarda lo corregido (no lo detectado sin tocar: eso se vuelve a sacar igual).
  let espera = 0;
  function apuntar() {
    const c = cosa; if (!c) return;
    c.tocada = true;
    clearTimeout(espera);
    if (c.id && G.biblioteca.anotar) espera = setTimeout(() => guardarNotas(c), 400);
  }
  function guardarNotas(c) {
    clearTimeout(espera);
    return G.biblioteca.anotar(c.id, { notas: { v: 1, notas: c.notas, desvio: c.desvio, linea: c.linea.map(x => Math.round(x * 100) / 100), paso: c.paso, inicio: c.inicio, seg: c.seg,
      tono, cambios, zona: op.zona, cejilla: op.cejilla, estilo: op.estilo, afin: op.afin, compas: c.compas } }).catch(e => { console.warn(e); M.aviso(tr('No se han podido guardar los cambios.')); });
  }
  function pintarGuardado() {
    const si = !!cosa.id;
    ui.guardado.textContent = tr(si ? 'Lo que corrijas se guarda solo con la grabación, en Mis grabaciones.' : 'Este audio no está en Mis grabaciones: si lo guardas, también se guarda lo que corrijas.');
    ui.llevar.querySelector('[data-l=guardar]').hidden = si || !G;
    ui.llevar.querySelectorAll('[data-l=directo],[data-l=copiar],[data-l=texto]').forEach(b => { b.disabled = !tab; });
  }
  const archivo = () => cosa.nombre.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'notas';
  // nombre(a): cómo se escribe cada acorde (con la cejilla puesta, o el de verdad)
  const escrita = (ancho, nombre) => Tablatura.texto(cosa.notas, tab, { ancho, compas: enCompas(), nombres: Tablatura.letras(cuerdas()), acordes: acordes.map(a => ({ t: a.t, nombre: nombre(a) })) });
  const nombreAfin = () => tr(Tablatura.AFINACIONES.find(a => a[0] === op.afin)[1]);
  const conTitulo = () => cosa.nombre + (enCompas() ? '\n' + cosa.compas.tipo + ' · ' + cosa.compas.bpm + ' BPM' : '') + (op.afin ? '\n' + tr('Afinación') + ': ' + nombreAfin() : '') + (op.cejilla ? '\n' + tr('Cejilla') + ': ' + op.cejilla : '') + '\n\n' + escrita(60, nombreAc) + '\n';
  const LLEVAR = {
    async guardar() {
      const c = cosa;
      try { c.id = await G.biblioteca.guardar({ nombre: c.nombre, pcm: c.pcm, sr: c.sr, datos: c.compas ? { compasNotas: c.compas, bpm: c.compas.bpm } : null }); } catch (e) { console.warn(e); M.aviso(tr('No queda sitio para guardar el tarareo en Mis grabaciones.')); return; }
      if (c !== cosa) return;
      if (G.biblioteca.anotar) await guardarNotas(c);
      if (c === cosa) pintarGuardado();
    },
    async copiar() {
      try { await navigator.clipboard.writeText(conTitulo()); M.aviso(tr('Tablatura copiada')); } catch (e) { M.aviso(tr('No se pudo copiar')); }
    },
    texto() { G.compartir(new Blob([conTitulo()], { type: 'text/plain' }), archivo() + '.txt'); },
    midi() {
      // a compás: la primera barra del MIDI es la de verdad
      const k = enCompas(), uno = cosa.notas[0].t, t0 = k ? k.uno + Math.floor((uno - k.uno) / k.compas + 1e-6) * k.compas : uno, fin = cosa.notas[cosa.notas.length - 1];
      const pistas = [{ nombre: tr('Melodía'), programa: 24, notas: cosa.notas.map(n => ({ t: n.t - t0, d: n.d, m: n.m + 12 * oct })) }];
      if (acordes.length) pistas.push({ nombre: tr('Acordes'), programa: 24, notas: acordes.flatMap((a, i) => {
        const hasta = acordes[i + 1] ? acordes[i + 1].t : fin.t + fin.d;
        return Posturas.midis(postura(a), op.cejilla, aire()).map(m => ({ t: Math.max(0, a.t - t0), d: Math.max(0.1, hasta - a.t), m, v: 60 }));
      }) });
      M.descargar(MidiArchivo.crear({ nombre: cosa.nombre, pistas, bpm: k ? cosa.compas.bpm * (k.partes === 6 ? 1.5 : 1) : 0, compas: k ? cosa.compas.tipo.split('/').map(Number) : null }), archivo() + '.mid');
    },
    // una canción nueva de Directo; si se vuelve a enviar la misma grabación, se pone al día
    async directo() {
      const c = cosa, t = elTono(), fin = c.notas[c.notas.length - 1];
      const cancion = { id: 'notas-' + (c.id || Date.now().toString(36)), titulo: c.nombre, tonica: t.pc, menor: t.menor, capo: op.cejilla, formas: !!op.cejilla, afinacion: op.afin, ...(enCompas() ? { bpm: c.compas.bpm, compas: c.compas.tipo } : {}),
        duracion: Math.max(1, Math.round(fin.t + fin.d - c.notas[0].t)), cifrado: escrita(32, a => Posturas.nombre(a.pc, a.q)), creada: Date.now(), cambiada: Date.now() };
      Enlaces.abrir('directo', {}, 'd=' + await Enlaces.empaquetar({ app: 'directo', version: 1, canciones: [cancion] }));
    },
    otra() {
      const c = cosa;
      if (c.tocada && !confirm(tr('Se pierde lo que has corregido. ¿Volver a detectar las notas?'))) return;
      clearTimeout(espera);
      if (c.id && G.biblioteca.anotar) G.biblioteca.anotar(c.id, { notas: null }).catch(() => {});
      abrir(c.pcm, c.sr, c.nombre, c.id, null, c.compas && Object.assign({}, c.compas, { si: true }));
    }
  };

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
    const gv = ctx.createGain(), gg = ctx.createGain(), ga = ctx.createGain(), src = ctx.createBufferSource();
    gv.gain.value = op.voz; gg.gain.value = op.guitarra; ga.gain.value = op.acordes;
    gv.connect(M.salida); gg.connect(M.salida); ga.connect(M.salida);
    const t = ctx.currentTime + 0.12, fin = c.notas[c.notas.length - 1];
    src.buffer = buf; src.connect(gv); src.start(t, c.t0);
    c.notas.forEach(n => Nylon.pulsar(altura(n), { t: t + n.t - c.t0, dur: Math.max(0.4, n.d + 0.35), vol: 0.7, destino: gg }));
    // cada acorde al entrar, y otra vez con una nota si dura mucho
    acordes.forEach((a, i) => {
      const hasta = acordes[i + 1] ? acordes[i + 1].t : fin.t + fin.d + 0.4, golpes = [a.t];
      c.notas.forEach(n => { if (n.t < hasta - 0.4 && n.t - golpes[golpes.length - 1] > 1.6) golpes.push(n.t); });
      golpes.forEach((g, j) => rasguear(a, { t: t + g - c.t0, vol: j ? 0.22 : 0.32, dur: Math.min(3.2, (golpes[j + 1] || hasta) - g + 0.3), destino: ga }));
    });
    son = { gv, gg, ga, src, t, dura: fin.t + fin.d + 0.5 - c.t0 };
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
    [s.gv, s.gg, s.ga].forEach(g => { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); });
    setTimeout(() => { try { s.src.stop(); } catch (e) {} s.gv.disconnect(); s.gg.disconnect(); s.ga.disconnect(); }, 150);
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
    resumen: 'Tararea una melodía y sale en notas, en tablatura de guitarra y con acordes que le van bien. O graba una guitarra y salen sus acordes.',
    crear
  });
})();
