# Practica

Reproductor para practicar con tus canciones: frena sin cambiar el tono, cambia el tono sin cambiar la
velocidad (±12 semitonos y ajuste fino), repite un trozo A-B (con zoom, trozos guardados y «acelerar en
cada vuelta»), saca el tempo de la canción (y con toques) y graba encima: tu toma y la canción quedan
alineadas y se descargan en WAV (tu toma sola o la mezcla). Las canciones y las tomas se quedan en el
aparato (IndexedDB): no se sube nada. PWA: funciona sin conexión en ordenador y móvil. 62 idiomas.

Web: https://rvillalba1983.github.io/practica/

Usa el código común de [musica-comun](https://github.com/rvillalba1983/musica-comun)
(`/musica-comun/v1/base/` y `/musica-comun/v1/utilidades/`). Lo propio de Practica:
`js/config.js` (window.MusicaApp), `js/reproductor.js`, `js/tempo.js`, `js/grabar.js`, `js/notas.js`, `js/notas-acordes.js`, `css/estilo.css`,
`img/` e `i18n/` (diccionarios: clave = texto en español).

`js/lib/signalsmith-stretch.js` es [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)
1.3.2 (MIT) con un arreglo para pasarle la canción por tramos: ver `js/lib/LICENCIA-signalsmith.txt`.

Probar en local: servir la carpeta que contiene este repo y `musica-comun` (`python3 -m http.server 8765`)
y abrir `http://localhost:8765/practica/`.

## Configuración

Pages y lo demás que se configura fuera del código: [docs/CONFIGURACION.md](docs/CONFIGURACION.md).

## Licencia

El código propio de este proyecto se publica bajo la **BSD Zero Clause License
(0BSD)**: puedes usarlo, copiarlo, modificarlo, venderlo e incluirlo en productos
cerrados sin pedir permiso, sin pagar y sin tener que citar al autor. Ver [LICENSE](LICENSE).

Las dependencias y recursos de terceros (tipografías, sonidos, librerías, voces…)
**mantienen su propia licencia**: ver [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
