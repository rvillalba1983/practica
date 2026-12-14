/* sw.js — Service worker de Practica: todo el trabajo lo hace el común (/musica-comun/v1/base/sw-base.js). */
self.MUSICA_SW = { cache: 'practica-', fijos: [] };
importScripts('/musica-comun/v1/base/sw-base.js');
