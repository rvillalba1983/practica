/*
 * config.js — Lo propio de Practica (nivel 3). El código común está en /musica-comun/v1/.
 */
window.MusicaApp = {
  web: 'practica',
  nombre: 'Practica',
  prefijo: 'musica-practica',       // claves del navegador: no cambiarlo nunca
  instalarTitulo: 'Instala Practica en tu ordenador o móvil; funciona sin conexión',

  // Utilidades que salen, en este orden (ids de Musica.registrar)
  herramientas: ['reproductor', 'tempo', 'clic', 'grabar', 'notas'],
  // Una por pantalla, con menú abajo en el móvil (menu-abajo.js); las de «mas» van dentro de «Más»
  menuAbajo: { nombres: { reproductor: 'Canción', grabar: 'Grabar', notas: 'A notas' }, mas: ['clic'] },

  notacion: null,                   // 'latina' (Do Re Mi), 'anglo' (C D E) o null = según el idioma
  velocidadMin: 0.25,               // velocidad más lenta (25 %)
  velocidadMax: 1.5,                // más rápida (150 %)
  tonoMax: 12                       // semitonos arriba y abajo
};
window.MusicaApp.version = ((document.currentScript && document.currentScript.src) || '').split('v=')[1] || '1';   // los diccionarios i18n/ van con la versión de config.js
