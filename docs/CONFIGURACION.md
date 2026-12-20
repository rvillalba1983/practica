# Configuración de Practica

Lo que hay que configurar fuera del código para que Practica funcione. Aquí no hay claves ni secretos.
La configuración común a todas las apps (Supabase, Google, Redirect URLs, cómo rehacerlo todo desde cero) está en [musica-comun/docs/CONFIGURACION.md](https://github.com/rvillalba1983/musica-comun/blob/main/docs/CONFIGURACION.md) y todo el SQL en [musica-comun/supabase/](https://github.com/rvillalba1983/musica-comun/blob/main/supabase/README.md).

## GitHub Pages

- Web: https://rvillalba1983.github.io/practica/
- Settings → Pages → Deploy from a branch → `main` / (root). Sin GitHub Actions ni secretos.
- Necesita que `musica-comun` esté publicado en el mismo dominio: carga el código común desde `/musica-comun/v1/…`.

## Supabase

- No tiene login ni guarda datos en Supabase. Solo envía métricas de uso anónimas (las carga `sello.js` desde musica-comun; SQL en `musica-comun/supabase/metricas.sql`, ya ejecutado). Nada que configurar.

## En el navegador

- Claves de `localStorage` con prefijo `musica-practica` (no cambiarlo nunca: se perderían los ajustes guardados).
