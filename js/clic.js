/*
 * clic.js — Practica: clic encima de la canción, en un solo oído (nivel 3). Todo el trabajo lo hace pista.js (musica-comun):
 * aquí solo se une a la canción abierta. Lo elegido se guarda con ella y Directo lo usa al lanzarla en el escenario.
 */
(function () {
  'use strict';
  const M = window.Musica, P = window.Practica;
  let ui = null, ed = null;
  function pintar(c) {
    if (!ui) return;
    if (ed) { ed.parar(); ed = null; }
    P.clic(c && c.pista);
    ui.editor.textContent = '';
    ui.falta.hidden = !!c;
    if (!c) return;
    ed = Pista.editor(ui.editor, {
      pista: c.pista, bpm: c.bpm, nombre: c.nombre, clase: 'boton', buffer: async () => c.buffer, antes: P.pausa,
      guardar(p) {
        c.pista = p;
        if (P.cancion === c) P.clic(p);
        if (c.guardable) Pista.canciones.ponerPista(c.id, p).catch(e => console.warn(e));
      }
    });
  }
  M.on('cancion', pintar);
  const callar = () => { if (ed) ed.callar(); };
  M.on('sonando', si => { if (si) callar(); });
  M.on('parar-todo', callar);

  M.registrar({
    id: 'clic',
    titulo: 'Clic en un oído',
    icono: '<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4.5" height="6.5" rx="1.6"/><rect x="16.5" y="14" width="4.5" height="6.5" rx="1.6" fill="currentColor"/></svg>',
    resumen: 'Toca encima de tu base: la música por un lado y el clic por el otro.',
    crear(caja) {
      caja.innerHTML = '<p class="nota falta">Abre una canción en el reproductor para ponerle clic.</p><div class="clic-editor"></div><h3 class="sub">Oído del clic</h3><div class="clic-oidos"></div>';
      ui = { falta: caja.querySelector('.falta'), editor: caja.querySelector('.clic-editor') };
      Pista.oidos(caja.querySelector('.clic-oidos'), { clase: 'boton', antes: P.pausa });
      pintar(P.cancion);
    }
  });
})();
