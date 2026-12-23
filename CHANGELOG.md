# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y
[SemVer](https://semver.org/lang/es/).

## [Sin publicar]

### Corregido
- «Abrir de Mis grabaciones»: ahora se pueden borrar las grabaciones desde la lista.
- «Pasar a notas» decía que no oía nada con la voz floja o con un golpe al tocar el móvil. Además, ahora se ve el nivel del micro al grabar y, si no salen notas, se puede oír lo grabado.
- «Tus tomas»: el balance podía quedarse todo en la canción (un toque sin querer se recordaba para siempre) y la toma no se oía ni en la mezcla ni en el vídeo. Ahora se ve el tanto por ciento de cada lado, un extremo no se recuerda y al guardar una toma nunca se queda a cero.
- «Oírme mientras grabo» sin auriculares se acoplaba y dejaba un pitido continuo: ahora se detecta y se apaga solo, y no suena durante el pitido de cuadrar.
- El interruptor «Pitido para cuadrar» está a la vista, junto a «Oírme mientras grabo».

### Añadido
- Una herramienta por pantalla, con menú fijo abajo en el móvil y cabecera pequeña. La canción sigue sonando al cambiar y queda a mano en una tira con tocar / parar (`js/mini.js`).
- «Pasar a notas»: metrónomo opcional al grabar (la melodía sale cuadrada a compás, con barras, y se puede volver al ritmo libre) y ocho afinaciones de guitarra.
- «Pasar a notas»: lo corregido se guarda solo con la grabación, la tablatura se copia o se guarda como texto y como MIDI, y se envía a Directo como canción nueva.
- «Pasar a notas»: las notas se corrigen a mano (subir, bajar, partir, unir, borrar y deshacer), salen dos propuestas de acordes que se oyen con la melodía y se pueden cambiar, y el círculo de quintas enseña en qué tonos encaja. De momento solo en español e inglés.
- «Pasar a notas»: tararea una melodía (o toca la guitarra nota a nota) y sale en notas y en tablatura, para oír la voz y la guitarra a la vez, con zona del mástil y cejilla a elegir. Hasta un minuto por tarareo; lo grabado queda en Mis grabaciones. De momento solo en español e inglés.
- «Vídeo con tu toma»: al grabar encima de un vídeo, junta la imagen original con la mezcla (con el balance elegido) en un MP4 para compartir o guardar. Sigue la velocidad, los saltos y las vueltas de cuando grabaste.
- Vídeo: al abrir un vídeo se ve su imagen a la vez que el sonido, también al frenar, saltar y repetir un trozo. Se puede ver en grande, ocultar, y se queda en pequeño en una esquina al bajar por la página. Practica sale también al compartir un vídeo desde otra app (Android, instalada).
- Pitido para cuadrar: al grabar encima suena un pitido corto antes y después, que mide el retraso y se recorta solo. Se puede apagar en «Ajustar el retraso».
- «Clic en un oído»: pone un clic encima de la canción abierta, la música por un lado y el clic por el otro, con cuenta de entrada. Funciona también al frenar, cambiar el tono y en bucle. Avisa si el tempo de la grabación cambia y se puede descargar (pieza común `pista.js` de musica-comun).
- Secciones: marca dónde empieza cada parte de la canción (estrofa, estribillo…), salta a ella o repítela con un toque (tecla M).
- «Bajar la voz»: resta lo que está en el centro de la grabación estéreo y conserva graves y agudos. No es separación con IA.
- Atajos del icono (Android y ordenador): Grabar encima, Tempo de una canción, Mi práctica.
- Al abrir una canción que venía sin audio en una copia de seguridad, recupera sus bucles, tempo y tono.
- Licencia 0BSD y documentación del Open Source Starter Kit.
