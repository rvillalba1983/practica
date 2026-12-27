# Configuración de Practica

Lo que hay que configurar fuera del código para que Practica funcione. Aquí no hay claves ni secretos.
La configuración común a todas las apps (Supabase, Google, Redirect URLs, cómo rehacerlo todo desde cero) está en [musica-comun/docs/CONFIGURACION.md](https://github.com/rvillalba1983/musica-comun/blob/main/docs/CONFIGURACION.md) y todo el SQL en [musica-comun/supabase/](https://github.com/rvillalba1983/musica-comun/blob/main/supabase/README.md).

## GitHub Pages

- Web: https://rvillalba1983.github.io/practica/
- Settings → Pages → Deploy from a branch → `main` / (root): se publica solo al fusionar en `main`, sin secretos. Los GitHub Actions del repo son solo comprobaciones (CI, licencias, seguridad y SBOM).
- Necesita que `musica-comun` esté publicado en el mismo dominio: carga el código común desde `/musica-comun/v1/…`.

## Supabase

- No tiene login. Usa Supabase solo a través del código común, con el SQL ya ejecutado y nada que configurar:
  - métricas de uso anónimas (`metricas.sql`; las carga `sello.js`);
  - enlaces cortos, solo cuando alguien comparte un enlace o un QR demasiado largo (`enlaces-cortos.sql`);
  - avisos para practicar, solo si la persona los activa en «Mi práctica» (`avisos.sql`).

## En el navegador

- Claves de `localStorage` con prefijo `musica-practica` (no cambiarlo nunca: se perderían los ajustes guardados).
