/*
 * notas-acordes.js — Practica: «Pasar a notas» cuando lo grabado es una guitarra con acordes (nivel 3).
 *
 * La detección es de acordes-audio.js (común). Aquí: la lista de acordes con su momento, oírla junto a la grabación, corregirla,
 * los tonos en los que encaja y llevársela (Directo, texto, MIDI). Grabar y elegir el audio es de notas.js, que llama a abrir().
 * Los nombres y posturas se escriben como se tocan, contando la cejilla; el círculo y Directo llevan los de verdad.
 *
 * Practica.acordes = {crear(caja, util), abrir(audio, hecho), callar(), cerrar()}
 *   util  {sonido(pcm, sr), estado(texto), fallo(audio), op, guardarOp()}  de notas.js;  audio = {pcm, sr, nombre, id}
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica, G = window.Grabacion;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);
  let ui = {}, U = null, op = null;
  let cosa = null, tonos = [], tono = null, elegido = -1, atras = [], son = null, buf = null, trabajo = 0, pidiendo = 0;

  function crear(caja, util) {
    U = util; op = util.op;
    caja.innerHTML = `
    <p class="titulo-cancion" data-u="nombre" dir="auto" translate="no"></p>
    <p class="nota" data-u="cuantos"></p>
    <ol class="nt-tiempo" data-u="tiempo" translate="no"></ol>
    <p class="nota">Cada acorde, con el momento en que entra. Toca uno para oírlo o corregirlo.</p>
    <div class="nt-editar" data-u="editar" hidden>
      <div class="nt-ajustes">
        <label><span>Acorde</span><select data-u="pc" translate="no"></select></label>
        <label><span>Tipo</span><select data-u="q"><option value="">Mayor</option><option value="m">Menor</option><option value="7">Séptima</option><option value="m7">Menor séptima</option></select></label>
      </div>
      <label class="nt-si"><input type="checkbox" data-u="todos"> <span>Cambiar también los demás iguales</span></label>
      <div class="fila-botones">
        <button type="button" class="boton" data-e="desde">▶ <span>Oír desde aquí</span></button>
        <button type="button" class="boton" data-e="parte">✂ <span>Partir en dos</span></button>
        <button type="button" class="boton" data-e="une">⊔ <span>Unir con el siguiente</span></button>
        <button type="button" class="boton" data-e="deshace">↶ <span>Deshacer</span></button>
      </div>
    </div>
    <div class="grabar-fila"><button type="button" class="boton primario grande" data-u="oir"></button></div>
    <div class="nt-volumenes">
      <label><span>Tu grabación</span><input type="range" data-u="voz" min="0" max="1" step="0.05"></label>
      <label><span>Acordes</span><input type="range" data-u="guitarra" min="0" max="1" step="0.05"></label>
    </div>
    <h3 class="sub">Cómo se tocan</h3>
    <div class="nt-ajustes"><label><span>Cejilla</span><select data-u="cejilla"></select></label></div>
    <ol class="nt-rueda" data-u="rueda" translate="no"></ol>
    <p class="nota" data-u="ayuda" hidden>Los acordes están escritos como se tocan con la cejilla puesta.</p>
    <h3 class="sub">Tonos en los que encaja</h3>
    <p class="nota" data-u="tonos"></p>
    <div class="nt-quintas" data-u="quintas"></div>
    <h3 class="sub">Guardar y llevar</h3>
    <p class="nota" data-u="guardado"></p>
    <div class="fila-botones" data-u="llevar">
      <button type="button" class="boton" data-l="guardar">Guardar en Mis grabaciones</button>
      <button type="button" class="boton" data-l="directo">Enviar a Directo</button>
      <button type="button" class="boton" data-l="copiar">Copiar los acordes</button>
      <button type="button" class="boton" data-l="midi">Archivo MIDI</button>
      <button type="button" class="boton" data-l="otra">Volver a detectar los acordes</button>
    </div>`;
    ui = { caja };
    caja.querySelectorAll('[data-u]').forEach(e => { ui[e.dataset.u] = e; });
    ui.cejilla.innerHTML = '<option value="0">' + tr('Sin cejilla') + '</option>' + [1, 2, 3, 4, 5, 6, 7].map(n => `<option value="${n}" translate="no">${n}</option>`).join('');
    ui.voz.value = op.voz; ui.guitarra.value = op.acordes;
    const vol = (e, k, g) => e.addEventListener('input', () => { op[k] = +e.value; U.guardarOp(); if (son) son[g].gain.setTargetAtTime(op[k], M.ctx().currentTime, 0.03); });
    vol(ui.voz, 'voz', 'gv'); vol(ui.guitarra, 'acordes', 'ga');
    ui.cejilla.addEventListener('change', () => { cosa.cejilla = +ui.cejilla.value; callar(); pintar(); apuntar(); });
    ui.oir.addEventListener('click', () => (son ? callar() : tocar(0)));
    ui.tiempo.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) { elegido = +b.dataset.i; pintar(); sonar(cosa.lista[elegido]); } });
    ui.rueda.addEventListener('click', e => { const b = e.target.closest('[data-pc]'); if (b) sonar({ pc: +b.dataset.pc, q: b.dataset.q }); });
    ui.pc.addEventListener('change', poner); ui.q.addEventListener('change', poner);
    ui.editar.addEventListener('click', e => { const b = e.target.closest('[data-e]'); if (b) editar(b.dataset.e); });
    ui.llevar.addEventListener('click', e => { const b = e.target.closest('[data-l]'); if (b && cosa) LLEVAR[b.dataset.l](); });
    M.on('sonando', si => { if (si) callar(); });
    M.on('notacion', pintar);
    addEventListener('pagehide', callar);
    botonOir();
  }
  function botonOir() { ui.oir.textContent = son ? '⏹ ' + tr('Parar') : '▶ ' + tr('Oír todo junto'); }

  // ---------- analizar ----------
  async function abrir(audio, hecho) {
    const yo = ++trabajo;
    callar(); ui.caja.hidden = true; cosa = null;
    U.estado(tr('Buscando los acordes…'));
    let r;
    if (hecho && hecho.lista && hecho.lista.length) r = hecho;
    else try {
      const a = await AcordesAudio.analizar(audio.pcm, audio.sr, { progreso: x => { if (yo === trabajo) U.estado(tr('Buscando los acordes…') + ' ' + Math.round(x * 100) + ' %'); } });
      r = { lista: a.acordes, desvio: a.desvio };
    } catch (e) { console.error(e); if (yo === trabajo) U.estado(tr('No se han podido sacar los acordes.')); return; }
    if (yo !== trabajo) return;
    if (!r.lista.length) { U.fallo(audio, 'No se oye ningún acorde claro. Prueba más cerca del micrófono y solo con la guitarra.'); return; }
    const c = cosa = { pcm: audio.pcm, sr: audio.sr, nombre: audio.nombre, id: null, lista: r.lista.map(a => Object.assign({}, a)), desvio: r.desvio, cejilla: r.cejilla || 0, tocada: r === hecho };
    buf = null; elegido = -1; atras = []; tono = r.tono || null;
    ui.cejilla.value = c.cejilla; ui.todos.checked = false;
    Promise.resolve(audio.id).then(x => { c.id = x || null; if (c === cosa) { if (c.tocada) apuntar(); pintarGuardado(); } });
    U.estado(''); ui.caja.hidden = false; ui.tiempo.scrollTop = 0;
    pintar();
  }
  function cerrar() { trabajo++; callar(); cosa = null; ui.caja.hidden = true; }

  // ---------- corregir ----------
  function cambiar(lista, i) { callar(); atras.push({ lista: cosa.lista, elegido }); if (atras.length > 50) atras.shift(); cosa.lista = lista; elegido = i; pintar(); apuntar(); }
  function poner() {
    const a = cosa.lista[elegido]; if (!a) return;
    const pc = +ui.pc.value, q = ui.q.value, todos = ui.todos.checked;
    cambiar(cosa.lista.map((b, i) => (i === elegido || (todos && b.pc === a.pc && b.q === a.q) ? Object.assign({}, b, { pc, q }) : b)), elegido);
    sonar({ pc, q });
  }
  function editar(que) {
    const L = cosa.lista, a = L[elegido], s = L[elegido + 1], N = L.slice();
    if (que === 'deshace') { const x = atras.pop(); if (x) { callar(); cosa.lista = x.lista; elegido = x.elegido; pintar(); apuntar(); } return; }
    if (!a) return;
    if (que === 'desde') { callar(); tocar(a.t); return; }
    if (que === 'parte') N.splice(elegido, 1, Object.assign({}, a, { d: a.d / 2 }), Object.assign({}, a, { t: a.t + a.d / 2, d: a.d / 2 }));
    else if (s) N.splice(elegido, 2, Object.assign({}, a, { d: s.t + s.d - a.t })); else return;
    cambiar(N, elegido);
  }

  // ---------- dibujar ----------
  const nombre = a => Posturas.nombre(a.pc - cosa.cejilla, a.q);
  const nombreTono = (pc, menor) => Posturas.nombre(pc, menor ? 'm' : '');
  const postura = a => Posturas.de(a.pc - cosa.cejilla, a.q);
  const elTono = () => tonos.find(t => tono && t.pc === tono.pc && t.menor === tono.menor) || tonos[0];
  // los tonos, con las notas de cada acorde (la tónica pesa más, y la última es la del final)
  const INT = { '': [4, 7, 0], m: [3, 7, 0], 7: [4, 7, 10, 0], m7: [3, 7, 10, 0] };
  const notasDe = L => L.flatMap(a => INT[a.q].map(i => ({ t: a.t, d: Math.min(1.5, a.d) * (i ? 0.6 : 1), m: 48 + a.pc + i })));
  function pintar() {
    if (!cosa) return;
    const L = cosa.lista, a = L[elegido];
    tonos = Armonizar.tonos(notasDe(L));
    ui.nombre.textContent = cosa.nombre;
    ui.cuantos.textContent = tr('Acordes encontrados') + ': ' + L.length;
    ui.tiempo.innerHTML = L.map((b, i) => `<li><button type="button" data-i="${i}" class="${i === elegido ? 'elegida' : ''}" aria-pressed="${i === elegido}"><b>${nombre(b)}</b><small>${G.mmss(b.t)}</small></button></li>`).join('');
    ui.editar.hidden = !a;
    if (a) {
      ui.pc.innerHTML = Array.from({ length: 12 }, (_, i) => { const pc = (i + cosa.cejilla) % 12; return `<option value="${pc}"${pc === a.pc ? ' selected' : ''}>${Posturas.nombre(i, '')}</option>`; }).join('');
      ui.q.value = a.q;
      ui.editar.querySelector('[data-e=une]').disabled = !L[elegido + 1];
      ui.editar.querySelector('[data-e=parte]').disabled = a.d < 0.4;
      ui.editar.querySelector('[data-e=deshace]').disabled = !atras.length;
    }
    const suma = new Map();
    L.forEach(b => { const k = b.pc + '|' + b.q, x = suma.get(k) || { pc: b.pc, q: b.q, d: 0 }; x.d += b.d; suma.set(k, x); });
    ui.rueda.innerHTML = [...suma.values()].sort((x, y) => y.d - x.d).map(b => `<li><button type="button" class="nt-ac" data-pc="${b.pc}" data-q="${b.q}"><b>${nombre(b)}</b>${Posturas.dibujo(postura(b))}</button></li>`).join('');
    ui.ayuda.hidden = !cosa.cejilla;
    const t = elTono(), caben = tonos.filter(x => x.cabe);
    ui.tonos.innerHTML = tr('Tono más probable') + ': <b translate="no">' + nombreTono(t.pc, t.menor) + '</b>' + (caben.length ? '<br>' + tr('Encaja en') + ': <b translate="no">' + caben.map(x => nombreTono(x.pc, x.menor)).join(' · ') + '</b>' : '');
    Quintas.pintar(ui.quintas, {
      etiqueta: tr('Círculo de quintas'), nombre: nombreTono,
      clase: (pc, menor) => (tonos.find(x => x.pc === pc && x.menor === menor).cabe ? 'cabe ' : '') + (t.pc === pc && t.menor === menor ? 'elegido' : ''),
      alPulsar: (pc, menor) => { tono = { pc, menor }; pintar(); apuntar(); sonar({ pc, q: menor ? 'm' : '' }); }
    });
    pintarGuardado();
  }

  // ---------- guardar y llevar ----------
  let espera = 0;
  function apuntar() {
    const c = cosa; if (!c) return;
    c.tocada = true; clearTimeout(espera);
    if (c.id) espera = setTimeout(() => guardar(c), 400);
  }
  function guardar(c) {
    clearTimeout(espera);
    return G.biblioteca.anotar(c.id, { acordes: { v: 1, lista: c.lista, desvio: c.desvio, cejilla: c.cejilla, tono } }).catch(e => { console.warn(e); M.aviso(tr('No se han podido guardar los cambios.')); });
  }
  function pintarGuardado() {
    ui.guardado.textContent = tr(cosa.id ? 'Lo que corrijas se guarda solo con la grabación, en Mis grabaciones.' : 'Este audio no está en Mis grabaciones: si lo guardas, también se guarda lo que corrijas.');
    ui.llevar.querySelector('[data-l=guardar]').hidden = !!cosa.id;
  }
  function escritos(comoSeLlama) {      // cuatro por renglón; los repetidos seguidos, una vez
    const v = cosa.lista.filter((a, i, L) => !i || L[i - 1].pc !== a.pc || L[i - 1].q !== a.q).map(comoSeLlama), r = [];
    for (let i = 0; i < v.length; i += 4) r.push(v.slice(i, i + 4).map(x => x.padEnd(8)).join('').trimEnd());
    return r.join('\n');
  }
  const LLEVAR = {
    async guardar() {
      const c = cosa;
      try { c.id = await G.biblioteca.guardar({ nombre: c.nombre, pcm: c.pcm, sr: c.sr }); } catch (e) { console.warn(e); M.aviso(tr('No queda sitio para guardar la grabación en Mis grabaciones.')); return; }
      await guardar(c);
      if (c === cosa) pintarGuardado();
    },
    async copiar() {
      const t = cosa.nombre + (cosa.cejilla ? '\n' + tr('Cejilla') + ': ' + cosa.cejilla : '') + '\n\n' + escritos(nombre) + '\n';
      try { await navigator.clipboard.writeText(t); M.aviso(tr('Acordes copiados')); } catch (e) { M.aviso(tr('No se pudo copiar')); }
    },
    midi() {
      const t0 = cosa.lista[0].t;
      M.descargar(MidiArchivo.crear({ nombre: cosa.nombre, pistas: [{ nombre: tr('Acordes'), programa: 24, notas: cosa.lista.flatMap(a => Posturas.midis(postura(a), cosa.cejilla).map(m => ({ t: a.t - t0, d: a.d, m, v: 70 }))) }] }), (cosa.nombre.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'acordes') + '.mid');
    },
    // si se vuelve a enviar la misma grabación, la canción se pone al día
    async directo() {
      const c = cosa, t = elTono(), u = c.lista[c.lista.length - 1];
      const cancion = { id: 'acordes-' + (c.id || Date.now().toString(36)), titulo: c.nombre, tonica: t.pc, menor: t.menor, capo: c.cejilla, formas: !!c.cejilla, duracion: Math.max(1, Math.round(u.t + u.d - c.lista[0].t)),
        cifrado: escritos(a => Posturas.nombre(a.pc, a.q)), creada: Date.now(), cambiada: Date.now() };
      Enlaces.abrir('directo', {}, 'd=' + await Enlaces.empaquetar({ app: 'directo', version: 1, canciones: [cancion] }));
    },
    otra() {
      const c = cosa;
      if (c.tocada && !confirm(tr('Se pierde lo que has corregido. ¿Volver a detectar los acordes?'))) return;
      clearTimeout(espera);
      if (c.id) G.biblioteca.anotar(c.id, { acordes: null }).catch(() => {});
      abrir(c, null);
    }
  };

  // ---------- oír ----------
  function rasguear(a, o) {
    Posturas.midis(postura(a), cosa.cejilla).forEach((m, i) => Nylon.pulsar(m + cosa.desvio, { t: o.t + i * 0.018, vol: 0.34, dur: o.dur, destino: o.destino }));
  }
  async function sonar(a) {
    const c = cosa, ctx = M.ctx();
    callar();
    await Nylon.cargar().catch(() => {});
    if (c && c === cosa) rasguear(a, { t: ctx.currentTime + 0.02, dur: 2 });
  }
  async function tocar(desde) {
    const c = cosa; if (!c) return;
    const ctx = M.ctx(), yo = ++pidiendo;
    P.pausa();
    await Nylon.cargar().catch(() => {});
    if (yo !== pidiendo || c !== cosa || son) return;
    buf = buf || U.sonido(c.pcm, c.sr);
    const gv = ctx.createGain(), ga = ctx.createGain(), src = ctx.createBufferSource(), t = ctx.currentTime + 0.12;
    gv.gain.value = op.voz; ga.gain.value = op.acordes; gv.connect(M.salida); ga.connect(M.salida);
    src.buffer = buf; src.connect(gv); src.start(t, desde);
    c.lista.forEach(a => { if (a.t >= desde - 0.01) rasguear(a, { t: t + a.t - desde, dur: Math.min(3.5, a.d + 0.2), destino: ga }); });
    const s = son = { gv, ga, src, t, desde };
    src.onended = () => { if (son === s) callar(); };
    botonOir(); M.despierto(true);
    if (window.Movil) Movil.sonando(true, c.nombre);
    requestAnimationFrame(mover);
  }
  function mover() {
    if (!son) return;
    const pos = M.ctx().currentTime - son.t + son.desde, i = cosa.lista.findIndex(a => pos >= a.t && pos < a.t + a.d);
    if (i !== son.i) {
      son.i = i;
      [...ui.tiempo.children].forEach((li, k) => {
        li.firstChild.classList.toggle('ahora', k === i);
        if (k === i) ui.tiempo.scrollTop = li.offsetTop - ui.tiempo.clientHeight * 0.4;
      });
    }
    requestAnimationFrame(mover);
  }
  function callar() {
    pidiendo++;
    if (!son) return;
    const s = son, ctx = M.ctx(); son = null;
    [s.gv, s.ga].forEach(g => { g.gain.cancelScheduledValues(ctx.currentTime); g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); });
    setTimeout(() => { try { s.src.stop(); } catch (e) {} s.gv.disconnect(); s.ga.disconnect(); }, 150);
    ui.tiempo.querySelectorAll('.ahora').forEach(b => b.classList.remove('ahora'));
    M.despierto(false);
    if (window.Movil) Movil.sonando(false);
    botonOir();
  }

  P.acordes = { crear, abrir, callar, cerrar };
})();
