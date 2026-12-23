/*
 * reproductor.js — Practica: reproductor para practicar (nivel 3, propio de esta app).
 *
 * Abre un archivo de audio (o vídeo) del aparato, lo guarda en IndexedDB (no se sube a ningún sitio) y lo
 * toca con Signalsmith Stretch (WASM en un AudioWorklet): velocidad sin cambiar el tono y tono sin cambiar
 * la velocidad. La canción se le pasa al motor por tramos de 10 s (addBuffers) para no mover de golpe
 * cientos de MB entre hilos. Bucle A-B, bucles guardados por canción y «acelerar en cada vuelta».
 *
 * window.Practica (lo usan tempo.js y grabar.js):
 *   cancion           {id, nombre, archivo, video, buffer, dur, bpm, bucles, marcas: [{t, n}], ...} o null
 *   estado            {sonando, pos, rate, semis, voz, a, b, bucle}
 *   salida            GainNode por el que sale la canción (grabar.js la escucha), ya con la voz bajada
 *   clic(pista | null)  clic encima de la canción (clic.js); va por la mesa de pista.js, en un oído, y no pasa por P.salida
 *   tocar(desde?), pausa(), ir(t), alternar(), ponerVelocidad(r), ponerTono(s)
 *   guardarCancion()  guarda bpm, bucles y ajustes de la canción actual
 *   donde(t)          segundo de la canción que suena en el instante t del AudioContext
 * Eventos (Musica.on): 'cancion', 'pos', 'velocidad', 'sonando', 'bucle' y 'tramo' ({t0, pos, rate, a, b}: desde el instante t0
 *   la canción va por pos a esa velocidad, repitiendo de a a b si b > a; null cuando para)
 */
