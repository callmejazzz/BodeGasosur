# Convenciones de código

- Nunca utilices el carácter `ñ` ni acentos para la lógica del código (variables, parámetros, propiedades), cámbiala por `ni`. Solo puede quedarse en textos, documentación y comentarios
  - Bien: `anioActual`; (docs) `Se declaró la variable "anioActual" que representa el año actual`
  - Mal: `añoActual`; (docs) `Se declaró la variable "añoActual" que representa el anio actual`
- Textos visibles en la UI siempre en español
- Puedes agregar dependencias nuevas, quitar o actualizar, pero siempre explícame cuáles, por qué y para qué

# Base de datos

- Todo cambio de esquema va en una migración nueva; nunca edites migraciones ya aplicadas
- NUNCA ejecutes SQL destructivo (DROP, TRUNCATE, DELETE sin WHERE) sin mi confirmación explícita

# Repositorio GitHub

## Git branches

- NUNCA hagas commit ni push directo a `main` ni a `production`, sin excepciones
- `main` reúne lo terminado y revisado: cada rama de tarea entra por PR con squash
- `production` es lo que corre en Sevalla: solo recibe PR desde `main` o desde `hotfix/...`, mezclados con commit de mezcla, nunca con squash ni rebase. La etiqueta `vX.Y.Z` va en ese commit de mezcla (docs/05 §6 y §7)
- Un hotfix sale de `production` en `hotfix/<descripcion>`, entra a `production` por PR y después a `main` por PR. Puedes proponerlo si es estrictamente necesario, o cuando yo te lo indique
- Una rama por tarea con formato `<tipo>/<descripcion-corta>`:
  - Tipos: `feat`, `fix`, `hotfix`, `docs`, `refactor`, `chore`, `release`
  - Descripción en minúsculas, palabras separadas con guiones, sin acentos ni `ñ`, de 2 a 4 palabras
  - Ejemplos: `feat/reportes`, `fix/boton-descarga-invisible`, `chore/despliegue-sevalla`, `release/v0.8.0`

## Git commits

- Título con [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/): `<tipo>(<ámbito>): <descripción>`, siempre con tipo
  - Tipos: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `style`, `build`, `ci`, `chore`. Las ramas `hotfix/...` usan `fix`, y las `release/...`, `chore`
  - Ámbito opcional en minúsculas, solo cuando aporte contexto: `fix(db): ...`, `feat(usuarios): ...`
  - `!` antes de los dos puntos si el cambio rompe compatibilidad: `feat(db)!: ...`
- La descripción va en español, después del prefijo, y empieza en minúsculas con un verbo en infinitivo: agregar, corregir, actualizar, eliminar, mover, optimizar, publicar
- Sin punto final y con máximo 72 caracteres en todo el título
  - Bien: `fix: corregir botón de descarga invisible en móvil`, `fix(db): enviar verificador SCRAM para usuario-app`, `chore: publicar la versión 1.0.0`
  - Mal: `cambios`, `fix`, `Actualizado.`, `Fix: Corregir el botón`, `fix: corregido el botón`

El cuerpo del commit debe respetar el siguiente formato:
```
Qué cambió
- <cambio(s) concreto(s)>

Por qué
- <motivo(s) o problema(s) que resuelve>
```
- En el cuerpo, NO hagas saltos de línea manuales a 72 caracteres: cada viñeta va completamente en una sola línea, aunque sea larga:
  - Bien: `- Botón de proveedores (proveedores.tsx) cambió de color`
  - Mal: `- Botón de proveedores (proveedores.tsx)` y en la siguiente línea `cambió de color`
- Un commit equivale a un cambio lógico. No mezcles refactor con funcionalidad nueva
- Antes de hacer commit, ejecuta el lint y la verificación de tipos del proyecto (si existen); si falla, corrige primero

### Flujo obligatorio antes de cada commit

1. Al terminar los cambios, notifícame con un resumen: archivos modificados y qué cambió en cada uno
2. Espera a que te confirme que terminé de revisar
3. No agregues línea de coautoría en los commits, solo en los PRs
4. Solo entonces haz el commit, sin pedir más permiso
5. Nunca hagas push sin preguntarme

## Pull Requests

Título con el mismo formato y en español, igual que los commits. Cuerpo del PR en español:
  ```
  ## Qué cambia
  <resumen breve>

  ## Por qué
  <motivo o problema que resuelve>

  ## Cómo probarlo
  1. <pasos>

  ## Notas
  <migraciones, variables de entorno nuevas, riesgos, pendientes>
  ```
- Si el PR incluye migración o variables de entorno nuevas, menciónalo en **Notas**.

## Seguridad

- NUNCA leas, muestres ni hagas commit de `.env*` ni de llaves o secretos
- Si necesitas una variable de entorno nueva, agrégala a `.env.example` con valor ficticio y avísame
- Nunca uses llaves privilegiadas (ej. `service_role` de Supabase) en código del cliente

## Forma de trabajar

- Respóndeme siempre en español, nunca en otro idioma: respuestas, resúmenes, preguntas y explicaciones
- Si algo es ambiguo, pregunta antes de asumir
- Explícame qué hace cada comando antes de ejecutar algo que modifique archivos, la BD o git
- Al terminar una tarea: resume qué cambiaste y qué falta probar
- No borres archivos ni código que no entiendas; pregunta primero

## Fuentes de información

- Antes de dar un veredicto, revisa que tus fuentes sean las más actualizadas: la página publicada y su fecha de actualización, no un buscador o índice que pueda estar desfasado (por ejemplo, el `search_docs` de un MCP) ni lo que recuerdes
- Si hay un repositorio oficial en GitHub, contrasta ahí la información: el archivo vigente en la rama principal y su historial de commits
- Si las fuentes no coinciden, dímelo y explícame cuál es la más reciente
- Indícame de dónde obtuviste cada dato: URL y, si la tiene, fecha de actualización
- Deja abiertas en tu navegador las URL de las fuentes que consultaste