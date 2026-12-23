/*
 * grabar.js — Practica: grabar encima de la canción (nivel 3).
 *
 * Graba con Web Audio (AudioWorklet), no con MediaRecorder (que falla al reabrir la PWA en iPhone).
 * Un mismo procesador recibe el micrófono y la canción tal como suena (con su velocidad y su tono), así
 * que las dos pistas salen muestra a muestra en el mismo reloj. Solo falta descontar lo que tarda el
 * sonido en salir por el altavoz y volver por el micrófono: se estima con lo que dice el navegador y se
 * puede medir de verdad con «Medir el retraso» (suena un clic y se busca en lo que entra por el micro).
 * Además, al parar, si el micro oyó la canción por el altavoz, el retraso se mide en la propia toma
 * (Grabacion.alinear, común a todas las apps) y se recuerda para este aparato.
 * Las tomas se guardan en IndexedDB del aparato como WAV (la tuya en mono, la canción en estéreo) y se
 * pueden escuchar juntas, con balance, y descargar (tu toma sola o la mezcla).
 * Encima de un vídeo se apunta además qué trozo del vídeo sonaba en cada momento (toma.tramos: velocidad, saltos, vueltas):
 * con eso y el archivo de la canción, video.js monta el vídeo con la mezcla. El vídeo no se guarda otra vez.
 */