(function () {
  'use strict';
  const M = window.Musica, APP = M.APP;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);
  const VMIN = APP.velocidadMin || 0.25, VMAX = APP.velocidadMax || 1.5, TMAX = APP.tonoMax || 12;
  const TRAMO = 10;          // segundos por tramo que se le pasan al motor

  const P = window.Practica = {
    cancion: null,
    estado: { sonando: false, pos: 0, rate: 1, semis: 0, voz: 0, a: null, b: null, bucle: false },
    salida: null
  };
  const E = P.estado;

  // ---------- salida ----------
  // La canción va directa a los altavoces (sin el recorte suave común de Musica.salida, que en una canción
  // ya masterizada ensucia los fuertes). P.salida es el punto que escucha grabar.js.
  function salida() {
    if (P.salida) return P.salida;
    const ctx = M.ctx();
    P.salida = ctx.createGain();
    P.salida.gain.value = M.ajustes.get('volumen', 1);
    P.salida.connect(Pista.mesa(ctx).musica);      // tal cual a los altavoces, salvo con el clic en un oído
    crearVoz(ctx);
    return P.salida;
  }

  // ---------- bajar la voz (22-dic) ----------
  // En casi todos los discos la voz está en el centro: igual en los dos canales. Se resta un canal del otro y lo que
  // es igual desaparece; los graves (bajo, bombo) y el aire de los agudos se devuelven, que también están en el centro.
  // La diferencia sale en fase por los dos lados: si saliera en contrafase, en un móvil de un altavoz no se oiría nada.
  // No es separación con IA: no la quita del todo. entrada → directo (1 − x) y tratado (x) → P.salida
  let voz = null;
  function crearVoz(ctx) {
    const g = v => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const filtro = (type, f) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = 0.7; return n; };
    const entrada = g(1), seco = g(1), mojado = g(0), partir = ctx.createChannelSplitter(2);
    entrada.channelCount = 2; entrada.channelCountMode = 'explicit';   // una canción mono entra igual por los dos lados
    entrada.connect(seco); seco.connect(P.salida);
    entrada.connect(partir); mojado.connect(P.salida);
    const mas = g(0.7), menos = g(-0.7), centro = g(0.5), graves = filtro('lowpass', 150), agudos = filtro('highpass', 9000);
    partir.connect(mas, 0); partir.connect(menos, 1); mas.connect(mojado); menos.connect(mojado);
    partir.connect(centro, 0); partir.connect(centro, 1);
    centro.connect(graves); graves.connect(mojado); centro.connect(agudos); agudos.connect(mojado);
    voz = { entrada, seco, mojado };
    ponVoz();
  }
  function ponVoz() {
    if (!voz) return;
    const x = P.cancion && P.cancion.estereo ? (E.voz || 0) / 100 : 0, t = M.ctx().currentTime;
    voz.seco.gain.setTargetAtTime(1 - x, t, 0.03);
    voz.mojado.gain.setTargetAtTime(x, t, 0.03);
  }
  P.bajarVoz = function (v) {   // 0 (como está) a 100 (lo que se pueda)
    E.voz = Math.max(0, Math.min(100, Math.round(v)));
    ponVoz(); M.emitir('voz', E.voz); guardarAjustes();
  };
  // ¿Los dos canales son distintos? En mono, o en un «estéreo» con dos canales iguales, no hay nada que restar.
  function esEstereo(buf) {
    if (buf.numberOfChannels < 2) return false;
    const a = buf.getChannelData(0), b = buf.getChannelData(1), paso = Math.max(1, Math.floor(a.length / 200000));
    let dif = 0, suma = 0;
    for (let i = 0; i < a.length; i += paso) { dif += (a[i] - b[i]) ** 2; suma += a[i] * a[i] + b[i] * b[i]; }
    return dif > suma * 1e-4;
  }

  // ---------- clic encima (22-dic) ----------
  // Los dos motores dan el instante exacto en que suena cada segundo de la canción: el clic se programa con eso, y sigue
  // en su sitio al frenar, al saltar y al repetir un trozo.
  let miClic = null, pistaClic = null;
  let tramo = null;         // lo que suena ahora (también lo sigue la imagen, si es un vídeo)
  function ponTramo(x) { if (tramo || x) { tramo = x; M.emitir('tramo', x); } }
  P.donde = function (t) {
    if (!tramo) return E.pos;
    let p = tramo.pos + Math.max(0, t - tramo.t0) * tramo.rate;
    if (tramo.b > tramo.a && p >= tramo.b) p = tramo.a + (p - tramo.b) % (tramo.b - tramo.a);
    return p;
  };
  function clicDesde(t0, pos, rate) {
    const b = bucleMotor();
    ponTramo({ t0, pos, rate, a: b.loopStart, b: b.loopEnd });
    if (!pistaClic) return;
    const ctx = M.ctx(), m = Pista.mesa(ctx);
    m.usar(true, true);
    miClic = miClic || Pista.clic(ctx, m.clic);
    miClic.poner({ t0, pos, rate, a: b.loopStart, b: b.loopEnd, hasta: P.cancion.dur, pista: pistaClic });
  }
  P.clic = function (pista) {
    pistaClic = Pista.vale(pista) && pista.clic ? pista : null;
    if (miClic) miClic.parar();
    if (!pistaClic) { if (P.salida) Pista.mesa(M.ctx()).usar(false); return; }
    if (activo === 'directo' && dir) clicDesde(dir.t0, dir.off, 1);
    else if (activo === 'stretch' && nodo) mandar({});
  };
  // orden al motor de estirar; contesta con el instante y la posición desde los que cuenta
  let ordenes = 0;
  function mandar(o) {
    const yo = ++ordenes;
    nodo.schedule(o).then(r => { if (yo === ordenes && activo === 'stretch' && r) clicDesde(r.output, r.input, r.rate); });
  }

  // Dos motores: al 100 % y sin cambiar el tono suena el archivo tal cual (AudioBufferSourceNode: calidad
  // original y casi sin gasto); para frenar o cambiar el tono, Signalsmith Stretch. Se pasa de uno a otro
  // al vuelo, con un fundido corto.
  const natural = () => Math.abs(E.rate - 1) < 0.001 && Math.abs(E.semis) < 0.001;
  let activo = null;          // 'directo' | 'stretch' | null
  P.prepararSalida = salida;

  // ---------- motor directo ----------
  let dir = null, reloj = 0;
  function directoTocar(pos) {
    const ctx = M.ctx(), c = P.cancion;
    const g = ctx.createGain(), src = ctx.createBufferSource();
    src.buffer = c.buffer;
    const b = bucleMotor();
    if (b.loopEnd > b.loopStart) { src.loop = true; src.loopStart = b.loopStart; src.loopEnd = b.loopEnd; }
    const t0 = ctx.currentTime + 0.03;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + 0.02);
    src.connect(g); salida(); g.connect(voz.entrada);
    src.start(t0, pos);
    dir = { src, g, t0, off: pos };
    clicDesde(t0, pos, 1);
    clearInterval(reloj);
    reloj = setInterval(() => { if (dir) alTiempo(directoPos()); }, 40);
  }
  function directoPos() {
    if (!dir) return E.pos;
    const ctx = M.ctx();
    let p = dir.off + Math.max(0, ctx.currentTime - dir.t0);
    const s = dir.src;
    if (s.loop && s.loopEnd > s.loopStart && p >= s.loopEnd) p = s.loopStart + (p - s.loopEnd) % (s.loopEnd - s.loopStart);
    return p;
  }
  function directoParar() {
    clearInterval(reloj);
    const d = dir; dir = null;
    if (!d) return;
    const ctx = M.ctx(), t = ctx.currentTime;
    try { d.g.gain.cancelScheduledValues(t); d.g.gain.setValueAtTime(d.g.gain.value, t); d.g.gain.linearRampToValueAtTime(0, t + 0.02); d.src.stop(t + 0.03); } catch (e) {}
    setTimeout(() => { try { d.g.disconnect(); } catch (e) {} }, 200);
  }

  // ---------- motor Signalsmith Stretch ----------
  let nodo = null, creando = null, cargada = null, limite = null;
  function motor() {
    if (nodo) return Promise.resolve(nodo);
    if (creando) return creando;
    const ctx = M.ctx();
    if (!ctx.audioWorklet || typeof window.SignalsmithStretch !== 'function') {
      return Promise.reject(new Error('Este navegador no puede frenar ni cambiar el tono. Actualízalo o prueba con Chrome, Safari o Firefox.'));
    }
    creando = window.SignalsmithStretch(ctx).then(n => {
      nodo = n;
      // mismo bloque que el preset normal (120 ms), pero con el cálculo repartido: menos tirones en móviles
      try { nodo.configure({ blockMs: 120, intervalMs: 30, splitComputation: true }); } catch (e) {}
      // al estirar, algún golpe puede pasar de 1: se redondea solo lo que pasa de 0,9 (lo demás, intacto)
      limite = ctx.createWaveShaper();
      const N = 4096, curva = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const x = (i / (N - 1)) * 4 - 2, ax = Math.abs(x);   // la curva cubre de −2 a 2
        curva[i] = Math.sign(x) * (ax <= 0.9 ? ax : 0.9 + 0.1 * Math.tanh((ax - 0.9) / 0.1));
      }
      limite.curve = curva;
      // el WaveShaper lee la curva de −1 a 1: se entra a la mitad (la curva ya da el valor real)
      const ent = ctx.createGain(); ent.gain.value = 0.5;
      nodo.connect(ent); ent.connect(limite); salida(); limite.connect(voz.entrada);
      nodo.setUpdateInterval(0.05, t => { if (activo === 'stretch') alTiempo(t); });
      return nodo;
    });
    return creando;
  }

  // Pasa la canción al motor por tramos (cada tramo: un Float32Array por canal, transferidos sin copiar)
  let cargando = null;
  function cargarEnMotor(buf) {
    if (cargada === buf) return motor();
    if (cargando && cargando.buf === buf) return cargando.p;
    const p = (async () => {
      const n = await motor();
      await n.stop();
      await n.dropBuffers();
      const largo = buf.length, paso = Math.round(TRAMO * buf.sampleRate);
      const can = [buf.getChannelData(0), buf.getChannelData(buf.numberOfChannels > 1 ? 1 : 0)];
      // el motor trabaja a la frecuencia del AudioContext: decodeAudioData ya la iguala
      for (let i = 0; i < largo; i += paso) {
        if (P.cancion && P.cancion.buffer !== buf) throw new Error('otra');
        const trozo = can.map(c => c.slice(i, Math.min(largo, i + paso)));
        await n.addBuffers(trozo, trozo.map(t => t.buffer));
      }
      cargada = buf;
      return n;
    })();
    cargando = { buf, p };
    p.finally(() => { if (cargando && cargando.p === p) cargando = null; }).catch(() => {});
    return p;
  }

  // ---------- arrancar / parar el motor que toque ----------
  let turno = 0;
  async function arrancar(pos) {
    const yo = ++turno;
    if (natural()) {
      parar();
      activo = 'directo';
      directoTocar(pos);
      return true;
    }
    let n;
    try { n = await cargarEnMotor(P.cancion.buffer); }
    catch (e) { if (e.message !== 'otra') M.aviso(tr(e.message), 6000); return false; }
    if (yo !== turno || !E.sonando) return false;
    parar();
    activo = 'stretch';
    mandar(Object.assign({ active: true, input: pos, rate: E.rate, semitones: E.semis }, bucleMotor()));
    return true;
  }
  function parar() {
    if (miClic) miClic.parar();
    if (activo === 'directo') directoParar();
    if (activo === 'stretch' && nodo) nodo.stop();
    activo = null;
    ponTramo(null);
  }

  // ---------- posición ----------
  let ultimo = 0;
  function alTiempo(t) {
    if (!P.cancion) return;
    const antes = E.pos;
    E.pos = Math.max(0, t);
    if (E.sonando) {
      // vuelta del bucle
      if (E.bucle && E.a != null && E.b != null && E.pos < antes - 0.2 && antes > E.b - 0.6) dioLaVuelta();
      // fin de la canción
      if (!E.bucle && E.pos >= P.cancion.dur) { P.pausa(); E.pos = 0; M.emitir('pos', 0); return; }
    }
    const ahora = performance.now();
    if (ahora - ultimo > 40) { ultimo = ahora; M.emitir('pos', E.pos); }
  }

  P.tocar = async function (desde) {
    if (!P.cancion) { M.aviso(tr('Abre antes una canción')); return; }
    const ctx = M.ctx();
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch (e) {} }
    salida();
    let pos = desde != null ? desde : E.pos;
    if (pos >= P.cancion.dur - 0.05) pos = 0;
    if (E.bucle && E.a != null && E.b != null && (pos < E.a - 0.01 || pos >= E.b)) pos = E.a;
    vueltas = 0;
    E.pos = pos;
    E.sonando = true;
    if (!(await arrancar(pos))) { if (!activo) { E.sonando = false; M.emitir('sonando', false); } return; }
    M.despierto(true);
    if (window.Movil) Movil.sonando(true, P.cancion.nombre);
    M.emitir('sonando', true);
  };
  P.pausa = function () {
    if (!E.sonando) return;
    if (activo === 'directo') E.pos = directoPos();
    E.sonando = false;
    turno++;
    parar();
    M.despierto(false);
    if (window.Movil) Movil.sonando(false);
    M.emitir('sonando', false);
  };
  P.alternar = () => (E.sonando ? P.pausa() : P.tocar());
  P.ir = function (t) {
    if (!P.cancion) return;
    t = Math.max(0, Math.min(P.cancion.dur, t));
    E.pos = t;
    if (E.sonando) {
      if (activo === 'stretch' && nodo) mandar({ input: t });
      else if (activo === 'directo') { directoParar(); directoTocar(t); }
    }
    M.emitir('pos', t);
  };
  M.on('parar-todo', () => P.pausa());

  function bucleMotor() {
    if (E.bucle && E.a != null && E.b != null && E.b - E.a > 0.05) return { loopStart: E.a, loopEnd: E.b };
    return { loopStart: 0, loopEnd: 0 };
  }
  function aplicarBucle() {
    if (E.sonando) {
      const b = bucleMotor();
      if (activo === 'stretch' && nodo) mandar(b);
      else if (activo === 'directo' && dir) {
        const pos = directoPos();
        dir.src.loop = b.loopEnd > b.loopStart;
        if (dir.src.loop) { dir.src.loopStart = b.loopStart; dir.src.loopEnd = b.loopEnd; }
        // la posición se cuenta desde aquí con el bucle nuevo
        dir.off = pos; dir.t0 = M.ctx().currentTime;
        if (dir.src.loop && pos >= b.loopEnd) P.ir(b.loopStart);
        else clicDesde(dir.t0, pos, 1);
      }
    }
    M.emitir('bucle', E);
  }

  // Cambia de velocidad o tono: si hay que pasar de un motor a otro, se rearranca en la posición actual
  function cambio(sobre) {
    if (!E.sonando) return;
    const quiere = natural() ? 'directo' : 'stretch';
    if (quiere === activo) { if (activo === 'stretch' && nodo) mandar(sobre); return; }
    const pos = activo === 'directo' ? directoPos() : E.pos;
    E.pos = pos;
    arrancar(pos);
  }
  P.ponerVelocidad = function (r, sinGuardar) {
    E.rate = Math.max(VMIN, Math.min(VMAX, Math.round(r * 100) / 100));
    cambio({ rate: E.rate });
    M.emitir('velocidad', E.rate);
    if (!sinGuardar) guardarAjustes();
  };
  P.ponerTono = function (s) {
    E.semis = Math.max(-TMAX, Math.min(TMAX, Math.round(s * 100) / 100));
    cambio({ semitones: E.semis });
    M.emitir('tono', E.semis);
    guardarAjustes();
  };

  // ---------- acelerar en cada vuelta ----------
  let vueltas = 0;
  function dioLaVuelta() {
    vueltas++;
    const ac = M.ajustes.get('acelerar', { si: false, cada: 2, paso: 5, hasta: 100 });
    if (!ac.si || vueltas % Math.max(1, ac.cada)) return;
    const meta = ac.hasta / 100;
    if (E.rate >= meta - 0.001) return;
    P.ponerVelocidad(Math.min(meta, E.rate + ac.paso / 100), true);
    M.aviso(tr('Velocidad') + ' ' + Math.round(E.rate * 100) + ' %', 1500);
  }

  // ---------- canciones guardadas ----------
  let guardarT = 0;
  function guardarAjustes() {
    clearTimeout(guardarT);
    guardarT = setTimeout(P.guardarCancion, 600);
  }
  P.guardarCancion = async function () {
    const c = P.cancion;
    if (!c || !c.guardable) return;
    try {
      const r = await M.db.uno('canciones', c.id);
      if (!r) return;
      Object.assign(r, { tonica: c.tonica != null ? c.tonica : null, bpm: c.bpm || null, beat0: c.beat0 || 0, bucles: c.bucles || [], marcas: c.marcas || [], rate: E.rate, semis: E.semis, voz: E.voz, a: E.a, b: E.b, pos: E.pos, usada: Date.now() });
      await M.db.guardar('canciones', r);
    } catch (e) { console.warn(e); }
  };

  function decodificar(ab) {
    const ctx = M.ctx();
    return new Promise((ok, mal) => {
      const p = ctx.decodeAudioData(ab, ok, mal);
      if (p && p.then) p.then(ok, mal);
    });
  }

  // Vídeo (22-dic): el sonido va por los motores de siempre; la imagen la enseña video.js (común)
  const esVideo = f => !!(window.Video && Video.es(f));
  const leerSonido = async f => (esVideo(f) ? Video.sonido(f, decodificar) : decodificar(await f.arrayBuffer()));
  const NO_SE_ABRE = 'No se puede abrir ese archivo. Prueba con MP3, M4A, WAV, OGG o FLAC.';
  const noSeAbre = e => { console.warn(e); estadoCarga(''); M.aviso(tr(e && /^Este vídeo/.test(e.message) ? e.message : NO_SE_ABRE), 6000); };

  async function abrirArchivo(f) {
    if (!f) return;
    estadoCarga(tr('Abriendo') + ' «' + f.name + '»…');
    let buf;
    try { buf = await leerSonido(f); } catch (e) { noSeAbre(e); return; }
    const id = Pista.canciones.idDe(f);
    let reg = null;
    try { reg = await M.db.uno('canciones', id); } catch (e) {}
    const nombre = f.name.replace(/\.[a-z0-9]{2,5}$/i, '');
    const nuevo = !reg;
    if (!reg) reg = { id, nombre, tipo: f.type, tam: f.size, archivo: f, fecha: Date.now(), bucles: [], rate: 1, semis: 0 };
    if (nuevo) {   // bucles, tempo y tono de una copia de seguridad guardada sin el audio (copia.js, común)
      const sin = M.ajustes.get('sin-audio', {}), k = Object.keys(sin).find(x => sin[x].nombre === nombre && sin[x].tam === f.size);
      if (k) { Object.assign(reg, sin[k], { id, archivo: f }); delete sin[k]; M.ajustes.set('sin-audio', sin); }
    }
    let guardable = true;
    try { await M.db.guardar('canciones', Object.assign(reg, { usada: Date.now(), dur: buf.duration })); }
    catch (e) { guardable = false; M.aviso(tr('No queda sitio para guardar la canción en este aparato: suena, pero no se queda en Mis canciones.'), 6000); }
    if (nuevo && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    poner(reg, buf, guardable);
  }

  // Lito, 20-dic: abrir lo que hay en «Mis grabaciones» (lo grabado en un metrónomo, en Afina…) para frenarlo,
  // cambiarle el tono o repetir un trozo. Se abre como un archivo WAV más y queda en Mis canciones.
  async function elegirDeMis(alElegir, texto) {   // alElegir(toma, grabación): quien la pide se queda con ella (notas.js)
    const G = window.Grabacion;
    const l = await G.biblioteca.lista().catch(() => []);
    const d = document.createElement('dialog');
    d.className = 'de-mis';
    d.innerHTML = `<form method="dialog"><h2>🎧 ${tr('Mis grabaciones')}</h2>
      <p class="nota">${texto || tr('Elige una para frenarla, cambiarle el tono o repetir un trozo.')}</p>
      <p class="nota vacia"${l.length ? ' hidden' : ''}>${tr('Aún no hay grabaciones.')}</p><ul></ul>
      <button type="submit" class="boton">${tr('Cerrar')}</button></form>`;
    const ul = d.querySelector('ul');
    l.forEach(m => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'boton';
      b.innerHTML = '<b dir="auto"></b><small translate="no"></small>';
      b.querySelector('b').textContent = m.nombre;
      b.querySelector('small').textContent = [m.app, G.mmss(m.seg)].filter(Boolean).join(' · ');
      b.addEventListener('click', async () => {
        d.close();
        const t = await G.biblioteca.cargar(m.id); if (!t) return;
        if (alElegir) { alElegir(t, m); return; }
        const wav = M.aWav([t.pcm], t.sr);
        abrirArchivo(new File([wav], (m.nombre || tr('Grabación')).replace(/[\\/:*?"<>|]+/g, ' ') + '.wav', { type: 'audio/wav' }));
      });
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'borrar'; x.textContent = '×'; x.setAttribute('aria-label', tr('Borrar') + ': ' + m.nombre);
      x.addEventListener('click', async () => {
        if (!confirm(tr('¿Borrar esta toma?') + '\n' + m.nombre)) return;
        try { await G.biblioteca.borrar(m.id); } catch (e) { console.warn(e); return; }
        li.remove();
        d.querySelector('.vacia').hidden = !!ul.children.length;
      });
      li.append(b, x); ul.appendChild(li);
    });
    document.body.appendChild(d);
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }

  P.elegirDeMis = elegirDeMis;

  async function abrirGuardada(id) {
    const reg = await M.db.uno('canciones', id);
    if (!reg) return;
    estadoCarga(tr('Abriendo') + ' «' + reg.nombre + '»…');
    let buf;
    try { buf = await leerSonido(reg.archivo); } catch (e) { noSeAbre(e); return; }
    reg.usada = Date.now();
    M.db.guardar('canciones', reg).catch(() => {});
    poner(reg, buf, true);
  }

  function poner(reg, buf, guardable) {
    P.pausa();
    cargada = null;
    P.cancion = { id: reg.id, nombre: reg.nombre, archivo: reg.archivo, video: esVideo(reg.archivo), buffer: buf, dur: buf.duration, bpm: reg.bpm || null, beat0: reg.beat0 || 0, bucles: reg.bucles || [], marcas: reg.marcas || [], pista: reg.pista || null, tonica: reg.tonica != null ? reg.tonica : null, estereo: esEstereo(buf), guardable };
    E.pos = reg.pos && reg.pos < buf.duration - 1 ? reg.pos : 0;
    E.a = reg.a != null ? reg.a : null; E.b = reg.b != null ? reg.b : null; E.bucle = false;
    E.rate = reg.rate || 1; E.semis = reg.semis || 0; E.voz = reg.voz || 0; ponVoz();
    M.ajustes.set('ultima', reg.id);
    estadoCarga('');
    picos = calcularPicos(buf);
    M.emitir('cancion', P.cancion);
    M.emitir('velocidad', E.rate); M.emitir('tono', E.semis); M.emitir('voz', E.voz); M.emitir('bucle', E); M.emitir('pos', E.pos);
    // se va pasando al motor ya, para que «Tocar» suene al momento
    if (nodo || !natural()) cargarEnMotor(buf).catch(() => {});
    listar();
  }

  // ---------- onda ----------
  let picos = null;
  const vista = { i: 0, f: 1, cerca: false };
  const fx = t => (t - vista.i) / ((vista.f - vista.i) || 1);
  function verTodo() { vista.cerca = false; vista.i = 0; vista.f = P.cancion ? P.cancion.dur : 1; }
  function acercar() {
    if (E.a == null || E.b == null) { verTodo(); return; }
    const pad = Math.max(0.5, (E.b - E.a) * 0.25);
    vista.cerca = true; vista.i = Math.max(0, E.a - pad); vista.f = Math.min(P.cancion.dur, E.b + pad);
  }
  function calcularPicos(buf) {
    const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a;
    const n = Math.min(Math.max(4000, Math.round(buf.duration * 100)), 60000, a.length), paso = a.length / n, out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let mx = 0;
      const i0 = Math.floor(i * paso), i1 = Math.floor((i + 1) * paso);
      for (let j = i0; j < i1; j += 4) { const v = Math.abs(a[j]) + Math.abs(b[j]); if (v > mx) mx = v; }
      out[i] = mx / 2;
    }
    let tope = 0; for (let i = 0; i < n; i++) if (out[i] > tope) tope = out[i];
    if (tope > 0) for (let i = 0; i < n; i++) out[i] /= tope;
    return out;
  }

  // ---------- interfaz ----------
  let ui = {}, pantalla = null;

  // ---------- tono de la canción (lo marca quien practica: no se detecta) ----------
  // Con el tono cambiado, la canción suena en otra nota: esa es la que se lleva al bordón de Afina.
  function suenaEn() {
    const c = P.cancion;
    if (!c || c.tonica == null) return null;
    return (((c.tonica + Math.round(E.semis)) % 12) + 12) % 12;
  }
  function pintarTonicas() {
    if (!ui.tonica) return;
    const v = ui.tonica.value;
    ui.tonica.innerHTML = '<option value="">' + tr('Sin marcar') + '</option>'
      + Array.from({ length: 12 }, (_, i) => '<option value="' + i + '" translate="no">' + M.notas.clase(i) + '</option>').join('');
    ui.tonica.value = v;
  }
  function pintarTonica() {
    if (!ui.tonica) return;
    const c = P.cancion;
    ui.tonica.disabled = !c;
    ui.tonica.value = c && c.tonica != null ? String(c.tonica) : '';
    const pc = suenaEn();
    ui.bordon.hidden = pc == null;
    if (pc == null) { ui.tonicaTxt.textContent = tr('Márcalo y llévalo al bordón de Afina para cantar o calentar en ese tono.'); return; }
    ui.tonicaTxt.textContent = Math.round(E.semis)
      ? tr('Con el cambio de tono suena en') + ': ' + M.notas.clase(pc)
      : tr('El bordón de Afina sonará en') + ': ' + M.notas.clase(pc);
  }
  M.on('notacion', () => { pintarTonicas(); pintarTonica(); });
  function estadoCarga(t) { if (ui.carga) { ui.carga.textContent = t; ui.carga.hidden = !t; } }

  const ICO = {
    tocar: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
    pausa: '<svg viewBox="0 0 24 24"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"/></svg>',
    atras: '<svg viewBox="0 0 24 24"><path d="M11.5 6v12L3 12zM20.5 6v12L12 12z"/></svg>',
    alante: '<svg viewBox="0 0 24 24"><path d="M12.5 6v12L21 12zM3.5 6v12L12 12z"/></svg>',
    inicio: '<svg viewBox="0 0 24 24"><path d="M5 5h2.5v14H5zM19 5v14L8.5 12z"/></svg>'
  };

  function crear(cuerpo) {
    cuerpo.innerHTML = `
<div class="abrir">
  <label class="boton grande primario"><input type="file" id="archivo" accept="audio/*,video/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.mp4,.webm" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v11m0 0-4.5-4.5M12 14l4.5-4.5M4 16v3.5h16V16"/></svg><span>Abrir canción o vídeo</span></label>
  <button type="button" class="boton grande" id="deMis" hidden><span aria-hidden="true">🎧</span> <span>Abrir de Mis grabaciones</span></button>
  <p class="nota">MP3, M4A, WAV, OGG, FLAC o un vídeo. También puedes soltar el archivo aquí. No se sube: se queda en tu aparato.</p>
</div>
<p class="carga" id="carga" hidden></p>
<div class="deck" id="deck" hidden>
  <p class="titulo-cancion" id="tituloCancion" dir="auto" translate="no"></p>
  <div id="video"></div>
  <div class="onda" id="onda" role="slider" tabindex="0" aria-label="Posición en la canción" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
    <canvas id="ondaLienzo"></canvas>
    <div class="marcas-onda" id="marcasOnda" aria-hidden="true"></div>
    <div class="zona-bucle" id="zonaBucle" hidden><span class="tirador ta" data-t="a">A</span><span class="tirador tb" data-t="b">B</span></div>
    <div class="cabeza" id="cabeza"></div>
  </div>
  <div class="contador"><span id="tiempo" translate="no">0:00.0</span><span class="total" id="total" translate="no">0:00.0</span></div>
  <p class="ayuda-onda">Toca la onda para ir a ese punto; arrastra para marcar un trozo y repetirlo.</p>

  <div class="mandos">
    <button type="button" class="redondo" id="bInicio" aria-label="Al principio">${ICO.inicio}</button>
    <button type="button" class="redondo" id="bAtras" aria-label="Atrás 5 segundos">${ICO.atras}</button>
    <button type="button" class="redondo tocar" id="bTocar" aria-label="Tocar">${ICO.tocar}</button>
    <button type="button" class="redondo" id="bAlante" aria-label="Adelante 5 segundos">${ICO.alante}</button>
    <button type="button" class="redondo bucle" id="bBucle" aria-pressed="false" aria-label="Repetir el trozo A-B"><svg viewBox="0 0 24 24"><path d="M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1"/></svg></button>
  </div>

  <div class="ajustes">
    <div class="perilla">
      <div class="perilla-cab"><label for="velocidad">Velocidad</label><output id="velocidadTxt" translate="no">100 %</output></div>
      <div class="fila-rango">
        <button type="button" class="paso" data-v="-5" aria-label="Más lenta">−</button>
        <input type="range" id="velocidad" min="${Math.round(VMIN * 100)}" max="${Math.round(VMAX * 100)}" step="1" value="100">
        <button type="button" class="paso" data-v="5" aria-label="Más rápida">+</button>
      </div>
      <div class="atajos" id="atajosV">${[50, 60, 70, 75, 80, 90, 100].map(v => `<button type="button" data-r="${v}" translate="no">${v}%</button>`).join('')}</div>
      <p class="nota" id="bpmAhora" hidden></p>
    </div>
    <div class="perilla">
      <div class="perilla-cab"><label for="tono">Tono</label><output id="tonoTxt" translate="no">0</output></div>
      <div class="fila-rango">
        <button type="button" class="paso" data-t="-1" aria-label="Medio tono abajo">♭</button>
        <input type="range" id="tono" min="${-TMAX}" max="${TMAX}" step="1" value="0">
        <button type="button" class="paso" data-t="1" aria-label="Medio tono arriba">♯</button>
      </div>
      <div class="fila-fina">
        <label for="fino">Ajuste fino</label>
        <input type="range" id="fino" min="-50" max="50" step="1" value="0">
        <output id="finoTxt" translate="no">0 ¢</output>
      </div>
      <button type="button" class="enlace" id="tonoCero">Tono original</button>
      <div class="tonica">
        <label for="tonica">Tono de la canción</label>
        <select id="tonica"></select>
        <button type="button" class="boton" id="bBordon" hidden>Bordón en Afina</button>
        <p class="nota" id="tonicaTxt">Márcalo y llévalo al bordón de Afina para cantar o calentar en ese tono.</p>
      </div>
    </div>
    <div class="perilla perilla-voz">
      <div class="perilla-cab"><label for="voz">Bajar la voz</label><output id="vozTxt" translate="no">0 %</output></div>
      <div class="fila-rango"><input type="range" id="voz" min="0" max="100" step="5" value="0" aria-describedby="vozNota"></div>
      <p class="nota" id="vozNota"></p>
    </div>
  </div>

  <section class="secciones" aria-labelledby="tSecciones">
    <h3 class="sub" id="tSecciones">Secciones</h3>
    <p class="nota" id="seccionesNota">Marca dónde empieza cada parte mientras suena: después saltas a ella o la repites con un toque.</p>
    <button type="button" class="boton" id="bMarca" aria-expanded="false" title="M">Marcar sección aquí</button>
    <div class="marca-nombres" id="marcaNombres" hidden></div>
    <ul class="lista-bucles lista-marcas" id="listaMarcas"></ul>
  </section>

  <div class="bucles">
    <div class="ab">
      <span class="ab-txt" id="abTxt" translate="no">A –:–– · B –:––</span>
      <button type="button" class="boton" id="bA">Marcar A</button>
      <button type="button" class="boton" id="bB">Marcar B</button>
      <button type="button" class="boton" id="bZoom" hidden>Acercar al trozo</button>
    </div>
    <div class="ab-fino" id="abFino" hidden>
      <span class="grupo" translate="no"><b>A</b><button type="button" data-m="a" data-d="-0.1" aria-label="A −0,1 s">−0,1</button><button type="button" data-m="a" data-d="0.1" aria-label="A +0,1 s">+0,1</button></span>
      <span class="grupo" translate="no"><b>B</b><button type="button" data-m="b" data-d="-0.1" aria-label="B −0,1 s">−0,1</button><button type="button" data-m="b" data-d="0.1" aria-label="B +0,1 s">+0,1</button></span>
      <button type="button" data-quitar="1" class="enlace">Quitar el trozo</button>
    </div>
    <details class="acelerar">
      <summary>Acelerar en cada vuelta</summary>
      <p class="nota">Empieza lento y la velocidad sube sola mientras se repite el trozo.</p>
      <label class="si"><input type="checkbox" id="acSi"> <span>Subir la velocidad</span></label>
      <div class="ac-fila">
        <label><span>Vueltas entre subidas</span> <input type="number" id="acCada" min="1" max="20" value="2" inputmode="numeric"></label>
        <label><span>Cuánto sube (%)</span> <input type="number" id="acPaso" min="1" max="25" value="5" inputmode="numeric"></label>
        <label><span>Velocidad final (%)</span> <input type="number" id="acHasta" min="30" max="150" value="100" inputmode="numeric"></label>
      </div>
    </details>
    <div class="guardados">
      <button type="button" class="boton" id="bGuardarBucle">Guardar este trozo</button>
      <ul class="lista-bucles" id="listaBucles"></ul>
    </div>
  </div>
</div>
<details class="mis" id="mis">
  <summary>Mis canciones <span id="misN" translate="no"></span></summary>
  <ul class="lista" id="listaCanciones"></ul>
  <p class="nota">Se guardan solo en este aparato, con sus trozos, su velocidad y su tono.</p>
</details>
<p class="nota teclas">Teclado: espacio tocar o parar · ← → 5 s · [ y ] marcar A y B · L repetir · ↑ ↓ velocidad</p>`;

    const $ = id => cuerpo.querySelector('#' + id);
    ui = {
      carga: $('carga'), deck: $('deck'), titulo: $('tituloCancion'), onda: $('onda'), lienzo: $('ondaLienzo'),
      zona: $('zonaBucle'), cabeza: $('cabeza'), tiempo: $('tiempo'), total: $('total'), tocar: $('bTocar'),
      bucle: $('bBucle'), vel: $('velocidad'), velTxt: $('velocidadTxt'), tono: $('tono'), tonoTxt: $('tonoTxt'),
      fino: $('fino'), finoTxt: $('finoTxt'), abTxt: $('abTxt'), abFino: $('abFino'), lista: $('listaCanciones'),
      misN: $('misN'), zoom: $('bZoom'), mis: $('mis'), bucles: $('listaBucles'), marcas: $('listaMarcas'), marcasOnda: $('marcasOnda'), bMarca: $('bMarca'), marcaNombres: $('marcaNombres'), bpmAhora: $('bpmAhora'),
      tonica: $('tonica'), tonicaTxt: $('tonicaTxt'), voz: $('voz'), vozTxt: $('vozTxt'), vozNota: $('vozNota'), bordon: $('bBordon')
    };

    if (window.Video) {
      const ctx = () => M.ctx();
      pantalla = Video.visor({
        caja: $('video'), ver: M.ajustes.get('verVideo', true), alVer: si => M.ajustes.set('verVideo', si),
        alternar: P.alternar, saltar: s => P.ir(E.pos + s),
        // lo que se OYE ahora salió del motor hace lo que tarda la salida (con Bluetooth, bastante)
        reloj: () => ({ sonando: E.sonando && !!tramo, rate: E.rate, pos: E.sonando && tramo ? P.donde(ctx().currentTime - (ctx().outputLatency || ctx().baseLatency || 0)) : E.pos })
      });
      M.on('cancion', c => pantalla.poner(c && c.video ? c.archivo : null));
      ['tramo', 'sonando', 'velocidad'].forEach(ev => M.on(ev, pantalla.ajustar));
    }
    if (window.Grabacion) { $('deMis').hidden = false; $('deMis').addEventListener('click', () => { M.ctx(); elegirDeMis(); }); }
    $('archivo').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; M.ctx(); abrirArchivo(f); });
    // soltar archivo en cualquier parte
    ['dragover', 'drop'].forEach(t => document.addEventListener(t, e => {
      if (!e.dataTransfer || ![...(e.dataTransfer.types || [])].includes('Files')) return;
      e.preventDefault();
      if (t === 'drop') { const f = e.dataTransfer.files[0]; if (f) { M.ctx(); abrirArchivo(f); document.getElementById('h-reproductor').scrollIntoView({ behavior: 'smooth' }); } }
    }));
    // abrir con… (PWA instalada en el ordenador)
    if ('launchQueue' in window) window.launchQueue.setConsumer(async p => { if (p.files && p.files[0]) abrirArchivo(await p.files[0].getFile()); });
    // Lito, 20-dic: audio compartido desde WhatsApp u otra app (Android, app instalada; recibir.js ya lo dejó
    // en Mis grabaciones): se abre también aquí, en el reproductor.
    if (window.Recibir) window.Recibir.alRecibir(r => {
      abrirArchivo(r.file);
      const s = document.getElementById('h-reproductor'); if (s) s.scrollIntoView({ behavior: 'smooth' });
    });

    ui.tocar.addEventListener('click', P.alternar);
    $('bInicio').addEventListener('click', () => P.ir(E.bucle && E.a != null ? E.a : 0));
    $('bAtras').addEventListener('click', () => P.ir(E.pos - 5));
    $('bAlante').addEventListener('click', () => P.ir(E.pos + 5));
    ui.bucle.addEventListener('click', alternarBucle);

    ui.vel.addEventListener('input', () => P.ponerVelocidad(ui.vel.value / 100));
    cuerpo.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => P.ponerVelocidad(Math.round(E.rate * 100 + +b.dataset.v) / 100)));
    $('atajosV').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) P.ponerVelocidad(b.dataset.r / 100); });
    const ponT = () => P.ponerTono(+ui.tono.value + ui.fino.value / 100);
    ui.tono.addEventListener('input', ponT);
    ui.fino.addEventListener('input', ponT);
    cuerpo.querySelectorAll('[data-t]').forEach(b => { if (b.classList.contains('paso')) b.addEventListener('click', () => P.ponerTono(E.semis + +b.dataset.t)); });
    $('tonoCero').addEventListener('click', () => P.ponerTono(0));
    ui.voz.addEventListener('input', () => P.bajarVoz(+ui.voz.value));
    pintarTonicas();
    ui.tonica.addEventListener('change', () => {
      if (!P.cancion) return;
      P.cancion.tonica = ui.tonica.value === '' ? null : +ui.tonica.value;
      pintarTonica(); P.guardarCancion();
    });
    ui.bordon.addEventListener('click', () => {
      const pc = suenaEn(); if (pc == null) return;
      if (window.Enlaces) Enlaces.abrir('afina', { nota: pc }, 'h-bordon');
      else location.href = '/afina/?nota=' + pc + '#h-bordon';
    });

    $('bA').addEventListener('click', () => marcar('a', E.pos));
    $('bB').addEventListener('click', () => marcar('b', E.pos));
    ui.zoom.addEventListener('click', () => { if (vista.cerca) verTodo(); else acercar(); pintarOnda(); });
    ui.abFino.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.quitar) { E.a = E.b = null; E.bucle = false; aplicarBucle(); guardarAjustes(); return; }
      marcar(b.dataset.m, (E[b.dataset.m] || 0) + +b.dataset.d);
    });

    // acelerar
    const ac = M.ajustes.get('acelerar', { si: false, cada: 2, paso: 5, hasta: 100 });
    $('acSi').checked = ac.si; $('acCada').value = ac.cada; $('acPaso').value = ac.paso; $('acHasta').value = ac.hasta;
    const guardarAc = () => M.ajustes.set('acelerar', { si: $('acSi').checked, cada: +$('acCada').value || 2, paso: +$('acPaso').value || 5, hasta: +$('acHasta').value || 100 });
    ['acSi', 'acCada', 'acPaso', 'acHasta'].forEach(i => $(i).addEventListener('change', guardarAc));

    $('bGuardarBucle').addEventListener('click', guardarBucle);
    ui.bucles.addEventListener('click', e => {
      const li = e.target.closest('li'); if (!li || !P.cancion) return;
      const i = +li.dataset.i, b = P.cancion.bucles[i];
      if (e.target.closest('.borrar')) { P.cancion.bucles.splice(i, 1); pintarBucles(); P.guardarCancion(); return; }
      E.a = b.a; E.b = b.b; E.bucle = true; aplicarBucle(); guardarAjustes();
      P.tocar(b.a);
    });

    // secciones
    ui.bMarca.addEventListener('click', pedirMarca);
    ui.marcaNombres.addEventListener('click', e => { const b = e.target.closest('button'); if (b) ponerMarca(b.dataset.otro ? prompt(tr('Nombre de la sección')) : b.textContent); });
    ui.marcas.addEventListener('click', e => {
      const li = e.target.closest('li'); if (!li || !P.cancion) return;
      const i = +li.dataset.i, m = P.cancion.marcas[i];
      if (e.target.closest('.borrar')) { P.cancion.marcas.splice(i, 1); pintarMarcas(); P.guardarCancion(); return; }
      if (e.target.closest('.repetir')) {
        // de esta marca a la siguiente (o al final): el mismo bucle A-B de siempre
        E.a = m.t; E.b = finSeccion(i); E.bucle = true; aplicarBucle(); guardarAjustes();
        P.tocar(m.t);
        return;
      }
      if (E.bucle) { E.bucle = false; aplicarBucle(); }   // saltar a otra parte: el bucle no lo devuelve atrás
      P.ir(m.t);
      if (!E.sonando) P.tocar(m.t);
    });

    ui.lista.addEventListener('click', async e => {
      const li = e.target.closest('li'); if (!li) return;
      if (e.target.closest('.borrar')) {
        if (!confirm(tr('¿Borrar esta canción de este aparato? Sus tomas también se borran.'))) return;
        await M.db.borrar('canciones', li.dataset.id);
        M.emitir('cancion-borrada', li.dataset.id);
        if (P.cancion && P.cancion.id === li.dataset.id) { P.pausa(); P.cancion = null; ui.deck.hidden = true; M.emitir('cancion', null); }
        listar();
        return;
      }
      M.ctx(); abrirGuardada(li.dataset.id);
    });

    ondaGestos();
    new ResizeObserver(() => pintarOnda()).observe(ui.onda);
    document.addEventListener('keydown', teclas);
    listar().then(n => {
      // al volver, la última canción queda preparada (sin sonar)
      // Directo manda ?cancion=<id>: abre esa canción en lugar de la última (si ya no está, la última)
      let pedida = null;
      try { pedida = new URLSearchParams(location.search).get('cancion'); if (pedida) history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
      const ult = M.ajustes.get('ultima', null);
      if (pedida && n) abrirGuardada(pedida).then(() => { if (!P.cancion || P.cancion.id !== pedida) return abrirGuardada(ult); }).catch(() => {});
      else if (ult && n) abrirGuardada(ult).catch(() => {});
    });
  }

  function teclas(e) {
    if (!P.cancion || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const k = e.key;
    if (k === ' ' && !(t && t.tagName === 'BUTTON')) { e.preventDefault(); P.alternar(); }
    else if (t && t.type === 'range') return;
    else if (k === 'ArrowLeft') { e.preventDefault(); P.ir(E.pos - 5); }
    else if (k === 'ArrowRight') { e.preventDefault(); P.ir(E.pos + 5); }
    else if (k === 'ArrowUp') { e.preventDefault(); P.ponerVelocidad(E.rate + 0.05); }
    else if (k === 'ArrowDown') { e.preventDefault(); P.ponerVelocidad(E.rate - 0.05); }
    else if (k === '[') marcar('a', E.pos);
    else if (k === ']') marcar('b', E.pos);
    else if (k === 'l' || k === 'L') alternarBucle();
    else if (k === 'm' || k === 'M') pedirMarca();
  }

  function alternarBucle() {
    if (!P.cancion) return;
    if (E.a == null || E.b == null) { M.aviso(tr('Marca antes el trozo: arrastra sobre la onda o usa Marcar A y Marcar B')); return; }
    E.bucle = !E.bucle;
    aplicarBucle();
    if (E.bucle && E.sonando && (E.pos < E.a || E.pos > E.b)) P.ir(E.a);
  }

  function marcar(cual, t) {
    if (!P.cancion) return;
    t = Math.max(0, Math.min(P.cancion.dur, Math.round(t * 100) / 100));
    E[cual] = t;
    if (E.a != null && E.b != null && E.b < E.a) { const x = E.a; E.a = E.b; E.b = x; }
    if (E.a != null && E.b != null && E.b - E.a < 0.1) { if (cual === 'a') E.a = Math.max(0, E.b - 0.1); else E.b = Math.min(P.cancion.dur, E.a + 0.1); }
    if (E.a != null && E.b != null && !E.bucle) E.bucle = true;
    aplicarBucle();
    guardarAjustes();
  }

  function guardarBucle() {
    if (!P.cancion || E.a == null || E.b == null) { M.aviso(tr('Marca antes el trozo: arrastra sobre la onda o usa Marcar A y Marcar B')); return; }
    let nombre = prompt(tr('Nombre del trozo (por ejemplo: «Solo», «Estribillo»)'), tr('Trozo') + ' ' + (P.cancion.bucles.length + 1));
    if (nombre == null) return;
    nombre = nombre.trim() || (tr('Trozo') + ' ' + (P.cancion.bucles.length + 1));
    P.cancion.bucles.push({ nombre, a: E.a, b: E.b, rate: E.rate });
    pintarBucles();
    P.guardarCancion();
  }

  function pintarBucles() {
    const c = P.cancion;
    ui.bucles.innerHTML = '';
    if (!c) return;
    c.bucles.forEach((b, i) => {
      const li = M.el(`<li data-i="${i}"><button type="button" class="ir"><b dir="auto" translate="no"></b><span translate="no">${M.tiempo(b.a)} – ${M.tiempo(b.b)}</span></button><button type="button" class="borrar" aria-label="Borrar">×</button></li>`);
      li.querySelector('b').textContent = b.nombre;
      ui.bucles.appendChild(li);
    });
  }

  // ---------- secciones (22-dic): marcas con nombre; cada una llega hasta la siguiente ----------
  const NOMBRES = ['Intro', 'Estrofa', 'Estribillo', 'Puente', 'Solo', 'Final'];
  let tMarca = null, seccionAhora = -2;
  const finSeccion = i => { const m = P.cancion.marcas; return i + 1 < m.length ? m[i + 1].t : P.cancion.dur; };
  function cerrarNombres() { tMarca = null; ui.marcaNombres.hidden = true; ui.bMarca.setAttribute('aria-expanded', 'false'); }
  // El punto se toma al tocar el botón; el nombre se elige después sin prisa, con la canción sonando
  function pedirMarca() {
    if (!P.cancion) return;
    if (tMarca != null) { cerrarNombres(); return; }
    tMarca = E.sonando && activo === 'directo' ? directoPos() : E.pos;
    ui.marcaNombres.innerHTML = '<span class="nota" translate="no">' + M.tiempo(tMarca) + '</span>'
      + NOMBRES.map(n => '<button type="button" class="boton" translate="no">' + tr(n) + '</button>').join('')
      + '<button type="button" class="boton" data-otro="1">' + tr('Otro nombre…') + '</button>';
    ui.marcaNombres.hidden = false;
    ui.bMarca.setAttribute('aria-expanded', 'true');
  }
  function ponerMarca(nombre) {
    nombre = (nombre || '').trim().slice(0, 40);
    if (tMarca == null || !nombre || !P.cancion) return;
    const l = P.cancion.marcas, t = Math.round(tMarca * 100) / 100;
    // «Estrofa», «Estrofa 2», «Estrofa 3»…
    let n = nombre, k = 2;
    while (l.some(m => m.n === n && Math.abs(m.t - t) >= 0.5)) n = nombre + ' ' + k++;
    P.cancion.marcas = l.filter(m => Math.abs(m.t - t) >= 0.5).concat({ t, n }).sort((x, y) => x.t - y.t);   // en el mismo sitio: cambia el nombre
    cerrarNombres(); pintarMarcas(); P.guardarCancion();
  }
  function pintarMarcas() {
    const c = P.cancion;
    ui.marcas.innerHTML = '';
    seccionAhora = -2;
    if (!c) return;
    c.marcas.forEach((m, i) => {
      const li = M.el(`<li data-i="${i}"><button type="button" class="ir"><b dir="auto" translate="no"></b><span translate="no">${M.tiempo(m.t)}</span></button><button type="button" class="repetir">↻</button><button type="button" class="borrar" aria-label="Borrar">×</button></li>`);
      li.querySelector('b').textContent = m.n;
      const r = li.querySelector('.repetir');
      r.title = tr('Repetir esta sección'); r.setAttribute('aria-label', r.title);
      ui.marcas.appendChild(li);
    });
    pintarMarcasOnda(); pintarSeccion();
  }
  function pintarMarcasOnda() {
    const c = P.cancion; if (!c || !ui.marcasOnda) return;
    ui.marcasOnda.innerHTML = '';
    c.marcas.forEach((m, i) => {
      const x = fx(m.t), ancho = fx(finSeccion(i)) - x;
      if (x < 0 || x > 1) return;
      const d = M.el('<span class="marca-onda" translate="no"><i></i></span>');
      d.style.left = (x * 100) + '%'; d.style.width = (Math.min(ancho, 1 - x) * 100) + '%';
      d.firstChild.textContent = m.n;
      ui.marcasOnda.appendChild(d);
    });
  }
  function pintarSeccion() {   // la que suena, resaltada en la lista
    const c = P.cancion; if (!c || !c.marcas.length) return;
    let i = -1;
    while (i + 1 < c.marcas.length && c.marcas[i + 1].t <= E.pos + 0.05) i++;
    if (i === seccionAhora) return;
    seccionAhora = i;
    [...ui.marcas.children].forEach((li, k) => li.classList.toggle('actual', k === i));
  }

  async function listar() {
    let todas = [];
    try { todas = await M.db.todos('canciones'); } catch (e) {}
    todas.sort((x, y) => (y.usada || 0) - (x.usada || 0));
    if (!ui.lista) return todas.length;
    ui.lista.innerHTML = '';
    todas.forEach(c => {
      const li = M.el(`<li data-id="${c.id}"><button type="button" class="ir"><b dir="auto" translate="no"></b><span translate="no">${M.tiempo(c.dur || 0).replace(/\.\d$/, '')}${c.bpm ? ' · ' + Math.round(c.bpm) + ' BPM' : ''}</span></button><button type="button" class="borrar" aria-label="Borrar">×</button></li>`);
      li.querySelector('b').textContent = (esVideo(c.archivo) ? '🎬 ' : '') + c.nombre;
      if (P.cancion && P.cancion.id === c.id) li.classList.add('actual');
      ui.lista.appendChild(li);
    });
    ui.misN.textContent = todas.length ? '(' + todas.length + ')' : '';
    ui.mis.hidden = !todas.length;
    return todas.length;
  }
  P.listar = listar;

  // ---------- pintar ----------
  function pintarOnda() {
    const cv = ui.lienzo; if (!cv || !picos) return;
    const r = ui.onda.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr));
    const g = cv.getContext('2d');
    const w = cv.width, h = cv.height, mid = h / 2;
    g.clearRect(0, 0, w, h);
    const est = getComputedStyle(ui.onda);
    const col = est.getPropertyValue('--onda').trim() || '#E9DFC9';
    g.fillStyle = col;
    const bar = Math.max(2, Math.round(2 * dpr)), hueco = Math.max(1, Math.round(dpr));
    for (let x = 0; x < w; x += bar + hueco) {
      const span = (vista.f - vista.i) / P.cancion.dur, ini = vista.i / P.cancion.dur;
      const i0 = Math.floor((ini + x / w * span) * picos.length), i1 = Math.max(i0 + 1, Math.floor((ini + (x + bar) / w * span) * picos.length));
      let mx = 0; for (let i = i0; i < i1 && i < picos.length; i++) if (picos[i] > mx) mx = picos[i];
      const a = Math.max(1, Math.sqrt(mx) * (h * 0.46));
      g.fillRect(x, mid - a, bar, a * 2);
    }
    pintarPos(); pintarZona(); pintarMarcasOnda();
  }
  function pintarPos() {
    if (!P.cancion) return;
    const f = fx(E.pos);
    ui.cabeza.hidden = f < 0 || f > 1;
    ui.cabeza.style.left = (Math.min(1, f) * 100) + '%';
    ui.tiempo.textContent = M.tiempo(E.pos);
    ui.onda.setAttribute('aria-valuenow', Math.round(f * 100));
    ui.onda.setAttribute('aria-valuetext', M.tiempo(E.pos));
  }
  function pintarZona() {
    const c = P.cancion; if (!c) return;
    const hay = E.a != null && E.b != null;
    ui.zona.hidden = !hay;
    ui.abFino.hidden = !hay;
    if (hay) {
      ui.zona.style.left = (fx(E.a) * 100) + '%';
      ui.zona.style.width = ((fx(E.b) - fx(E.a)) * 100) + '%';
      ui.zona.classList.toggle('apagada', !E.bucle);
    }
    ui.abTxt.textContent = 'A ' + (E.a != null ? M.tiempo(E.a) : '–:––') + ' · B ' + (E.b != null ? M.tiempo(E.b) : '–:––');
    ui.bucle.setAttribute('aria-pressed', E.bucle ? 'true' : 'false');
    ui.zoom.hidden = !hay && !vista.cerca;
    ui.zoom.textContent = tr(vista.cerca ? 'Ver toda la canción' : 'Acercar al trozo');
    if (!hay && vista.cerca) { verTodo(); pintarOnda(); }
  }

  function ondaGestos() {
    const o = ui.onda;
    let ini = null, x0 = 0, mueve = false, tirador = null;
    const tDe = ev => { const r = o.getBoundingClientRect(); return vista.i + Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * (vista.f - vista.i); };
    o.addEventListener('pointerdown', ev => {
      if (!P.cancion) return;
      o.setPointerCapture(ev.pointerId);
      const t = ev.target.closest('.tirador');
      tirador = t ? t.dataset.t : null;
      ini = tDe(ev); x0 = ev.clientX; mueve = false;
    });
    o.addEventListener('pointermove', ev => {
      if (ini == null) return;
      if (!mueve && Math.abs(ev.clientX - x0) < 8) return;
      mueve = true;
      const t = tDe(ev);
      if (tirador) { E[tirador] = Math.round(t * 100) / 100; if (E.a > E.b) { const x = E.a; E.a = E.b; E.b = x; tirador = tirador === 'a' ? 'b' : 'a'; } }
      else { E.a = Math.min(ini, t); E.b = Math.max(ini, t); }
      pintarZona();
    });
    const fin = ev => {
      if (ini == null) return;
      if (mueve) { if (E.b - E.a < 0.1) E.b = Math.min(P.cancion.dur, E.a + 0.1); E.bucle = true; aplicarBucle(); guardarAjustes(); if (!tirador) P.ir(E.a); }
      else P.ir(tDe(ev));
      ini = null; tirador = null;
    };
    o.addEventListener('pointerup', fin);
    o.addEventListener('pointercancel', () => { ini = null; tirador = null; });
    o.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); P.ir(E.pos - 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); P.ir(E.pos + 1); }
    });
  }

  function textoVel() {
    const c = P.cancion;
    ui.vel.value = Math.round(E.rate * 100);
    ui.velTxt.textContent = Math.round(E.rate * 100) + ' %';
    ui.deck.querySelectorAll('#atajosV [data-r]').forEach(b => b.classList.toggle('activo', +b.dataset.r === Math.round(E.rate * 100)));
    if (c && c.bpm) { ui.bpmAhora.hidden = false; ui.bpmAhora.textContent = tr('Tempo ahora') + ': ' + Math.round(c.bpm * E.rate) + ' BPM'; }
    else ui.bpmAhora.hidden = true;
    document.documentElement.style.setProperty('--giro', (2.4 / Math.max(0.25, E.rate)).toFixed(2) + 's');
  }

  M.on('cancion', c => {
    if (!ui.deck) return;
    ui.deck.hidden = !c;
    if (!c) return;
    ui.titulo.textContent = c.nombre;
    ui.total.textContent = M.tiempo(c.dur);
    verTodo();
    cerrarNombres(); pintarOnda(); pintarBucles(); pintarMarcas(); textoVel();
  });
  M.on('cancion', pintarTonica);
  M.on('pos', pintarPos);
  M.on('pos', pintarSeccion);
  M.on('bucle', pintarZona);
  M.on('velocidad', textoVel);
  M.on('bpm', textoVel);
  M.on('tono', s => {
    const ent = Math.round(s), fino = Math.round((s - ent) * 100);
    ui.tono.value = ent; ui.fino.value = fino;
    ui.tonoTxt.textContent = (ent > 0 ? '+' : '') + ent + (Math.abs(ent) === 1 ? ' ' + tr('semitono') : ' ' + tr('semitonos'));
    ui.finoTxt.textContent = (fino > 0 ? '+' : '') + fino + ' ¢';
    pintarTonica();
  });
  M.on('voz', v => {
    if (!ui.voz || !P.cancion) return;
    const si = P.cancion.estereo;
    ui.voz.disabled = !si; ui.voz.value = si ? v : 0;
    ui.vozTxt.textContent = (si ? v : 0) + ' %';
    ui.vozNota.textContent = tr(si ? 'Baja lo que suena en el centro de la grabación, que suele ser la voz. No la quita del todo y puede llevarse algo más.'
      : 'Esta grabación es mono: no se puede bajar la voz.');
  });
  M.on('sonando', si => {
    ui.tocar.innerHTML = si ? ICO.pausa : ICO.tocar;
    ui.tocar.setAttribute('aria-label', tr(si ? 'Parar' : 'Tocar'));
    document.documentElement.classList.toggle('sonando', si);
  });
  window.addEventListener('pagehide', () => P.guardarCancion());

  M.registrar({
    id: 'reproductor',
    titulo: 'Reproductor',
    icono: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2.5" fill="none" stroke-width="1.8"/><circle cx="8.5" cy="11.5" r="2.4" fill="none" stroke-width="1.8"/><circle cx="15.5" cy="11.5" r="2.4" fill="none" stroke-width="1.8"/></svg>',
    resumen: 'Frena sin cambiar el tono, cambia el tono sin cambiar la velocidad y repite el trozo que quieras.',
    crear
  });
})();
