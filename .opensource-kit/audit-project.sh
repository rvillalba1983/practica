#!/usr/bin/env bash
# Auditoría legal y técnica de un repositorio (Open Source Starter Kit, 0BSD).
# Uso: audit-project.sh [carpeta]   -> informe Markdown por la salida estándar.
# Código de salida: 2 si hay problemas CRÍTICOS, 0 en otro caso.
# Opcional: SPDX_JSON=licenses.json (lista oficial SPDX) para validar identificadores.
# Solo lee: no modifica nada ni envía datos a ningún sitio.
set -u
DIR="${1:-.}"; cd "$DIR" || exit 1
NOMBRE="$(basename "$(pwd)")"
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  archivos() { git ls-files -co --exclude-standard; }
else
  archivos() { find . -type f -not -path './.git/*' -not -path '*/node_modules/*' | sed 's|^\./||'; }
fi
LISTA="$(archivos | grep -vE '^(\.opensource-kit/|informe-auditoria\.md$)|(^|/)(opensource/scripts/|audit-project\.(sh|ps1)$)')"
declare -a CRIT=() ALTO=() MEDIO=() BAJO=()
add() { local n="$1"; shift; case "$n" in C) CRIT+=("$*");; A) ALTO+=("$*");; M) MEDIO+=("$*");; B) BAJO+=("$*");; esac; }
hay() { printf '%s\n' "$LISTA" | grep -E "$1"; }
cuenta() { printf '%s\n' "$LISTA" | grep -cE "$1"; }
tiene_texto() { [ -n "$LISTA" ] && printf '%s\n' "$LISTA" | tr '\n' '\0' | xargs -0 grep -lIE "$1" 2>/dev/null; }