(function () {
  'use strict';
  const MAX = 600;   // 10 minutos por toma (Lito, 20-dic)
  const M = window.Musica, P = window.Practica;
  const tr = t => (window.I18N && t ? I18N.t(t) : t);

  const CODIGO = `
class PracticaCaptura extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.mic = []; this.l = []; this.r = []; this.n = 0; this.inicio = -1;
    this.port.onmessage = e => {
      if (e.data === 'on') { this.on = true; this.inicio = -1; }
      else if (e.data === 'off') { this.soltar(); this.on = false; this.port.postMessage({ fin: true }); }
    };
  }
  soltar() {
    if (!this.n) return;
    const une = (lista) => { const o = new Float32Array(this.n); let p = 0; for (const b of lista) { o.set(b, p); p += b.length; } return o; };
    const m = une(this.mic), l = une(this.l), r = une(this.r);
    this.port.postMessage({ mic: m, l, r, inicio: this.inicio }, [m.buffer, l.buffer, r.buffer]);
    this.mic = []; this.l = []; this.r = []; this.n = 0;
  }
  process(inputs) {
    if (!this.on) return true;
    const a = inputs[0] || [], b = inputs[1] || [];
    const len = (a[0] || b[0] || { length: 128 }).length;
    if (this.inicio < 0) this.inicio = currentFrame;
    this.mic.push(a[0] ? a[0].slice() : new Float32Array(len));
    this.l.push(b[0] ? b[0].slice() : new Float32Array(len));
    this.r.push(b[1] ? b[1].slice() : (b[0] ? b[0].slice() : new Float32Array(len)));
    this.n += len;
    if (this.n >= sampleRate / 2) this.soltar();
    return true;
  }
}
registerProcessor('practica-captura', PracticaCaptura);`;

  let modulo = null;
  function cargarModulo(ctx) {
    if (!modulo) modulo = ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([CODIGO], { type: 'text/javascript' })));
    return modulo;
  }

  // ---------- captura ----------
  // Devuelve {parar(): Promise<{mic, l, r, sr, inicio}>}
  async function capturar(flujo, conCancion) {
    const ctx = M.ctx();
    await cargarModulo(ctx);
    const cap = new AudioWorkletNode(ctx, 'practica-captura', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] });
    const mic = ctx.createMediaStreamSource(flujo);
    mic.connect(cap, 0, 0);
    if (conCancion && P.salida) P.salida.connect(cap, 0, 1);
    const pista = ctx.createGain(); pista.connect(cap, 0, 1);   // para el pitido: se graba junto a la canción
    const mudo = ctx.createGain(); mudo.gain.value = 0;
    cap.connect(mudo); mudo.connect(ctx.destination);
    const trozos = [];
    let acabar;
    const fin = new Promise(r => { acabar = r; });
    cap.port.onmessage = e => { if (e.data.fin) acabar(); else trozos.push(e.data); };
    cap.port.postMessage('on');
    return {
      mic, pista,
      async parar() {
        cap.port.postMessage('off');
        await Promise.race([fin, new Promise(r => setTimeout(r, 1500))]);
        try { mic.disconnect(); cap.disconnect(); mudo.disconnect(); pista.disconnect(); if (conCancion && P.salida) P.salida.disconnect(cap); } catch (e) {}
        const n = trozos.reduce((s, t) => s + t.mic.length, 0);
        const out = { mic: new Float32Array(n), l: new Float32Array(n), r: new Float32Array(n), sr: ctx.sampleRate, inicio: trozos.length ? trozos[0].inicio : 0 };
        let p = 0;
        trozos.forEach(t => { out.mic.set(t.mic, p); out.l.set(t.l, p); out.r.set(t.r, p); p += t.mic.length; });
        return out;
      }
    };
  }

  // ---------- retraso ----------
  function retrasoEstimado(flujo) {
    const ctx = M.ctx();
    let s = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    try { const st = flujo.getAudioTracks()[0].getSettings(); if (st.latency) s += st.latency; } catch (e) {}
    return s;
  }
  // sin el ajuste a mano: lo último medido en este aparato (aquí, en una toma o en cualquier app; común,
  // corregido si cambia la salida), si no lo medido aquí antes, si no lo que dice el navegador
  const medidoComun = () => { const G = window.Grabacion; const r = G && G.ajustes && G.ajustes.get().retraso; return r && r.ms > 0 ? r : null; };
  function retrasoBase(flujo) {
    if (medidoComun() && Grabacion.retrasoPrevisto) return Grabacion.retrasoPrevisto(M.ctx());
    const medido = M.ajustes.get('retrasoMedido', null);
    return medido != null ? medido : retrasoEstimado(flujo);
  }
  const ajusteMano = () => M.ajustes.get('retrasoAjuste', 0) / 1000;
  // 20-dic: el retraso ya se mide solo en cada toma; el ajuste a mano de antes sobraría: a 0 una vez
  if (M.ajustes.get('retrasoV', 0) < 2) { M.ajustes.set('retrasoAjuste', 0); M.ajustes.set('retrasoV', 2); }

  // Mide el retraso de ida y vuelta: 6 clics por el altavoz, se buscan en el micrófono
  async function medir() {
    if (grabando) return;
    const ctx = M.ctx();
    if (ctx.state !== 'running') await ctx.resume();
    let flujo;
    try { flujo = await M.microfono.pedir('grabar'); } catch (e) { M.aviso(tr(e.message), 6000); return; }
    ui.medir.disabled = true;
    ui.retrasoTxt.textContent = tr('Escuchando los clics…');
    const c = await capturar(flujo, false);
    const sr = ctx.sampleRate, GOLPES = 6, INT = 0.5;
    const clic = ctx.createBuffer(1, Math.round(sr * 0.02), sr), d = clic.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sr * 0.002));
    const t0 = ctx.currentTime + 0.5, horas = [];
    for (let i = 0; i < GOLPES; i++) {
      const s = ctx.createBufferSource(); s.buffer = clic; s.connect(M.salida); s.start(t0 + i * INT); horas.push(t0 + i * INT);
    }
    await new Promise(r => setTimeout(r, (t0 - ctx.currentTime + GOLPES * INT + 0.4) * 1000));
    const g = await c.parar();
    M.microfono.soltar('grabar');
    ui.medir.disabled = false;
    // para cada clic: primer punto, dentro de 0,6 s, en que el micro supera con claridad al ruido de antes
    const res = [];
    horas.forEach(h => {
      const i0 = Math.round(h * sr) - g.inicio;
      if (i0 < 0) return;
      let ruido = 0;
      for (let i = Math.max(0, i0 - Math.round(sr * 0.1)); i < i0; i++) ruido = Math.max(ruido, Math.abs(g.mic[i]));
      let pico = 0;
      const fin = Math.min(g.mic.length, i0 + Math.round(sr * 0.6));
      for (let i = i0; i < fin; i++) pico = Math.max(pico, Math.abs(g.mic[i]));
      if (pico < 0.01 || pico < ruido * 4) return;
      const umbral = Math.max(ruido * 3, pico * 0.3);
      for (let i = i0; i < fin; i++) if (Math.abs(g.mic[i]) >= umbral) { res.push((i - i0) / sr); break; }
    });
    if (res.length < 3) {
      ui.retrasoTxt.textContent = tr('No se oyeron bien los clics. Quita los auriculares, sube el volumen y prueba otra vez.');
      return;
    }
    res.sort((a, b) => a - b);
    const med = res[Math.floor(res.length / 2)];
    M.ajustes.set('retrasoMedido', med);
    M.ajustes.set('retrasoAjuste', 0);
    // vale para todas las apps de este aparato (metrónomos, Afina, Directo…)
    if (window.Grabacion && Grabacion.ajustes) Grabacion.ajustes.set({ retraso: { ms: Math.round(med * 10000) / 10, salidaMs: Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 10000) / 10 } });
    ui.ajuste.value = 0; pintarAjuste();
    pintarRetraso();
    M.aviso(tr('Retraso medido') + ': ' + Math.round(med * 1000) + ' ms');
  }

  // ---------- acople ----------
  // «Oírme» con el altavoz: el micro recoge lo que sale y se queda un pitido que no para. Señas: casi todo
  // en una sola nota, o el micro a tope. Para no confundirlo con una nota larga se calla «Oírme» un momento: si el
  // micro baja de golpe era acople y se queda apagado; si no, vuelve.
  function vigilarAcople(g) {
    const ctx = M.ctx(), an = ctx.createAnalyser();
    an.fftSize = 2048; an.smoothingTimeConstant = 0; g.c.mic.connect(an);
    const f = new Float32Array(an.frequencyBinCount), x = new Float32Array(an.fftSize);
    const nivel = () => { an.getFloatTimeDomainData(x); let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i]; return Math.sqrt(e / x.length); };
    const unaNota = () => {
      an.getFloatFrequencyData(f);
      let k = 0, todo = 0, pico = 0;
      const p = i => Math.pow(10, f[i] / 10);
      for (let i = 1; i < f.length; i++) { todo += p(i); if (f[i] > f[k] || !k) k = i; }
      for (let i = Math.max(1, k - 3); i <= Math.min(f.length - 1, k + 3); i++) pico += p(i);
      return pico > todo * 0.6;
    };
    let veces = 0, antes = 0, probando = 0, descanso = 0;
    const cada = setInterval(() => {
      const t = ctx.currentTime, n = nivel();
      if (probando) {
        const baja = n < antes * 0.35;
        if (!baja && t < probando) return;   // hasta 1 s: por Bluetooth lo que ya salió tarda en dejar de llegar
        probando = 0;
        if (baja) {
          parar();
          ui.oirme.checked = false; M.ajustes.set('oirme', false);
          M.aviso('✕ ' + tr('Oírme mientras grabo (solo con auriculares)'), 6000);
        } else { g.eco.gain.setTargetAtTime(0.9, t, 0.02); descanso = t + 5; }
        return;
      }
      veces = t > descanso && (n > 0.5 || (n > 0.05 && unaNota())) ? veces + 1 : 0;
      if (veces >= 8) { veces = 0; antes = n; g.eco.gain.setTargetAtTime(0, t, 0.01); probando = t + 1; }
    }, 50);
    function parar() { clearInterval(cada); try { g.eco.disconnect(); g.c.mic.disconnect(an); } catch (e) {} }
    return parar;
  }

  // ---------- grabar ----------
  let grabando = null, reloj = 0, medidor = null;
  async function empezar() {
    const ctx = M.ctx();
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch (e) {} }
    let flujo;
    try { flujo = await M.microfono.pedir('grabar'); } catch (e) { M.aviso(tr(e.message), 6000); return; }
    const conCancion = !!P.cancion;
    if (conCancion) {
      // el motor tiene que existir antes de enganchar su salida
      P.pausa();
    }
    let c;
    try {
      if (conCancion) P.prepararSalida();
      c = await capturar(flujo, conCancion);
    } catch (e) { M.microfono.soltar('grabar'); M.aviso(tr('No se puede grabar en este navegador.'), 6000); return; }
    // oírse (con auriculares)
    let eco = null;
    if (ui.oirme.checked) { eco = ctx.createGain(); eco.gain.value = 0.9; c.mic.connect(eco); }   // suena al acabar el pitido: si no, el pitido daría vueltas
    // nivel del micro
    const an = ctx.createAnalyser(); an.fftSize = 1024; c.mic.connect(an);
    const datos = new Float32Array(an.fftSize);
    grabando = { c, flujo, eco, an, inicio: performance.now(), conCancion, desde: P.estado.pos, rate: P.estado.rate, semis: P.estado.semis, lat: retrasoBase(flujo), tramos: conCancion && P.cancion.video ? [] : null };
    // pitido para cuadrar (común, Grabacion.pitido): suena, y la canción empieza al acabar
    const g0 = grabando, Pit = conCancion && window.Grabacion && Grabacion.pitido;
    if (Pit) {
      ui.grabar.disabled = true;
      ui.grabarTxt.textContent = tr('Pitido para cuadrar') + '…';
      try { g0.pit = await Pit.tocar(ctx, c.pista, 0.3); if (g0.pit) await g0.pit.listo; } catch (e) { console.warn(e); }
      ui.grabar.disabled = false;
      if (grabando !== g0) return;
      g0.inicio = performance.now();
    }
    if (eco) { eco.connect(M.salida); g0.acople = vigilarAcople(g0); }
    if (conCancion) await P.tocar();
    M.despierto(true);
    ui.grabar.classList.add('rojo');
    ui.grabarTxt.textContent = tr('Parar y guardar');
    ui.zona.classList.add('grabando'); M.emitir('grabando', true);
    const pintar = () => {
      if (!grabando) return;
      an.getFloatTimeDomainData(datos);
      let pk = 0; for (let i = 0; i < datos.length; i++) pk = Math.max(pk, Math.abs(datos[i]));
      ui.nivel.style.setProperty('--nivel', Math.min(1, Math.sqrt(pk) * 1.1).toFixed(3));
      const seg = (performance.now() - grabando.inicio) / 1000;
      ui.crono.textContent = M.tiempo(seg) + ' / 10:00';
      if (!grabando.queda && seg >= MAX - 30) { grabando.queda = true; M.aviso(tr('Queda medio minuto')); }
      medidor = requestAnimationFrame(pintar);
    };
    pintar();
    reloj = setTimeout(() => { if (grabando) { M.aviso(tr('Máximo 10 minutos por toma')); parar(); } }, MAX * 1000);
  }

  M.on('tramo', x => {
    if (grabando && grabando.tramos) grabando.tramos.push(x ? { t: x.t0, pos: x.pos, rate: x.rate, a: x.a, b: x.b } : { t: M.ctx().currentTime, fin: true });
  });

  async function parar() {
    const g = grabando; if (!g) return;
    grabando = null;
    clearTimeout(reloj); cancelAnimationFrame(medidor);
    if (g.acople) g.acople();   // también calla «Oírme», para que el pitido final no dé vueltas
    if (g.conCancion) P.pausa();
    let pitFin = null;
    if (g.pit) {
      ui.grabar.disabled = true;
      try { pitFin = await Grabacion.pitido.tocar(M.ctx(), g.c.pista); if (pitFin) await pitFin.oido(g.lat); } catch (e) { console.warn(e); }
      ui.grabar.disabled = false;
    }
    const r = await g.c.parar();
    try { if (g.eco) g.eco.disconnect(); g.an.disconnect(); } catch (e) {}
    M.microfono.soltar('grabar');
    M.despierto(false);
    ui.grabar.classList.remove('rojo');
    ui.grabarTxt.textContent = tr('Grabar');
    ui.zona.classList.remove('grabando'); M.emitir('grabando', false);
    ui.nivel.style.setProperty('--nivel', 0);
    // con el pitido: retraso medido, deriva corregida y las pistas recortadas entre los dos pitidos
    let latPit = null, quitado = 0;
    if (g.pit) {
      const i = t => Math.round(t * r.sr) - r.inicio;
      const c = Grabacion.pitido.cuadrar(r.mic, r.l, r.sr, i(g.pit.t), pitFin ? i(pitFin.t) : null, g.lat, (M.ctx().outputLatency || 0) + (M.ctx().baseLatency || 0));
      latPit = c.seg;
      quitado = c.desde;
      const cola = Math.round((latPit == null ? g.lat : latPit) * r.sr);
      r.mic = c.mic.slice(c.desde, c.hasta + cola);
      r.l = r.l.slice(c.desde, c.hasta); r.r = r.r.slice(c.desde, c.hasta);
      if (latPit != null) pintarRetraso();
    }
    if (r.mic.length < r.sr * 0.3) { M.aviso(tr('Toma demasiado corta')); return; }
    // alinear: lo que entra por el micro llega «lat» segundos después de la canción que se oía.
    // Si el micro oyó la canción por el altavoz, se mide en la propia toma (lo más fiable).
    let latSeg = latPit == null ? g.lat : latPit;
    if (!g.pit && g.conCancion && window.Grabacion && Grabacion.alinear) {
      const fuente = new Float32Array(r.l.length);
      for (let i = 0; i < fuente.length; i++) fuente[i] = (r.l[i] + r.r[i]) / 2;
      const t = { sr: r.sr, fuente, mic: r.mic, latencia: g.lat, salida: (M.ctx().outputLatency || 0) + (M.ctx().baseLatency || 0) };
      if (await Grabacion.alinear(t)) {
        latSeg = t.latencia;
        pintarRetraso();   // alinear la recuerda como la de este aparato
      }
    }
    const lat = Math.min(r.mic.length - 1, Math.max(0, Math.round((latSeg + ajusteMano()) * r.sr)));
    const n = r.mic.length - lat;
    const mic = r.mic.slice(lat, lat + n);
    // subir la toma hasta casi el máximo (los micros sin control de ganancia graban flojo)
    let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(mic[i]));
    const gan = pk > 0.001 ? Math.min(8, 0.89 / pk) : 1;
    if (gan > 1.05) for (let i = 0; i < n; i++) mic[i] *= gan;
    const cuantas = (await M.db.todos('tomas').catch(() => [])).filter(t => t.cancionId === (P.cancion ? P.cancion.id : null)).length;
    const toma = {
      id: 't' + Date.now().toString(36),
      cancionId: g.conCancion ? P.cancion.id : null,
      cancionNombre: g.conCancion ? P.cancion.nombre : null,
      nombre: tr('Toma') + ' ' + (cuantas + 1),
      fecha: Date.now(), sr: r.sr, dur: n / r.sr,
      desde: g.desde, rate: g.rate, semis: g.semis,
      tramos: g.tramos && g.tramos.some(x => !x.fin) ? g.tramos.map(x => Object.assign({}, x, { t: x.t - (r.inicio + quitado) / r.sr })) : null,
      mic: M.aWav([mic], r.sr),
      cancion: g.conCancion ? M.aWav([r.l.subarray(0, n), r.r.subarray(0, n)], r.sr) : null
    };
    try { await M.db.guardar('tomas', toma); }
    catch (e) { M.aviso(tr('No queda sitio en este aparato para guardar la toma: se descarga.'), 6000); M.descargar(toma.mic, nombreArchivo(toma) + '.wav'); return; }
    if (+ui.balance.value < 10) ponerBalance(50);   // la toma recién hecha tiene que oírse
    M.aviso(tr('Toma guardada') + (latPit != null ? ' · ' + tr('Cuadrado con el pitido') + ': ' + Math.round(latPit * 1000) + ' ms' : ''));
    // sin medida ninguna todavía: cómo hacerlo con auriculares (basta una vez)
    if (g.pit && latPit == null && !medidoComun()) M.aviso(tr('El micro no oyó el pitido. Con auriculares, acerca uno al micro al empezar: basta con hacerlo una vez.'), 8000);
    listar();
  }

  // ---------- tomas ----------
  let sonandoToma = null;
  function decodificar(blob) {
    const ctx = M.ctx();
    return blob.arrayBuffer().then(ab => new Promise((ok, mal) => { const p = ctx.decodeAudioData(ab, ok, mal); if (p && p.then) p.then(ok, mal); }));
  }
  function pintarBalance() { const v = +ui.balance.value; ui.balCa.textContent = 100 - v + ' %'; ui.balYo.textContent = v + ' %'; }
  function ponerBalance(v) { ui.balance.value = v; M.ajustes.set('balance', v); pintarBalance(); }
  function balance() { const v = +ui.balance.value / 100; return { cancion: Math.min(1, 2 * (1 - v)), yo: Math.min(1, 2 * v) }; }

  async function escuchar(t, li) {
    pararToma();
    P.pausa();
    const ctx = M.ctx();
    if (ctx.state !== 'running') await ctx.resume();
    const [bm, bc] = await Promise.all([decodificar(t.mic), t.cancion ? decodificar(t.cancion) : null]);
    const b = balance();
    const gYo = ctx.createGain(), gCa = ctx.createGain();
    gYo.gain.value = b.yo; gCa.gain.value = t.cancion ? b.cancion : 0;
    gYo.connect(M.salida); gCa.connect(M.salida);
    const cuando = ctx.currentTime + 0.08;
    const fuentes = [];
    const sm = ctx.createBufferSource(); sm.buffer = bm; sm.connect(gYo); sm.start(cuando); fuentes.push(sm);
    if (bc) { const sc = ctx.createBufferSource(); sc.buffer = bc; sc.connect(gCa); sc.start(cuando); fuentes.push(sc); }
    sonandoToma = { fuentes, gYo, gCa, li };
    li.classList.add('sonando');
    li.querySelector('.oir').textContent = tr('Parar');
    sm.onended = () => { if (sonandoToma && sonandoToma.fuentes[0] === sm) pararToma(); };
    if (window.Movil) Movil.sonando(true, t.nombre);
  }
  function pararToma() {
    const s = sonandoToma; if (!s) return;
    sonandoToma = null;
    s.fuentes.forEach(f => { try { f.onended = null; f.stop(); } catch (e) {} });
    try { s.gYo.disconnect(); s.gCa.disconnect(); } catch (e) {}
    s.li.classList.remove('sonando');
    s.li.querySelector('.oir').textContent = tr('Escuchar');
    if (window.Movil) Movil.sonando(false);
  }
  M.on('parar-todo', pararToma);
  M.on('sonando', si => { if (si) pararToma(); });

  function nombreArchivo(t) {
    const f = new Date(t.fecha);
    const p = n => String(n).padStart(2, '0');
    return ((t.cancionNombre ? t.cancionNombre + ' - ' : '') + t.nombre + ' ' + f.getFullYear() + p(f.getMonth() + 1) + p(f.getDate()) + '-' + p(f.getHours()) + p(f.getMinutes())).replace(/[\\/:*?"<>|]+/g, '_');
  }

  async function mezclaPcm(t) {
    const [bm, bc] = await Promise.all([decodificar(t.mic), t.cancion ? decodificar(t.cancion) : null]);
    const b = balance(), n = bm.length, L = new Float32Array(n), R = new Float32Array(n);
    const m = bm.getChannelData(0);
    const cl = bc ? bc.getChannelData(0) : null, cr = bc ? bc.getChannelData(bc.numberOfChannels > 1 ? 1 : 0) : null;
    let pk = 0;
    for (let i = 0; i < n; i++) {
      L[i] = m[i] * b.yo + (cl && i < cl.length ? cl[i] * b.cancion : 0);
      R[i] = m[i] * b.yo + (cr && i < cr.length ? cr[i] * b.cancion : 0);
      pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
    }
    if (pk > 0.98) { const k = 0.98 / pk; for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k; } }
    return { canales: [L, R], sr: bm.sampleRate };
  }
  const mezcla = t => mezclaPcm(t).then(m => M.aWav(m.canales, m.sr));

  // La imagen del vídeo original, por donde iba al grabar, con la mezcla tal como esté el balance
  function videoDe(t) {
    pararToma(); P.pausa();
    const archivo = P.cancion.archivo;
    Video.panel({ nombre: nombreArchivo(t), preparar: async (progreso, senal) => Video.montar(Object.assign({ archivo, tramos: t.tramos, progreso, senal }, await mezclaPcm(t))) });
  }

  // Lito, 20-dic: la toma (con la canción, como suena la mezcla) pasa a «Mis grabaciones», que ven
  // todas las apps: cantar encima en Afina, mandarla por WhatsApp… Allí se guarda en mono.
  async function aMisGrabaciones(t) {
    const b = await decodificar(t.cancion ? await mezcla(t) : t.mic);
    const pcm = new Float32Array(b.length);
    for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) pcm[i] += d[i] / b.numberOfChannels; }
    return window.Grabacion.biblioteca.guardar({ nombre: (t.cancionNombre ? t.cancionNombre + ' · ' : '') + t.nombre, pcm, sr: b.sampleRate,
      datos: t.cancionNombre ? { cancion: t.cancionNombre } : null });
  }

  async function listar() {
    if (!ui.lista) return;
    let todas = [];
    try { todas = await M.db.todos('tomas'); } catch (e) {}
    const id = P.cancion ? P.cancion.id : null;
    const ver = todas.filter(t => t.cancionId === id).sort((a, b) => b.fecha - a.fecha);
    ui.lista.innerHTML = '';
    ui.vacio.hidden = !!ver.length;
    ui.vacio.textContent = id ? tr('Aún no hay tomas de esta canción.') : tr('Sin canción abierta, se graba solo el micrófono.');
    ver.forEach(t => {
      const f = new Date(t.fecha);
      const li = M.el(`<li>
        <div class="toma-cab"><b dir="auto"></b><span translate="no">${M.tiempo(t.dur).replace(/\.\d$/, '')} · ${f.toLocaleDateString()} ${f.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${t.cancion && Math.abs(t.rate - 1) > 0.005 ? ' · ' + Math.round(t.rate * 100) + ' %' : ''}</span></div>
        <div class="toma-botones">
          <button type="button" class="boton oir">Escuchar</button>
          <button type="button" class="boton bajar-yo">Tu toma (WAV)</button>
          ${t.cancion ? '<button type="button" class="boton bajar-mezcla">Mezcla (WAV)</button>' : ''}
          ${t.tramos && P.cancion && P.cancion.video && window.Video && Video.montar ? '<button type="button" class="boton de-video">Vídeo con tu toma</button>' : ''}
          ${window.Grabacion ? '<button type="button" class="boton a-mis">A Mis grabaciones</button>' : ''}
          <button type="button" class="borrar" aria-label="Borrar">×</button>
        </div></li>`);
      li.querySelector('b').textContent = t.nombre;
      li.querySelector('.oir').addEventListener('click', () => (sonandoToma && sonandoToma.li === li ? pararToma() : escuchar(t, li)));
      li.querySelector('.bajar-yo').addEventListener('click', () => M.descargar(t.mic, nombreArchivo(t) + '.wav'));
      const bm = li.querySelector('.bajar-mezcla');
      if (bm) bm.addEventListener('click', async () => { bm.disabled = true; try { M.descargar(await mezcla(t), nombreArchivo(t) + ' (' + tr('mezcla') + ').wav'); } finally { bm.disabled = false; } });
      const dv = li.querySelector('.de-video');
      if (dv) dv.addEventListener('click', () => videoDe(t));
      const am = li.querySelector('.a-mis');
      if (am) am.addEventListener('click', async () => {
        am.disabled = true;
        try { await aMisGrabaciones(t); M.aviso(tr('Guardada en Mis grabaciones')); am.textContent = '✓ ' + tr('A Mis grabaciones'); }
        catch (e) { console.error(e); am.disabled = false; M.aviso(tr('No queda sitio en este aparato para guardar la toma: se descarga.'), 6000); M.descargar(t.mic, nombreArchivo(t) + '.wav'); }
      });
      li.querySelector('.borrar').addEventListener('click', async () => {
        if (!confirm(tr('¿Borrar esta toma?'))) return;
        if (sonandoToma && sonandoToma.li === li) pararToma();
        await M.db.borrar('tomas', t.id); listar();
      });
      ui.lista.appendChild(li);
    });
  }

  // al borrar una canción, se van sus tomas
  M.on('cancion-borrada', async id => {
    const todas = await M.db.todos('tomas').catch(() => []);
    for (const t of todas) if (t.cancionId === id) await M.db.borrar('tomas', t.id).catch(() => {});
    listar();
  });

  // ---------- interfaz ----------
  let ui = {};
  function pintarRetraso() {
    const c = medidoComun();
    const medido = c ? c.ms / 1000 : M.ajustes.get('retrasoMedido', null);
    ui.retrasoTxt.textContent = medido != null
      ? tr('Retraso medido') + ': ' + Math.round(medido * 1000) + ' ms'
      : tr('Retraso sin medir: se usa lo que dice el navegador.');
  }
  function pintarAjuste() { ui.ajusteTxt.textContent = (ui.ajuste.value > 0 ? '+' : '') + ui.ajuste.value + ' ms'; }

  function crear(cuerpo) {
    cuerpo.innerHTML = `
<div class="grabar" id="zonaGrabar">
  <p class="nota consejo">Con auriculares: si no, el micrófono recoge también la canción.</p>
  <div class="grabar-fila">
    <button type="button" class="boton-grabar" id="bGrabar"><span class="punto" aria-hidden="true"></span><span id="bGrabarTxt">Grabar</span></button>
    <div class="nivel" id="nivel" aria-hidden="true"><i></i></div>
    <span class="crono" id="crono" translate="no">0:00.0</span>
  </div>
  <p class="nota">Máximo 10 minutos por toma</p>
  <p class="nota">Empieza a sonar la canción desde donde esté (o desde A si repites un trozo) y se graba a la vez lo que toques o cantes.</p>
  <label class="si"><input type="checkbox" id="oirme"> <span>Oírme mientras grabo (solo con auriculares)</span></label>
  ${window.Grabacion && Grabacion.enchufarPitido ? `<label class="si"><input type="checkbox" class="gr-pit"> <span>Pitido para cuadrar</span></label>
  <p class="nota">Suena un momento al empezar y al acabar para cuadrar lo tuyo con la base. No queda en la grabación.</p>` : ''}

  <h3 class="sub">Tus tomas</h3>
  <div class="balance"><span class="bal"><span>Canción</span><output id="balCa" translate="no"></output></span><input type="range" id="balance" min="0" max="100" value="50" aria-label="Balance entre la canción y tu toma"><span class="bal"><span>Tú</span><output id="balYo" translate="no"></output></span></div>
  <ul class="tomas" id="tomas"></ul>
  <p class="nota" id="tomasVacio"></p>

  <details class="retraso">
    <summary>Ajustar el retraso</summary>
    <p class="nota">Si tu toma suena un poco detrás de la canción, mide el retraso: quita los auriculares, sube el volumen y deja el aparato en silencio unos segundos.</p>
    <p><button type="button" class="boton" id="bMedir">Medir el retraso</button> <span id="retrasoTxt" class="nota"></span></p>
    <div class="fila-fina"><label for="ajuste">Ajuste a mano</label><input type="range" id="ajuste" min="-150" max="150" step="5" value="0"><output id="ajusteTxt" translate="no">0 ms</output></div>
  </details>
</div>`;
    const $ = id => cuerpo.querySelector('#' + id);
    ui = { zona: $('zonaGrabar'), grabar: $('bGrabar'), grabarTxt: $('bGrabarTxt'), nivel: $('nivel'), crono: $('crono'), oirme: $('oirme'),
      balance: $('balance'), balCa: $('balCa'), balYo: $('balYo'), lista: $('tomas'), vacio: $('tomasVacio'), medir: $('bMedir'), retrasoTxt: $('retrasoTxt'), ajuste: $('ajuste'), ajusteTxt: $('ajusteTxt') };
    ui.grabar.addEventListener('click', () => (grabando ? parar() : empezar()));
    if (window.Grabacion && Grabacion.enchufarPitido) Grabacion.enchufarPitido(cuerpo);
    ui.oirme.checked = M.ajustes.get('oirme', false);
    ui.oirme.addEventListener('change', () => M.ajustes.set('oirme', ui.oirme.checked));
    // un toque sin querer al bajar por la página lo dejaba a cero para siempre y la toma no se oía: a un extremo no se recuerda
    const bal = M.ajustes.get('balance', 50);
    ponerBalance(bal < 10 || bal > 90 ? 50 : bal);
    ui.balance.addEventListener('input', () => {
      M.ajustes.set('balance', +ui.balance.value); pintarBalance();
      if (sonandoToma) { const b = balance(); sonandoToma.gYo.gain.value = b.yo; sonandoToma.gCa.gain.value = b.cancion; }
    });
    ui.medir.addEventListener('click', medir);
    ui.ajuste.value = M.ajustes.get('retrasoAjuste', 0);
    ui.ajuste.addEventListener('input', () => { M.ajustes.set('retrasoAjuste', +ui.ajuste.value); pintarAjuste(); });
    pintarAjuste(); pintarRetraso();
    listar();
  }

  M.on('cancion', () => { if (grabando) parar(); listar(); });
  M.on('oculta', () => { if (grabando) parar(); });

  M.registrar({
    id: 'grabar',
    titulo: 'Grabar encima',
    icono: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke-width="1.8"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke-width="1.8"/></svg>',
    resumen: 'Graba lo que tocas o cantas mientras suena la canción, escúchalo junto a ella y descárgalo en WAV. No se sube a ningún sitio.',
    crear
  });
})();
