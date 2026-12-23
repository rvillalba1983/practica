/*
 * mini.js — Practica: la canción sigue a mano al ir a otra utilidad (nivel 3). Con una canción abierta y fuera de «Canción»,
 * una tira abajo con tocar / parar, el nombre y el tiempo; al tocar el nombre se vuelve a la canción.
 * Marca además en el menú (menu-abajo.js) dónde hay algo en marcha: la canción sonando o una toma grabándose.
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica, tr = t => (window.I18N ? I18N.t(t) : t);
  const TOCAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"/></svg>';
  const PAUSA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"/></svg>';
  let tira = null;
  const $ = s => tira.querySelector(s);

  function crear() {
    tira = document.createElement('div');
    tira.className = 'mini'; tira.hidden = true;
    tira.innerHTML = '<i class="mini-pos" aria-hidden="true"></i><div class="mini-fila"><button type="button" class="mini-tocar"></button>'
      + '<a class="mini-ir" href="#h-reproductor"><b translate="no"></b><span translate="no"></span></a></div>';
    $('.mini-tocar').addEventListener('click', () => P.alternar());
    document.body.append(tira);
    const alto = () => document.documentElement.style.setProperty('--sobre-menu', (tira.hidden ? 0 : tira.offsetHeight) + 'px');
    new ResizeObserver(alto).observe(tira);
    sonando(P.estado.sonando); ver();
  }
  function ver() {
    if (!tira) return;
    const c = P.cancion;
    tira.hidden = !c || M.seccion() === 'reproductor';
    if (c) { $('b').textContent = c.nombre; pos(P.estado.pos); }
  }
  function pos(t) {
    if (!tira || tira.hidden || !P.cancion) return;
    $('.mini-ir span').textContent = M.tiempo(t) + ' / ' + M.tiempo(P.cancion.dur);
    $('.mini-pos').style.width = Math.min(100, 100 * t / P.cancion.dur) + '%';
  }
  function sonando(si) {
    if (!tira) return;
    $('.mini-tocar').innerHTML = si ? PAUSA : TOCAR;
    $('.mini-tocar').setAttribute('aria-label', tr(si ? 'Parar' : 'Tocar'));
    M.marcarSeccion('reproductor', si);
  }
  // la primera 'seccion' llega cuando el menú ya está puesto
  M.on('seccion', () => { if (tira) ver(); else setTimeout(crear, 0); });
  M.on('cancion', ver);
  M.on('pos', pos);
  M.on('sonando', sonando);
  M.on('grabando', si => { if (tira) M.marcarSeccion('grabar', si); });
})();