# 1. Tecnología y estructura
TEC=()
[ -f package.json ] && TEC+=("Node/JavaScript")
[ -f tsconfig.json ] && TEC+=("TypeScript")
[ -f angular.json ] && TEC+=("Angular")
{ [ -f pom.xml ] || [ -f build.gradle ] || [ -f build.gradle.kts ]; } && TEC+=("Java/JVM")
grep -qs spring-boot pom.xml build.gradle build.gradle.kts && TEC+=("Spring Boot")
{ [ -f pyproject.toml ] || [ -f requirements.txt ] || [ -f setup.py ]; } && TEC+=("Python")
[ -f project.godot ] && TEC+=("Godot/GDScript")
[ -f index.html ] || [ "$(cuenta '\.html$')" -gt 0 ] && TEC+=("Web (HTML/CSS/JS)")
[ -f manifest.webmanifest ] || [ -f manifest.json ] && TEC+=("PWA")
[ -d android ] || [ -d ios ] && TEC+=("Móvil")
[ ${#TEC[@]} -eq 0 ] && TEC+=("Desconocida")
BUILD="ninguna (sitio estático)"; TESTS="no detectados"
[ -f package.json ] && BUILD="npm" && grep -q '"test"' package.json && TESTS="npm test"
[ -f pom.xml ] && BUILD="Maven" && TESTS="mvn verify"
[ -f build.gradle ] || [ -f build.gradle.kts ] && BUILD="Gradle" && TESTS="gradle test"
[ -f pyproject.toml ] && BUILD="pip/pyproject"
[ "$(cuenta '(^|/)(tests?|pruebas|spec)/')" -gt 0 ] && [ "$TESTS" = "no detectados" ] && TESTS="carpeta de pruebas sin ejecutor estándar ($(hay '(^|/)(tests?|pruebas|spec)/' | cut -d/ -f1 | sort -u | tr '\n' ' '))"

# 2. Licencia
if [ ! -f LICENSE ] && [ ! -f LICENSE.md ] && [ ! -f LICENSE.txt ] && [ ! -f COPYING ]; then
  add C "No hay archivo LICENSE: sin licencia nadie puede usar el código legalmente. Instalar el kit (0BSD)."
  LIC="ninguna"
else
  LF=$(ls LICENSE LICENSE.md LICENSE.txt COPYING 2>/dev/null | head -1)
  if grep -q "Permission to use, copy, modify, and/or distribute this software for any" "$LF" && ! grep -qi "above copyright notice" "$LF"; then LIC="0BSD"
  else LIC="otra"; add A "LICENSE ($LF) no es 0BSD: cambiar una licencia existente requiere autorización del titular y de quienes contribuyeron."; fi
fi
[ -f THIRD-PARTY-NOTICES.md ] || [ -f NOTICE ] || TPN_FALTA=1

# 3. Código de terceros
TERCEROS="$(hay '(^|/)(lib|libs|vendor|third[_-]?party|node_modules)/|\.min\.(js|css)$' | grep -viE '(licen[cs]|leeme|readme|copying|\.txt$)')"
LICTXT="$(hay '(^|/)(LICEN[CS]E|LICENCIA|COPYING|OFL|NOTICE)[^/]*$|(GPL|LGPL|MIT|APACHE)[^/]*\.txt$' | grep -vE '^(LICENSE|LICENSE\.md|LICENSE\.txt)$')"
if [ -n "$TERCEROS" ]; then
  for f in $TERCEROS; do
    d=$(dirname "$f"); b=$(basename "$f" | sed -E 's/(\.min)?\.(js|css)$//')
    l=$(ls "$d" 2>/dev/null | grep -iE "licen|copying|leeme" | xargs)
    if grep -qsiE 'GNU (LESSER|LIBRARY) GENERAL PUBLIC|LGPL' "$f" $(ls -d "$d"/* 2>/dev/null | grep -iE 'licen|leeme' ) 2>/dev/null; then
      add A "Código de terceros con licencia copyleft (LGPL) en \`$f\`: NO se puede relicenciar a 0BSD. Mantener su licencia, el aviso y la posibilidad de sustituirlo; declararlo en THIRD-PARTY-NOTICES."
    elif grep -qsiE '\bGPL\b|GNU GENERAL PUBLIC|AGPL' "$f" 2>/dev/null; then
      add C "Código GPL/AGPL incrustado en \`$f\`: obligaría a publicar todo bajo GPL; incompatible con la política 0BSD."
    elif [ -n "$l" ]; then
      add M "Código de terceros \`$f\` con licencia propia ($l): conservar su aviso; no pasa a 0BSD."
    else
      add A "Código de terceros \`$f\` sin licencia identificada junto a él: identificar origen y licencia."
    fi
  done
fi

# 4. Dependencias declaradas
for m in package.json pom.xml build.gradle build.gradle.kts requirements.txt pyproject.toml Pipfile go.mod Cargo.toml composer.json; do
  [ -f "$m" ] && add M "Dependencias declaradas en \`$m\`: revisar sus licencias con el SBOM (Syft) y, si son muchas, con ORT."
done
[ -f package.json ] && [ ! -f package-lock.json ] && [ ! -f yarn.lock ] && [ ! -f pnpm-lock.yaml ] && add B "package.json sin archivo de bloqueo: el SBOM y Dependabot serán menos precisos."

# 5. Recursos gráficos y multimedia
FUENTES=$(cuenta '\.(woff2?|ttf|otf)$'); AUDIO=$(cuenta '\.(mp3|wav|ogg|m4a|flac|webm|opus)$')
AUDIOJ=$(printf '%s\n' "$LISTA" | grep -E '(^|/)(voz|voces|voices|audio|sonidos|sounds|samples)/' | grep -cvE '\.(mp3|wav|ogg|m4a|flac|webm|opus|js|css|md|txt)$'); AUDIOE=$(printf '%s\n' "$LISTA" | grep -E '\.(js|ts|json)$' | tr '\n' '\0' | xargs -0 grep -lIE 'data:audio|μ-law' 2>/dev/null | wc -l); AUDIO=$((AUDIO+AUDIOJ+AUDIOE)); IMG=$(cuenta '\.(png|jpe?g|gif|svg|webp|ico)$'); VID=$(cuenta '\.(mp4|mov)$')
if [ "$FUENTES" -gt 0 ]; then
  sin=$(for d in $(hay '\.(woff2?|ttf|otf)$' | xargs -n1 dirname | sort -u); do ls "$d" | grep -qiE 'ofl|licen' || echo "$d"; done)
  [ -n "$sin" ] && add A "Tipografías sin licencia al lado en: $(echo $sin)." || add B "$FUENTES archivos de tipografía con su licencia (OFL) al lado: declararlas en THIRD-PARTY-NOTICES."
fi
[ "$AUDIO" -gt 0 ] && add M "$AUDIO archivos de audio: acreditar procedencia y licencia de cada grupo (grabación propia, CC0, voz sintética…). Las voces de servicios TTS dependen de los términos del servicio."
[ "$VID" -gt 0 ] && add M "$VID vídeos: acreditar procedencia."
[ "$IMG" -gt 0 ] && add B "$IMG imágenes: confirmar que son propias o tienen licencia compatible (iconos, capturas)."

# 6. Secretos y credenciales
if command -v gitleaks >/dev/null 2>&1; then
  if gitleaks dir . --redact --no-banner --exit-code 1 >/tmp/gl.$$ 2>&1 || gitleaks detect --no-git -s . --redact --exit-code 1 >/tmp/gl.$$ 2>&1; then :; else
    add C "Gitleaks ha encontrado posibles secretos (ver su salida, valores ocultos)."; fi
  GL="Gitleaks"
else GL="patrones internos (Gitleaks no instalado; en CI sí se ejecuta)"; fi
for f in $(tiene_texto '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|sk_live_[0-9a-zA-Z]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|AIza[0-9A-Za-z_-]{35}'); do
  add C "Posible clave privada o token en \`$f\`."
done
for f in $(tiene_texto 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}'); do
  for p in $(grep -oE 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}' "$f" | cut -d. -f2 | sort -u); do
    r=$(printf '%s' "$p" | tr '_-' '/+' | { s=$(cat); while [ $(( ${#s} % 4 )) -ne 0 ]; do s="$s="; done; printf '%s' "$s"; } | base64 -d 2>/dev/null | grep -oE '"role" *: *"[a-z_]+"' | grep -oE '[a-z_]+"$' | tr -d '"')
    case "$r" in
      service_role) add C "Clave \`service_role\` de Supabase en \`$f\`: da acceso total. Revocarla y quitarla del historial (con autorización).";;
      anon) add B "Clave \`anon\` de Supabase en \`$f\`: es pública por diseño; la seguridad depende de las políticas RLS del servidor (revisarlas).";;
      *) add M "Token JWT en \`$f\` (rol: ${r:-desconocido}): comprobar que no es secreto.";;
    esac
  done
done
for f in $(hay '(^|/)\.env(\.|$)|\.pem$|\.p12$|\.keystore$|id_rsa'); do add C "Archivo sensible versionado: \`$f\`."; done

# 7. Datos personales
EM=$(tiene_texto '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}' | while read -r f; do grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}' "$f"; done | grep -viE 'noreply|example\.|@users\.noreply|\.(png|jpg|svg|js)$|@[0-9]+x\.' | sort -u)
if [ -n "$EM" ]; then
  m=$(echo "$EM" | sed -E 's/^(.)[^@]*@/\1***@/' | sort -u | tr '\n' ' ')
  add M "Direcciones de correo en el código: $m— confirmar que son públicas con permiso de su titular."
fi
[ "$(cuenta '\.(csv|sql|xlsx|db|sqlite)$')" -gt 0 ] && add M "Archivos de datos (csv/sql/db): comprobar que no contienen datos personales reales: $(hay '\.(csv|sql|xlsx|db|sqlite)$' | head -5 | xargs)"

# 8. Servicios externos
SERV=""
[ -n "$(tiene_texto 'fonts\.googleapis\.com' | head -1)" ] && add M "Carga tipografías desde Google Fonts: envía la IP de cada visitante a Google (RGPD). Servirlas desde el propio sitio."
for s in 'supabase\.co:Supabase' 'googleapis\.com|gstatic\.com:Google APIs/Fonts' 'translate\.google|translate_tts:Google Translate TTS' 'firebase:Firebase' 'speech\.microsoft|cognitiveservices|azure:Microsoft Azure' 'api\.openai|anthropic\.com:API de IA' 'stripe\.com:Stripe' 'youtube\.com|ytimg:YouTube' 'freesound\.org:Freesound'; do
  pat="${s%%:*}"; nom="${s##*:}"
  [ -n "$(tiene_texto "$pat" | head -1)" ] && SERV="$SERV $nom,"
done
[ -n "$SERV" ] && add M "Servicios externos referenciados:${SERV%,}. Sus términos siguen aplicando a quien reutilice el proyecto (cuentas, cuotas, uso comercial); el fork debe usar sus propias claves."

# 9. Material generado o asistido por IA
IA=0; git rev-parse --is-inside-work-tree >/dev/null 2>&1 && IA=$(git log --format='%b%n%an' 2>/dev/null | grep -ciE 'claude|copilot|chatgpt|openai|cursor|gemini' || true)
if [ "$IA" -gt 0 ]; then
  add M "Hay $IA indicios de commits asistidos por IA. El titular debe revisar y asumir ese código; no se presume que sea relicenciable si reproduce código ajeno (buscar fragmentos largos idénticos a proyectos conocidos)."
else
  add B "Si se usó IA sin dejar rastro en los commits, declararlo en THIRD-PARTY-NOTICES (tipo IA) tras revisarlo."
fi

# 10. Identificadores SPDX
SPDXL=$(tiene_texto 'SPDX-License-Identifier:' | while read -r f; do grep -ohE 'SPDX-License-Identifier: *[A-Za-z0-9.+()-]+' "$f" | sed 's/.*: *//'; done | sort -u)
if [ -n "$SPDXL" ]; then
  for id in $SPDXL; do
    if [ -n "${SPDX_JSON:-}" ] && [ -f "$SPDX_JSON" ]; then
      for part in $(echo "$id" | tr '()' '  ' | sed -E 's/ (AND|OR|WITH) / /g'); do
        grep -q "\"licenseId\": *\"$part\"" "$SPDX_JSON" || grep -q "\"licenseExceptionId\": *\"$part\"" "$SPDX_JSON" || add M "Identificador SPDX no válido: \`$part\`."
      done
    fi
  done
  SPDXR="encontrados: $(echo $SPDXL)"; [ -z "${SPDX_JSON:-}" ] && SPDXR="$SPDXR (sin validar: falta SPDX_JSON)"
else SPDXR="ninguno (opcional; LICENSE en la raíz basta)"; fi

# 11. Documentación del kit
for d in README.md CONTRIBUTING.md SECURITY.md CHANGELOG.md; do [ -f "$d" ] || add B "Falta \`$d\` (lo crea install-starter-kit)."; done
if [ -n "${TPN_FALTA:-}" ]; then
  if [ -n "$TERCEROS$LICTXT" ] || [ "$FUENTES$AUDIO" != "00" ] || [ -n "$SERV" ]; then add A "Falta THIRD-PARTY-NOTICES.md y hay componentes de terceros: crearlo antes de publicar."
  else add B "Falta THIRD-PARTY-NOTICES.md."; fi
fi
[ -f .github/workflows/security.yml ] || add B "Sin workflow de seguridad del kit (.github/workflows/security.yml)."

# Informe
echo "# Informe de auditoría: $NOMBRE"
echo
echo "Generado por el Open Source Starter Kit el $(date -u +%Y-%m-%d). Revisión automática: no sustituye a la revisión humana."
echo
echo "| Dato | Valor |"; echo "|---|---|"
echo "| Tecnología | ${TEC[*]} |"
echo "| Compilación | $BUILD |"
echo "| Tests | $TESTS |"
echo "| Licencia | $LIC |"
echo "| Archivos versionados | $(printf '%s\n' "$LISTA" | grep -c .) |"
echo "| Código de terceros | $(printf '%s\n' "$TERCEROS" | grep -c .) archivos |"
echo "| Textos de licencia de terceros | $(printf '%s\n' "$LICTXT" | grep -c .) |"
echo "| Multimedia | $IMG imágenes, $AUDIO audios, $VID vídeos, $FUENTES tipografías |"
echo "| Secretos | revisado con $GL |"
echo "| SPDX | $SPDXR |"
echo
sec() { local t="$1"; shift; echo "## $t"; echo; if [ $# -eq 0 ]; then echo "Nada."; else for x in "$@"; do echo "- $x"; done; fi; echo; }
sec "CRÍTICO (impide publicar)" "${CRIT[@]+"${CRIT[@]}"}"
sec "ALTO (requiere resolución o autorización)" "${ALTO[@]+"${ALTO[@]}"}"
sec "MEDIO (requiere revisión)" "${MEDIO[@]+"${MEDIO[@]}"}"
sec "BAJO (recomendación)" "${BAJO[@]+"${BAJO[@]}"}"
if [ ${#CRIT[@]} -gt 0 ]; then echo "**Estado: NO preparado para publicar.**"; exit 2
elif [ ${#ALTO[@]} -gt 0 ]; then echo "**Estado: pendiente de resolver o autorizar los puntos ALTOS.**"
else echo "**Estado: sin bloqueos automáticos; falta la aprobación humana.**"; fi
exit 0
