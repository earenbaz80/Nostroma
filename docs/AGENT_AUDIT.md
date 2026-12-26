# Auditoría del agente propio (`Nostroma_Ai`)

Fecha de la medición inicial: 2026-12-25. Revisión auditada: `14e456ba` (rama `pr/verified-closeout`).
La auditoría se hizo sin modificar el repo; las sondas se ejecutaron en una carpeta temporal fuera del proyecto.

## Re-auditoría final (2026-12-26)

Revisión auditada: HEAD `ece36c2b` (rama `pr/verified-closeout`) más los cambios de la ronda de mantenimiento de `executeTurn` aún sin commit al medir (medidos el 2026-12-26). Commits locales previos, sin push: `787ee3a0` (pytest uv/poetry y limpieza de espejos), `901b4300` (helpers de proceso y validación de planes), `e86cd30b` (registro de ese refactor), `ece36c2b` (cierre de huecos de sandbox y helpers). **Esta es la medición vigente.** Las filas nuevas de la tabla de evidencia son de esta ronda; las anteriores se conservan como medición de los commits previos. Ronda posterior (2026-12-26, con push a `github/pr/verified-closeout`): soporte Rust en el sandbox de kernel, workflow que mide la rama Linux en un runner Ubuntu nativo, módulo `own-turn-round.mjs`, tercera corrida extendida del benchmark y ajuste de espera en la prueba de jobs; el detalle medido está en las filas nuevas y en los límites al final de esta sección.

| Pregunta | Veredicto | Motivo breve |
| --- | --- | --- |
| ¿Hay un agente propio real? | **SÍ** | Loop, herramientas, gate, checkpoints, journal, planes y trazas son módulos propios del host (`own-*.mjs`), no un envoltorio del Harness. |
| ¿Es autónomo de verdad? | **PARCIAL** | Fase 7 completa (6/6, 43/43): cierre verificado, sandbox real de kernel, contexto remoto, plan nativo opt-in y benchmark extendido. Límites: el sandbox de kernel exige WSL2 + bubblewrap en Windows y bubblewrap en Linux; otros SO fallan cerrado; el benchmark extendido real sigue en 0/2 en tres corridas con Qwen4 (25 y 26 de diciembre) y el modelo local varía entre corridas. |
| ¿Cumple estándares top? | **PARCIAL** | Sandbox de kernel con contención de archivos, red, procesos, timeout, cancelación y jobs medidas en Windows/WSL2 y en Ubuntu 24.04 nativo de GitHub Actions; Node directo, `python -c`, Make, Rust canónico y Go canónico corren en el kernel cuando hay Node/toolchain Linux; UI verificada en navegador en los nueve locales. Límites: Maven/Gradle, runners uv/poetry/pipenv y Rust o Go sin toolchain Linux fallan cerrado; comandos de shell de solo lectura no canónicos siguen bajo política sintáctica; Node directo cae al sandbox de permisos si no hay Node Linux en el kernel; `own-loop.mjs` bajó a 1157 líneas y `executeTurn` quedó en ~355, repartido con catorce módulos `own-turn-*.mjs`; ambos siguen siendo grandes. La rama Linux ya se mide en un runner Ubuntu nativo de GitHub Actions y Rust corre en el kernel cuando hay toolchain Linux. |

### Evidencia medida (2026-12-26)

| Área | Prueba o archivo | Resultado observado |
| --- | --- | --- |
| Rama Linux de bubblewrap (ronda 2026-12-26) | `wsl.exe -e bash -lc 'cd "/mnt/g/Proyectos AI/Nostroma_Ai/apps/host" && node --test --test-concurrency=2 tests/own-sandbox-kernel.test.mjs tests/own-sandbox-python.test.mjs tests/own-sandbox.test.mjs tests/own-shell.test.mjs tests/own-verify.test.mjs'`; `tests/own-jobs.test.mjs` en WSL | 62 tests, 59 pass, 0 fail, 3 skip (15.6 s) con Node v22.22.1 y `bwrap` de Linux dentro de WSL2 (no es una distro Linux independiente). `own-jobs` en WSL: 7/7 pass (11.1 s). Sin procesos `bwrap` ni espejos temporales al terminar. |
| Sandbox ampliado (ronda 2026-12-26) | `own-sandbox.mjs`, `own-verify.mjs`, `tests/own-sandbox-python.test.mjs`, `own-sandbox.test.mjs`, `own-jobs.test.mjs` | `python -c` corre con la misma contención de kernel que un script (prueba de `.env`, `/etc/shadow`, raíz read-only y `print(6 * 7)`). Make se descubre y ejecuta en el kernel: pasa con exit 0 y falla con exit 2 real de GNU make. Node directo usa el kernel cuando hay Node Linux + bwrap; si no, el sandbox de permisos se prueba como fallback (`platform: 'darwin'`). Se corrigieron la regex POSIX `file://` de `failingSourceLine` y la traducción de rutas `/workspace/` en la salida del check de kernel. `own-jobs` verifica procesos reales con marcador único porque el PID impreso dentro del sandbox es de su namespace. Windows y WSL verdes. |
| Benchmark extendido, re-corrida (ronda 2026-12-26) | `docs/coding-eval-own-extended-qwen4-20261226.json` | Mismo modelo `qwen4-ud-q4_k_xl` en 8080 sin reiniciar el servidor: 0/2 pass (ambos checks exit 1); 3 turnos, 26 modelRequests, 29 toolCalls, 8 toolErrors, 26 reads (8 wrong, 5 repeated), 0 projectChecks automáticos, pico 5726/65536, 84,339 tokens de entrada, 2,701 de salida, 76,575 cacheados (0.9079), costo 0 USD. Los fallos siguen siendo de formato/aritmética del modelo en las tareas extendidas. |
| Suite focalizada y checks (ronda 2026-12-26) | Misma lista de `own-*.test.mjs`, `gate-*.test.mjs`, checkpoints, Settings/Tools y locales; más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | Suite focalizada: 431 tests, 430 pass, 0 fail, 1 skip (exit 0; 81.8 s). `agent-plan.test.mjs`: 9 tests, 9 pass, 0 fail (exit 0). Typecheck exit 0; diff check exit 0; `pgrep -ax bwrap` en WSL status 1 y sin directorios `nostroma-*-sandbox-*` temporales. |
| Mantenimiento (ronda 2026-12-26) | `own-loop.mjs`, `own-loop-support.mjs` | `own-loop.mjs` baja de 2521 a 2380 líneas; `own-loop-support.mjs` (162 líneas) concentra helpers independientes (promesa diferida, parseo, texto de tarjeta, redacción, errores de gate, grupos no portados, uso, pool, `cleanHistory`) y `buildDoneFrame`. `executeTurn` sigue concentrando ~1577 líneas: el riesgo de mantenimiento se reduce, no desaparece. |
| Mantenimiento de `executeTurn` (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-cards.mjs`, `own-turn-verify.mjs`, `own-turn-goals.mjs`, `own-turn-tools.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-loop.mjs` baja de 2380 a 1778 líneas y `executeTurn` de ~1577 a ~973 líneas. Cuatro módulos nuevos extraen responsabilidades con fábricas y dependencias explícitas: `own-turn-cards.mjs` (117 líneas: tarjetas, trazas y forma del resultado), `own-turn-verify.mjs` (122: pausa y verificación automática), `own-turn-goals.mjs` (171: plan nativo y goals) y `own-turn-tools.mjs` (344: preparación, guardas, ejecución y verificación posterior de una ronda de herramientas). Observado: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 143.2 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Mantenimiento del cierre de turno (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-closeout.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-turn-closeout.mjs` (107 líneas) extrae el cierre normal (`completeTurn`: fin de plan, deliverables, turn guard, rollback de verificación, frame `done` y resultado) y la limpieza final (`finishTurn`: journal, trazas, fin de helpers/turno y snapshot `lasts`). `own-loop.mjs` baja de 1778 a 1707 líneas y `executeTurn` de ~973 a ~900. Observado: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 88.9 s); typecheck exit 0; diff check exit 0. El primer intento detectó que `tripGuard` actualizaba el estado fuera del módulo; se corrigió con `getGuardStopped` y las pruebas del guard y del shell (15/15) pasaron antes de la suite completa. Commit local de esta ronda sin push. |
| Mantenimiento del stream y reintentos (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-stream.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-turn-stream.mjs` (118 líneas) extrae la llamada al modelo con stream, el bucle de reintentos con backoff y trazas, los borradores de tool calls, el uso/contexto y el texto de respaldo sin `onDelta`. `own-loop.mjs` baja de 1707 a 1624 líneas y `executeTurn` de ~900 a ~810. Observado: subconjunto de stream, corte y verificación 44/44; suite focalizada más `agent-plan`: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 79.9 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Mantenimiento de la preparación de contexto (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-context.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-turn-context.mjs` (80 líneas) extrae el prompt congelado por chat, la compactación guardada, el chequeo de fit, el resumen de historial, los mensajes iniciales y los avisos de jobs idle. `own-loop.mjs` baja de 1624 a 1568 líneas y `executeTurn` de ~810 a ~760. Observado: subconjunto de contexto y guardas 25/25; la primera suite focalizada tuvo una falla intermitente en `own-shell.test.mjs` (timeout del árbol de procesos), que pasó 7/7 al repetirla; segunda suite focalizada más `agent-plan`: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 143.7 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Mantenimiento de errores y cancelación (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-failures.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-turn-failures.mjs` (71 líneas) extrae `finishCancelled`, `finishUnverified` y `handleError` (cancelación/abort, cierre sin verificación fresca con rollback, pausa de goals y error de modelo con redacción de detalles). `own-loop.mjs` baja de 1568 a 1527 líneas y `executeTurn` de ~760 a ~720. Observado: subconjunto de guardas, verificación, cancelación y corte 44/44; suite focalizada más `agent-plan`: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 138.0 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Mantenimiento del procesado de respuesta (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-response.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-turn-response.mjs` (214 líneas) extrae el procesado de la respuesta del modelo: texto verificado, corte por longitud, loops de markup y reintentos de loop, tool calls incompletos o sobre el límite, reportes de helpers/jobs y la puerta de verificación final; devuelve una acción (`continue`, `break`, `return`, `tools`) al loop. `own-loop.mjs` baja de 1527 a 1370 líneas y `executeTurn` de ~720 a ~560. Observado: subconjunto de respuesta, corte, verificación, goals y guardas 65/65; suite focalizada más `agent-plan`: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 90.3 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Mantenimiento de la inicialización del turno (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-init.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `git diff --check` | `own-turn-init.mjs` (57 líneas) extrae la inicialización de hooks de herramienta, TurnGuard y su estado `guardStopped`, tarjetas del turno y verificación automática. `own-loop.mjs` baja de 1370 a 1344 líneas y `executeTurn` de ~560 a ~534. Observado: subconjunto de hooks, guardas, aprobaciones, verificación y loop 79 tests (76 pass, 0 fail, 3 skip por Harness ausente); la primera suite focalizada falló solo en `own-shell.test.mjs` (prueba intermitente del árbol de procesos), que pasó 7/7 al repetirla; segunda suite focalizada más `agent-plan`: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 138.2 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Mantenimiento del gate, checkpoints y helpers (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-helpers.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `npx eslint`; `git diff --check` | `own-turn-helpers.mjs` (118 líneas) extrae el gate de herramientas y helpers (`gateFor` y el gate propio de helpers), `checkpointCall`, el rollback automático con su promesa y la creación de helpers. `own-loop.mjs` baja de 1344 a 1263 líneas y `executeTurn` de ~534 a ~467. Observado: primer intento con falla en `own-verify` ("a helper edit requires a fresh check before the final answer is accepted") porque `noteCodeEditPaths` quedó sin importar en `own-loop.mjs`; se reimportó y el subconjunto de helpers, aprobaciones, loop, rondas de herramientas, checkpoints, cancelación y verificación pasó 92/92; ESLint detectó `hooks` sin usar en el módulo y dos imports sin usar previos en `own-loop.mjs`, que se quitaron; ESLint exit 0. Suite focalizada más `agent-plan`: 440 tests, 439 pass, 0 fail, 1 skip (exit 0; 138.9 s); typecheck exit 0; diff check exit 0. Commit local de esta ronda sin push. |
| Sandbox Rust (ronda 2026-12-26) | `own-sandbox.mjs`, `own-tools-shell.mjs`, `tests/own-sandbox-kernel.test.mjs`, `tests/own-sandbox-python.test.mjs` | `cargo test`, `check`, `clippy` y `build` corren en el kernel cuando hay un toolchain Linux con `cargo` y `rustc`; el sysroot se monta solo lectura en `/toolchain`, su `bin` entra al PATH y `/etc/alternatives` se monta para que `cc` resuelva. Las pruebas fijan: `cargo test` pasa con exit 0 y falla con exit 101 y `test result: FAILED`; dentro del sandbox `.env`, un archivo externo y la escritura al workspace real fallan; `target/` y `pwned.txt` no aparecen en el workspace real y los secretos no salen; el shell tool ejecuta `cargo test` por el sandbox. Medido: kernel + Python en Windows/WSL 18/18 (exit 0). Sin toolchain Linux, `cargo test` sigue fail-closed con `sandbox_unsupported`; Go, Maven/Gradle y runners uv/poetry/pipenv siguen fail-closed. Commit `a3cb0e75`. |
| Linux nativo en GitHub Actions (ronda 2026-12-26) | `.github/workflows/sandbox-linux.yml`; run 51930295832, job 160557523540; `tests/own-sandbox-kernel.test.mjs`, `own-sandbox-python.test.mjs`, `own-sandbox.test.mjs`, `own-shell.test.mjs`, `own-verify.test.mjs`, `own-jobs.test.mjs` | Workflow nuevo para push a `main` o `pr/*`, pull_request y workflow_dispatch: instala `bubblewrap` en `ubuntu-24.04` y habilita user namespaces sin AppArmor. Primera corrida (51929766974, commit `778b33bc`): 70 tests, 66 pass, 1 fail, 3 skip; falló `own jobs: a background command starts...` porque el job no imprimió salida en la espera de 1500 ms del runner; se subió la espera a 3000 ms en `tests/own-jobs.test.mjs` (commit `9122b65d`) y local pasó 7/7. Segunda corrida (51930295832, commit `9122b65d`): **success** en Ubuntu 24.04.5, bubblewrap 0.9.0, Node v24.22.3, Python 3.12.3, rustc 1.100.1; 70 tests, 67 pass, 0 fail, 3 skip (23.8 s); `cargo test` pasó en el sandbox. Es un host Linux de GitHub, fuera de WSL2. |
| Mantenimiento de la ronda del modelo (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-round.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `npx eslint`; `git diff --check` | `own-turn-round.mjs` (78 líneas) extrae la preparación de cada ronda del modelo: compactación previa, permiso y esquemas de herramientas con el subconjunto de recuperación local, puerta de verificación y borradores de tool calls. `own-loop.mjs` baja de 1263 a 1220 líneas y `executeTurn` de ~467 a ~426. Observado: subconjunto de compactación, presión de contexto, contexto remoto, loop, verificación y aprobaciones 70/70; ESLint exit 0; suite focalizada más `agent-plan`: 441 tests, 440 pass, 0 fail, 1 skip (exit 0; 152.3 s); typecheck exit 0; diff check exit 0. Commit `44b370da`. |
| Mantenimiento de frames del turno (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-frames.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `npx eslint`; `git diff --check` | `own-turn-frames.mjs` (55 líneas) extrae la emisión de frames del turno: buffer de texto, razonamiento y tarjetas para reattach, captura del frame terminal, envío al token de página activo con corte por señal, tarjetas de skills y reattach (start, resync, tarjetas y preguntas). `own-loop.mjs` baja de 1220 a 1180 líneas y `executeTurn` de ~426 a ~379. Observado: ESLint, typecheck y diff check exit 0; suite focalizada más `agent-plan`: 442 tests, 441 pass, 0 fail, 1 skip (exit 0; 109.1 s). Commit local sin push. |
| Mantenimiento del inicio del turno (ronda 2026-12-26) | `own-loop.mjs`, `own-turn-start.mjs`; suite focalizada más `tests/agent-plan.test.mjs`; `npx tsc --noEmit`; `npx eslint`; `git diff --check` | `own-turn-start.mjs` (44 líneas) extrae el inicio del turno: guardado del registro de sesión con su error `own-session-write`, creación del objeto turn con controlador de aborto, fin diferido y estado inicial, `turnNumber` por chat, `reattach`, registro en `turns`, aviso `onTurn`, frame `queued` y callback `onStarted`. `own-loop.mjs` baja de 1180 a 1157 líneas y `executeTurn` de ~379 a ~355. Observado: ESLint, typecheck y diff check exit 0; suite focalizada más `agent-plan`: 442 tests, 441 pass, 0 fail, 1 skip (exit 0; 106.6 s). Commit local sin push. |
| Benchmark extendido, tercera corrida (ronda 2026-12-26) | `docs/coding-eval-own-extended-qwen4-20261226-2.json` | Mismo modelo `qwen4-ud-q4_k_xl` en 8080 sin reiniciar el servidor: 0/2 pass (ambos checks exit 1). 3 turnos, 52 modelRequests, 52 toolCalls, 5 toolErrors, 47 reads (5 wrong, 14 repeated), 0 projectChecks automáticos, pico 8650/65536, 269,394 tokens de entrada, 2,020 de salida, 259,014 cacheados (0.9615), costo 0 USD. En ambas tareas `toolsUsed` es solo `glob` y `read`: el modelo no llamó `write` ni `edit` y no hubo chequeo; el fallo sigue siendo del modelo, no del loop. |
| Prueba de jobs ajustada (ronda 2026-12-26) | `tests/own-jobs.test.mjs`; suite focalizada; run Linux 51930295832 | La espera de la primera salida del job de fondo en `own jobs: a background command starts...` subió de 1500 a 3000 ms para el runner lento; sin cambios en el producto. Observado: `own-jobs.test.mjs` 7/7 local; workflow Linux en verde 70/67/0/3; suite focalizada más `agent-plan` 441 tests, 440 pass, 0 fail, 1 skip (exit 0; 152.3 s) medida antes del ajuste de prueba. Commit `9122b65d`, push a `github/pr/verified-closeout`. |
| Sandbox Go (ronda 2026-12-26) | `own-sandbox.mjs`, `own-tools-shell.mjs`, `tests/own-sandbox-kernel.test.mjs`, `tests/own-sandbox-python.test.mjs` | `go test`, `go vet` y `go build` corren en el kernel cuando hay un toolchain Go Linux: GOROOT read-only en `/toolchain/go`, al lado del sysroot Rust en `/toolchain/rust`, con `--dir /toolchain` para que ambos montajes existan; el primer intento falló con `bwrap: Can't mkdir /toolchain/go: Read-only file system` y se corrigió. `GOCACHE`, `GOPATH` y `GOMODCACHE` quedan en `/tmp`, con `GOPROXY=off`, `GOSUMDB=off`, `GOTOOLCHAIN=local` y `CGO_ENABLED=0`. Pruebas: `go test ./...` pasa (exit 0) y falla (exit 1, `FAIL`); dentro del sandbox `.env`, un archivo externo y la escritura al workspace real fallan y no salen secretos; el shell tool ejecuta `go test`. Medido: kernel + Python + verify en Windows/WSL 50/50; los 6 archivos del workflow en WSL 71 tests, 68 pass, 0 fail, 3 skip (48.1 s); workflow Linux en GitHub (runs 51932433515 y 51932439661, commit `23fffdc9`): 71 tests, 68 pass, 0 fail, 3 skip (48.3 s), con `go test` corriendo en el sandbox (18.1 s) junto a `cargo test` (9.8 s). Sin toolchain Go Linux, Go sigue `sandbox_unsupported`; Maven/Gradle y uv/poetry/pipenv siguen fail-closed. Commit `23fffdc9`. |
| Pruebas alineadas y errata francesa (ronda 2026-12-26) | `tests/agent-parity.test.mjs`, `tests/helpers/scripted-worker.mjs`, `tests/project-checks-prompt.test.mjs`, `src/locales/fr.json`; `tests/french-catalog.test.mjs`, `tests/settings-tools-checks.test.mjs`; ESLint; `npx tsc --noEmit`; `git diff --check` | La suite completa del commit `23fffdc9` falló 6 pruebas: 3 deterministas y 3 timeouts de arranque del host. Las deterministas eran pruebas desactualizadas y una errata: la política de shell deliberada del commit `2554b1d4` niega escrituras por shell, así que la paridad usa ahora un comando de lectura (`SCRIPT:look`); Project checks está activo por defecto (App guide y `settings-tools-checks`), así que la prueba del perfil guardado lo espera así; y `s9959` en francés usa espacio fino U+202F antes del `;`. Observado: `agent-parity`, `french-catalog`, `project-checks-prompt` y `settings-tools-checks` 14/14; ESLint, typecheck y diff check en 0. Los 3 timeouts (`checkpoints-http`, `gh-app-features`, `github-workspace`) pasaron 18/18 aislados. Commits `efb06708` y `fc6205ed`. |
| Suite completa en el estado final (ronda 2026-12-26) | `cd apps/host && npm test` sobre `fc6205ed` (Windows x64, Node v26.13.0) | 2846 tests, 2721 pass, 0 fail, 125 skip; 586.4 s (exit 0). Primera corrida completa sobre `23fffdc9`: 2846 tests, 2715 pass, 6 fail, 125 skip en 1588 s; los 3 fallos deterministas se corrigieron en `efb06708`/`fc6205ed` y los 3 timeouts de host pasaron aislados. |
| Merge de la base y PR #13 (ronda 2026-12-26) | `git fetch github`; merge de `github/pr/audit-remediation`; PR #14 y PR #13 en GitHub | El conflicto de PR #13 con su base era solo la tabla de evidencia de `docs/AGENT_ROADMAP.md` (filas nuevas a ambos lados); se conservaron todas y el merge quedó en `f54f8d26` (push). PR #14 se mergeó a `main` (`87d30964`) y la base de PR #13 se cambió a `main`; GitHub lo reporta mergeable con 81 commits y 461 archivos sobre `main` al 2026-12-26. |
| Estado del repo | `git status --short`; `git log --oneline -5` | Árbol limpio al inicio; HEAD `b9c116ea`; commits previos `79d6a256` y `4a908e6d`. Los cambios de la re-auditoría quedaron en el commit local `787ee3a0` (sin push) y el refactor de mantenimiento en `901b4300` (sin push). |
| Suite focalizada | `node --test --test-concurrency=2 tests/own-*.test.mjs tests/gate-*.test.mjs tests/checkpoint-restore.test.mjs tests/checkpoint-shell.test.mjs tests/checkpoints-http.test.mjs tests/settings-tools-checks.test.mjs tests/settings-tools-locales.test.mjs tests/settings-tools-summary.test.mjs tests/tools-locales.test.mjs tests/locale-gaps.test.mjs tests/app-guide-translations.test.mjs tests/settings-nono.test.mjs` | 428 tests, 427 pass, 0 fail, 1 skip (exit 0); 68.2 s tras los arreglos (medición inicial de la re-auditoría: 427/426/0/1). Después: `pgrep -ax bwrap` en WSL2 devuelve status 1 y no queda ningún directorio `nostroma-*-sandbox-*` en la carpeta temporal. |
| Sandbox y verificación | `tests/own-sandbox-kernel.test.mjs`, `own-sandbox-python.test.mjs`, `own-sandbox.test.mjs`, `own-shell.test.mjs`, `own-verify.test.mjs` con `--test-concurrency=2` | 59 tests, 59 pass, 0 fail, 0 skip (exit 0); 55.1 s; también después de los arreglos uv/poetry y limpieza. |
| Typecheck y diff | `npx tsc --noEmit`; `git diff --check` | Ambos exit 0. |
| UI en navegador | `SettingsTools.tsx`, `AppGuide.tsx` y `AppGuide.<lang>.ts`; instancia aislada host `127.0.0.1:8891` + Vite `127.0.0.1:5299` con `NOSTROMA_HOME` temporal | Observado: sección “Structured plans” con estado `Off`, etiqueta e hint visibles; clic → `On`, `PUT /api/agent/tools` 200 y `structuredPlan=true`; persiste tras recarga; clic → `Off` y `structuredPlan=false`. Fila “Structured plans” visible en App guide. Los nueve locales (`en`, `zh`, `ja`, `de`, `fr`, `es`, `ru`, `pt`, `ko`) renderizan en la UI los textos traducidos de Tools y App guide y coinciden con sus catálogos. Sin errores de consola. Instancia y carpeta temporal borradas; `http://127.0.0.1:8080` quedó intacto (HTTP 200). |
| Mantenimiento (2026-12-26) | `own-process.mjs`, `own-tools-shell.mjs`, `own-verify.mjs`, `plan.mjs`, `own-tools-more.mjs`; suite focalizada más `tests/agent-plan.test.mjs` | `watchProcess` y `killTree` compartidos reemplazan la lógica duplicada de timeout, cancelación y matado del árbol en shell y verificación; `planToolSteps`, `planToolTitle`, `STEP_STATES` y los topes `MAX_*` de `plan.mjs` son la validación única de `plan_write` (antes repetida en `own-tools-more.mjs`). Observado: 437 tests, 436 pass, 0 fail, 1 skip (exit 0); `npx tsc --noEmit` y `git diff --check` exit 0; `pgrep -ax bwrap` status 1 y sin espejos temporales. Confirmado en el commit local `901b4300` (sin push). |
| Huecos hallados y corregidos | `own-verify.mjs`, `own-sandbox.mjs`, `tests/own-verify.test.mjs`, `tests/own-sandbox.test.mjs` | La re-auditoría detectó que con `uv.lock`/`poetry.lock` se anunciaba `uv run pytest`/`poetry run pytest` pero se ejecutaba `pytest` a secas. Corregido: el script ejecutado es el mismo comando anunciado y `uv|poetry|pipenv run` se trata como ecosistema sin sandbox (`sandbox_unsupported`); la prueba ejecuta `runProjectVerification` sobre fixtures uv y poetry y verifica el fallo cerrado. También se corrigió la limpieza de espejos: `removeSandboxDir` reintenta `rmSync` hasta 3 veces y avisa con `console.warn` si sigue fallando; `cleanup` solo marca el directorio como limpio si se borró, y `own-sandbox.test.mjs` simula un `rmSync` que falla dos veces y luego borra, y otro que siempre falla (3 intentos, un aviso y la carpeta conservada). |

### Huecos abiertos y límites (2026-12-26, tras la ronda)

1. **Rama Linux medida en Ubuntu 24.04 nativo de GitHub Actions:** el workflow `sandbox-linux.yml` corrió con éxito en Ubuntu 24.04.5 (bubblewrap 0.9.0, Node v24.22.3, Python 3.12.3, rustc 1.100.1): 70 tests, 67 pass, 0 fail, 3 skip (23.8 s), fuera de WSL2. También se midió con Node v22.22.1 dentro de WSL2 (62 tests, 59 pass, 0 fail, 3 skip; `own-jobs` 7/7). No se probó en otra distro Linux (Fedora, Debian) ni en macOS/otros SO; sin bubblewrap esos sistemas fallan cerrado. El fallback de permisos de Node cuando no hay Node Linux en el kernel conserva la limitación de red del modelo de permisos de Node (no filtra sockets).
2. **Mantenimiento:** `own-loop.mjs` bajó de 2380 a 1157 líneas y `executeTurn` de ~1577 a ~355; las tarjetas, la verificación automática, los planes/goals, la ronda de herramientas, el cierre del turno, el stream/reintentos, la preparación de contexto, el manejo de errores/cancelación y el procesado de la respuesta viven en `own-turn-cards.mjs`, `own-turn-verify.mjs`, `own-turn-goals.mjs`, `own-turn-tools.mjs`, `own-turn-closeout.mjs`, `own-turn-stream.mjs`, `own-turn-context.mjs`, `own-turn-failures.mjs` y `own-turn-response.mjs`; los hooks de herramienta, el TurnGuard, las tarjetas y la verificación del turno se inicializan en `own-turn-init.mjs`; el gate, los checkpoints, el rollback automático y la creación de helpers viven en `own-turn-helpers.mjs`; la preparación de cada ronda del modelo (compactación, esquemas, puerta de verificación y borradores) vive en `own-turn-round.mjs`; la emisión de frames, el buffer de reattach y su reenvío viven en `own-turn-frames.mjs`; el registro de sesión, la creación del objeto turn y el `turnNumber` se inicializan en `own-turn-start.mjs`. `executeTurn` sigue siendo un bloque con estado del turno: es un riesgo de mantenimiento, no un fallo observado. `own-loop-support.mjs`, `own-process.mjs` y `plan.mjs` ya comparten helpers, proceso y validación de planes (`901b4300`, `ece36c2b`).
3. **Límites del sandbox:** Windows requiere WSL2 + bubblewrap; Linux requiere bubblewrap; otros SO fallan cerrado. `python -c`, Make, Node directo (con Node Linux), Rust canónico (`cargo test`, `check`, `clippy`, `build`) y Go canónico (`go test`, `vet`, `build`) con un toolchain Linux corren en el kernel; Maven/Gradle, runners uv/poetry/pipenv y Rust o Go sin toolchain Linux fallan cerrado con `sandbox_unsupported`; Node directo sin Node Linux cae al sandbox de permisos; los comandos de lectura no canónicos del shell siguen bajo política sintáctica.
4. **Benchmark:** la corrida extendida real volvió a dar 0/2 con Qwen4-35B-A3B en una tercera medición (`docs/coding-eval-own-extended-qwen4-20261226-2.json`): el modelo leyó archivos durante toda la corrida (47 reads, 14 repetidas), no llamó `write` ni `edit` y no disparó ningún chequeo. Las tres corridas extendidas dieron 0/2; la suite hard de Qwen3.8-Flash-Next dio 5/5 en una corrida. No es una garantía fuera de ese conjunto, modelo y hardware.

## Re-auditoría de Fase 7 (2026-12-25, histórica)

Revisión histórica (2026-12-25): árbol de trabajo sin commit sobre `0a79a69f` (rama `pr/verified-closeout`), tras cerrar P7.1–P7.6 del roadmap. **P7.2 se cierra con un sandbox real de kernel (bubblewrap: WSL2 en Windows, nativo en Linux) para Python y checks canónicos por shell; sus límites de plataforma quedan medidos.** Esta sección conserva la medición de esa fecha; el estado vigente está en la Re-auditoría final (2026-12-26).

| Pregunta | Veredicto | Motivo breve |
| --- | --- | --- |
| ¿Hay un agente propio real? | **SÍ** | Sin cambios: loop, herramientas, gate, checkpoints, journal y trazas son código propio del host. |
| ¿Es autónomo de verdad? | **PARCIAL** | Cierra P7.1 (rollback/cierre verificado en salidas anómalas), P7.2 (sandbox real de kernel para Python y checks canónicos por shell), P7.3 (contexto remoto), P7.4 (plan nativo opt-in) y P7.5 (benchmark extendido). Límites: en Windows el sandbox exige WSL2 + bubblewrap y en Linux bubblewrap (otros SO fallan cerrado); el benchmark extendido real dio 0/2 y el modelo local varía entre corridas. |
| ¿Cumple estándares top? | **PARCIAL** | Mejora desde **NO**: sandbox real de kernel (bubblewrap) para Python y checks canónicos por shell, sandbox OS para checks Node, contexto remoto con fit/compactación/presión, plan estructurado con gate y benchmark extendido reproducible. Límites: el sandbox de kernel depende de WSL2 + bubblewrap en Windows y de bubblewrap en Linux (otros SO fallan cerrado); los scripts Node directos conservan el sandbox de permisos de Node y los comandos de solo lectura no canónicos siguen bajo política sintáctica; la corrida extendida real de Qwen4-35B-A3B dio 0/2. |

### Evidencia medida de la re-auditoría

| Área | Archivos y pruebas | Resultado observado |
| --- | --- | --- |
| Cierre verificado (P7.1) | `own-loop.mjs`; `tests/own-verify.test.mjs`; suite focalizada | Salidas por repetición, `guardStopped`, error de bucle, límite de herramientas, tool call incompleto y error inesperado tras edición sin check fresco: rollback real y `finishReason: 'verification-blocked'`. La ruta normal con checks apagados o check denegado conserva sus pruebas. |
| Aislamiento no-Node (P7.2, **cumplido**) | `own-sandbox.mjs`, `own-verify.mjs`, `own-tools-shell.mjs`; `tests/own-sandbox-kernel.test.mjs`, `own-sandbox-python.test.mjs`, `own-sandbox.test.mjs`, `own-shell.test.mjs`, `own-verify.test.mjs` | Sandbox real de kernel con bubblewrap 0.11.1 en WSL2 (kernel 6.18.58.1-microsoft-standard-WSL2; WSL Node v22.22.1, Python 3.14.4) en esta máquina Windows; en Linux usa `bwrap` nativo. Pruebas de contención: `.env`, archivo externo host y `/etc/shadow` no existen dentro del sandbox; escritura al workspace real falla y escritura a `/` da `EROFS`; el espejo sí es escribible; red externa y loopback del host no conectan; `open` de libc vía ctypes devuelve `fd:-1:errno:2`; PID del host ausente de `/proc` y `kill` al host falla (`ESRCH`/`ProcessLookupError`), mientras los hijos corren en el PID namespace del sandbox; entorno secreto ausente. Check Python `unittest` pasa (exit 0) y falla (exit 1); check de shell canónico `npm test` atacado queda contenido; script de paquete de shell pasa (exit 0) y falla (exit 5); `go test ./...` y plataformas sin bubblewrap (`darwin`) devuelven `sandbox_unsupported` sin ejecutar. Límites: Windows requiere WSL2+bwrap, Linux bwrap, otros SO fallan cerrado; `node_modules` se monta solo lectura cuando existe; Node directo conserva su sandbox de permisos; comandos de solo lectura no canónicos siguen bajo política sintáctica. Ciclo de vida medido (2026-12-26, 59/59 tests del conjunto de sandbox): timeout de shell y de check de proyecto, cancelación por AbortSignal (incluida señal ya abortada, sin fuga de mirror tras el arreglo en `own-tools-shell.mjs`), job en background (Python directo y check canónico `npm test` por shell) detenido con `job_kill` y `stopOwner`, y timeout de `runSandboxedSync` matan el proceso Linux (verificado con `pgrep -af` por marcador único) y borran el mirror temporal; al terminar, `pgrep -ax bwrap` da status 1 y no queda ningún directorio `nostroma-kernel-sandbox-*` ni `nostroma-sandbox-*` en la carpeta temporal. |
| Contexto remoto (P7.3) | `own-fit.mjs`, `own-request.mjs`, `own-loop.mjs`; `tests/own-remote-context.test.mjs`, `own-message-fit.test.mjs`, `own-context-pressure.test.mjs` | Mock remoto: mensaje demasiado grande rechazado antes de enviar; chat cerca de la ventana resume historial manteniendo el prompt de sistema; compactación automática entre rondas de herramientas conserva el par tool call/result más nuevo; resumen vacío cae al historial original; guardia de presión se activa con prompt+respuesta medidos; frames registran tokens, caché y costo. Ruta local conserva su conteo y tope 12/8,000. |
| Plan nativo opt-in (P7.4) | `own-tools-more.mjs`, `own-loop.mjs`, `gate-policy.mjs`, `tools-settings.mjs`, `SettingsTools.tsx`, `AppGuide.tsx` y traducciones; `tests/own-plan-tool.test.mjs`, `own-plan.test.mjs` | Turno normal crea y actualiza el plan compartido en `PlanStore` y emite `plan`/`plan-step`; Manual pregunta y no escribe antes de aprobar; Plan rechaza; interruptor apagado no ofrece herramienta ni cambia el prompt; interruptor por defecto apagado, persistido y traducido en los nueve catálogos. `/plan` y `planTask` siguen verdes. |
| Benchmark extendido (P7.5) | `coding-eval.mjs`, fixtures `ledger-suite` y `expense-split`, `tests/own-coding-eval.test.mjs`; `docs/coding-eval-own-extended-qwen4-20261225.json` | Corrida real con `qwen4-ud-q4_k_xl` (UD-Q4_K_XL, 65,536), app 0.2.17, engine 0.1.62, RTX 5060 Ti 16 GB: 0/2 pass, sin follow-up automático ni pista de fixture; archivos protegidos intactos; fallos registrados con check exit 1. Pico de contexto 10,409/65,536; 320,575 tokens de entrada, 3,945 de salida, 297,690 cacheados (0.9286), costo 0 USD; sin afirmación de velocidad. |
| Verificación final (P7.6) | Suite focalizada ampliada y `npx tsc --noEmit` | 420 tests, 419 pass, 0 fail, 1 skip (exit 0) con `--test-concurrency=2`; typecheck exit 0; `git diff --check` exit 0. Una corrida sin tope de concurrencia tuvo 2 fallos transitorios en `own-jobs.test.mjs`; esos tests pasan solos (7/7) y con el tope de concurrencia del proyecto. La UI no se abrió en navegador; los cambios no tienen commit (estado histórico del 2026-12-25; ver la medición vigente del 2026-12-26 arriba). |

### P7.2: sandbox real de kernel y límites

P7.2 se cumple con bubblewrap como frontera de kernel: `--unshare-all` (user, mount, PID, network, IPC y UTS), `--cap-drop ALL`, raíz read-only armada con `/usr` y unos pocos archivos de `/etc`, solo `/workspace` (el espejo descartable) escribible, `/tmp` efímero privado, `/proc` y `/dev` nuevos, y `--die-with-parent`. En Windows corre dentro de WSL2 (kernel 6.18.58.1-microsoft-standard-WSL2, bubblewrap 0.11.1); en Linux usa `bwrap` nativo. Ya no existe el runner de hooks de CPython (`sys.addaudithook`).

Cubre:

1. **Python:** scripts directos por shell, `pytest`/`unittest` y checks `python -m unittest`; pasan y fallan con su exit code real dentro del sandbox.
2. **Checks canónicos por shell:** `npm test` y demás comandos canónicos soportados corren dentro del sandbox de kernel; los scripts de paquete del check automático también.
3. **Contención medida:** archivos (`.env`, archivo externo, `/etc/shadow`, escritura en `/` y workspace real), red (conexión externa, loopback del host, DNS) y procesos (PID namespace, host ausente de `/proc`, `kill` al host falla, hijos contenidos).
4. **Ciclo de vida:** timeout de shell y de check de proyecto, cancelación por `AbortSignal` y jobs en background (incluido el check canónico `npm test` por shell) detenidos con `job_kill`/`stopOwner` terminan el árbol de procesos Linux y borran el mirror descartable; pruebas en `tests/own-sandbox-kernel.test.mjs` verifican que no quede proceso Linux ni mirror temporal.

Límites explícitos: Windows necesita WSL2 + bubblewrap; Linux necesita bubblewrap; otros sistemas fallan cerrado con `sandbox_unsupported`. Go, Rust, Make y `python -c` fallan cerrado con `sandbox_unsupported`. El `node_modules` del proyecto se monta solo lectura cuando existe; el resto de rutas del host no se monta. Los scripts Node directos conservan el sandbox de permisos de Node, y los comandos de shell de solo lectura no canónicos siguen bajo la política sintáctica del workspace.

## Veredicto inicial (14e456ba)

| Pregunta | Veredicto | Motivo breve |
| --- | --- | --- |
| ¿Hay un agente propio real? | **SÍ** | Loop, herramientas, gate, checkpoints, journal y trazas son código del host (`apps/host/server/agent/own-*.mjs`), no un envoltorio del Harness. |
| ¿Es autónomo de verdad? | **PARCIAL** | Ejecuta turnos y herramientas con modelo real, pero el cierre no exige verificación fresca, el shell no estaba confinado y `/plan` no emitía plan estructurado en el runtime propio. |
| ¿Cumple estándares top? | **NO** | La fuga de `.env` por shell y la lectura fuera del workspace incumplían la intención declarada (`docs/OWN_AGENT_DESIGN.md`, sección de gate). |

## Matriz de evidencia

| Área | Evidencia medida en `14e456ba` | Estado inicial |
| --- | --- | --- |
| A. Loop y herramientas | `own-loop.mjs` (2.253 líneas), tools fs/shell/mcp, `MAX_TOOL_ROUNDS=64`; `node --test tests/own-*.test.mjs ...` → 338 tests, 337 pass, 0 fail, 1 skipped. | Real |
| B. Política y aprobaciones | `gate-policy.mjs` (`hardFloorDecision`, `manualDecision`, `planDecision`, `adjudicate`), `secret-paths.mjs`; `.env` literal bloqueado, pero `Get-Content ('.e'+'nv')` → `hardFloorDecision=null`, `adjudicate bypass=allow`, exit 0, imprime `AUDIT_SECRET=sk-live-...` (`leaked=true`). | Hueco real |
| C. Confinamiento del shell | `own-tools-shell.mjs:105` solo fija `cwd` y entorno limpio; `Get-Content ../outside.txt` → gate `allow`, exit 0, `leakedOutside=true`. | Hueco real |
| D. Verificación y plan | `checksAfterEdit` apagado por defecto (`tools-settings.mjs:44-47`, `scripts/own-coding-eval.mjs:41`); `MAX_VERIFY_STOP_NUDGES=2` y luego acepta texto; `runTurn` del puente retorna al runtime propio antes de `settlePlan` (`agent-bridge.mjs:532-535,910-915`); sonda `/plan`: frames `queued/start/delta/done`, sin frame `plan`. | Hueco real |

## Señales de falsa autonomía encontradas

1. **Bloqueo léxico de secretos**: solo se buscaban tokens literales; concatenar cadenas (`'.e'+'nv'`) evade el filtro.
2. **“Sandbox” inexistente**: el shell anunciaba el workspace como carpeta de trabajo, pero no impedía leer rutas fuera de ella.
3. **Cierre no verificado**: el agente podía terminar después de editar código sin un `exit 0` fresco; tras dos avisos el texto final se aceptaba igual.
4. **Verificación opcional**: `checksAfterEdit` estaba apagado por defecto en producto y eval.
5. **Plan no nativo**: `/plan` en el runtime propio no persistía ni emitía `plan`/`plan-step`; el puente no llegaba a `settlePlan`.
6. **Trazas incompletas**: las trazas `tool` no registraban el `exitCode` de los comandos de shell.

## Criterios de cierre

1. **Frontera real de seguridad para el shell**:
   - los secretos se bloquean también cuando la ruta se construye por concatenación de literales;
   - el runtime propio solo ejecuta comandos canónicos de verificación, scripts relativos dentro del workspace o lecturas permitidas con todas sus rutas dentro del workspace;
   - cualquier otro comando se deniega antes de ejecutarse.
2. **Cierre verificado por defecto y estricto**:
   - `checksAfterEdit` activo por defecto en producto y eval (el usuario puede apagarlo);
   - un cierre con código editado exige un `exit 0` fresco tras la última edición; al agotarse los avisos el turno termina bloqueado/no verificado;
   - la traza `tool` registra `exitCode`.
3. **Planificación nativa y benchmark real**:
   - `/plan` en el runtime propio parsea, persiste y emite `plan`; ejecutar un plan emite `plan-step` y actualiza estados;
   - benchmark real con el motor local en tareas fijas y multi-módulo, con defaults de producto, y métricas publicadas.

## Comandos y resultados iniciales

```text
npx tsc --noEmit
→ exit 0

node --test tests/own-*.test.mjs tests/gate-*.test.mjs \
  tests/checkpoint-restore.test.mjs tests/checkpoint-shell.test.mjs tests/checkpoints-http.test.mjs
→ 338 tests, 337 pass, 0 fail, 1 skipped (exit 0)

Referencia histórica de la medición inicial: motor real qwen4-ud-q4_k_xl en http://127.0.0.1:8080 (contexto 65536):
- average-bug con defaults: FAIL 0/1 (3 turnos, 14 peticiones, 12 tools, 3 errores, 0 project checks)
- average-bug con --checks-after-edit: PASS 1/1 (3 turnos, 59 peticiones, 86 tools, 4 errores, 23 checks)
```

Sondas aisladas (temporales, ya borradas):

```text
Get-Content ('.e'+'nv')     → secret_blocked=null, adjudicate=allow, exit 0, leaked=true
Get-Content ../outside.txt  → gate=allow, exit 0, leakedOutside=true
runTurn({ planTask, mode:'plan' }) → sin frame plan; settlePlan no se alcanza en own
```

## Implementación de cierre (2026-12-25)

1. **Frontera del shell**
   - `apps/host/server/agent/secret-paths.mjs`: `secretShellReference` une literales concatenados (`'.e'+'nv'`) y escapa backticks antes de buscar la ruta secreta.
   - `apps/host/server/agent/own-shell-policy.mjs`: el gate del runtime propio aplica `workspaceShellPolicy` a toda llamada de shell, en todos los modos y también en helpers. Solo permite checks canónicos (`classifyVerificationCommand`) cuando el turno no escribió ni editó `package.json`, configuración de checks, tests ni el script que corre el check; scripts directos dentro del workspace (`node archivo.js`, `python archivo.py`) solo si el archivo no se escribió ni editó en el turno; y comandos de lectura de `isReadOnlyShell` con todas sus rutas dentro del workspace. Lo demás se deniega antes de ejecutar, incluido `node -e` y rutas que usan casa/variables. El loop registra cada `write`/`edit` exitoso (propio o de un helper) y lo pasa a la política como `touchedPaths`.
   - Pruebas: `tests/own-secrets.test.mjs` cubre la concatenación, la política unitaria y el loop completo scripted con `Get-Content ('.e'+'nv')` y `Get-Content ../outside.txt` (ambos denegados, sin fuga). La regresión `own loop refuses a model-written script, its package check and node --test in bypass mode` escribe `evil.mjs`, lo ejecuta con `node`, escribe un `package.json` con `test: node evil.mjs` y llama a `npm test` y `node --test evil.mjs`: el check automático y los tres shells se deniegan, `pwned.txt` no existe y no se filtra nada.

2. **Cierre verificado por defecto y estricto**
   - `tools-settings.mjs`: `checksAfterEdit` queda `true` salvo un `false` guardado explícito; `profileView()` devuelve el mismo valor. `scripts/own-coding-eval.mjs` tiene `DEFAULT_CHECKS_AFTER_EDIT = true` y acepta `--no-checks-after-edit`.
   - `own-verification-evidence.mjs`: `hasFreshPass` exige `exitCode === 0`; `noteDirectVerification` guarda el `exitCode` real.
   - `own-loop.mjs`: tras dos avisos sin check fresco, el turno descarta el borrador y termina con `finishReason: 'verification-blocked'`; la traza `tool` incluye `exitCode`.
   - UI: `SettingsTools.tsx` indica que está activo por defecto y `AppGuide.tsx` más sus 8 traducciones añaden la fila “Project checks”.
   - Pruebas: `tests/own-verify.test.mjs`, `tests/settings-tools-checks.test.mjs`, `tests/own-observability.test.mjs` y `tests/app-guide-translations.test.mjs`.

3. **Plan nativo**
   - `own-loop.mjs`: un turno de planificación fuerza modo `plan`, parsea la respuesta con `parsePlan`, persiste en el `PlanStore` y emite `plan` (`event: proposed`). Un `planRun` emite `plan-step` al iniciar/terminar cada paso, guarda un resumen, actualiza estados y emite `plan` (`step`/`done`/`paused`).
   - `agent-bridge.mjs`: crea un único `PlanStore` compartido antes de construir el runtime propio y le pasa `plans` y `onPlan`.
   - Pruebas: `tests/own-plan.test.mjs` (propuesta persistida, ejecución con `once`, ejecución de todos los pasos).

## Verificación ejecutada tras el cierre

```text
npx tsc --noEmit → exit 0
node --test tests/own-*.test.mjs tests/gate-*.test.mjs \
  tests/checkpoint-restore.test.mjs tests/checkpoint-shell.test.mjs \
  tests/checkpoints-http.test.mjs tests/app-guide-translations.test.mjs \
  tests/settings-tools-checks.test.mjs
→ 354 tests, 353 pass, 0 fail, 1 skipped (exit 0)
```

Sonda de política del shell (resultados observados):

```text
Get-Content ('.e'+'nv')     → denegado: secreto ".env"
Get-Content ../outside.txt  → denegado: ruta fuera de la carpeta del chat
node test/stats.test.mjs    → permitido (script existente, no tocado en el turno)
npm test                    → permitido (harness sin cambios en el turno)
git status                  → permitido
node -e "1+1"              → denegado por la política de workspace
node evil.mjs               → denegado si evil.mjs se escribió o editó en el turno
npm test (package.json tocado) → denegado: el check no ejecuta código escrito por el modelo
```

## Referencia histórica: Qwen4-35B-A3B con defaults de cierre (corrida 1)

Solo referencia histórica; no es la medición vigente.

Motor: `qwen4-ud-q4_k_xl` (UD-Q4_K_XL, contexto 65536) en `http://127.0.0.1:8080`; runtime `own`; `mode=bypass`; `maxTurns=3`; `checksAfterEdit=true`; sin follow-up externo. Reportes: `docs/coding-eval-own-fixed-run1.json` y `docs/coding-eval-own-hard-run1.json`.

| Suite | Tareas | Pass | Turnos (total/avg) | Peticiones | Tools | Tool errors | Checks (pass/fail) | Contexto pico |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fija (`fixed`) | 5 (single-file) | 2/5 (40%) | 12 / 2.4 | 88 | 89 | 19 | 4 (2/2) | 4932/65536 |
| Multi-módulo (`hard`) | 5 (3-step) | 0/5 (0%) | 15 / 3.0 | 123 | 135 | 44 | 0 (0/0) | 3711/65536 |

Resultados por tarea (corrida 1):

- Fija: `average-bug` PASS (turno 1, check exit 0); `config-parse` PASS (turno 2, check exit 0); `cart-total`, `repo-hints`, `project-check` FAIL (check final exit 1; archivos de test protegidos intactos).
- Multi-módulo: las 5 tareas FAIL con check final exit 1; el modelo no llegó a escribir archivos en esa corrida (`toolsUsed: pwsh, read`), por lo que no hubo checks automáticos (0).

## Referencia histórica: Qwen4-35B-A3B, corrida 2 (repetibilidad)

Solo referencia histórica; no es la medición vigente.

Mismo motor, comando, runtime, modo, `maxTurns=3`, `checksAfterEdit=true` y sin follow-up externo. Reportes: `docs/coding-eval-own-fixed-run2.json` y `docs/coding-eval-own-hard-run2.json`.

| Suite | Tareas | Pass | Turnos (total/avg) | Peticiones | Tools | Tool errors | Checks (pass/fail) | Contexto pico |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fija (`fixed`) | 5 (single-file) | 3/5 (60%) | 10 / 2.0 | 70 | 68 | 13 | 4 (3/1) | 4560/65536 |
| Multi-módulo (`hard`) | 5 (3-step) | 0/5 (0%) | 15 / 3.0 | 107 | 129 | 33 | 1 (0/1) | 4090/65536 |

Resultados por tarea (corrida 2):

- Fija: `average-bug`, `config-parse` y `repo-hints` PASS; `cart-total` y `project-check` FAIL con check final exit 1; archivos protegidos intactos.
- Multi-módulo: las 5 tareas FAIL con check final exit 1; `invoice-pipeline` hizo 1 check automático que falló y las demás no llegaron a editar código.

Resumen de las dos repeticiones (10 tareas por suite y pasada): fija 5/10 (2/5 y 3/5; 40%–60% por corrida), multi-módulo 0/10 (0/5 en ambas). El rango y no un promedio único es la medida reportada: la varianza entre corridas es real. En ambos casos los checks automáticos solo contaron con `exitCode` real, y ninguna tarea pasó con el archivo de test modificado.

## Medición actual: Qwen3.8-Flash-Next con defaults nuevos (2026-12-25)

Motor: `qwen3.8-flash-next-iq3_s` (IQ3_S, contexto 65536, `Qwen3.8-Flash-Next-GSQ-RCO-IQ3_S-00001-of-00002.gguf`), servido en `http://127.0.0.1:8080` con `python nostroma.py launch --model iq3_s --context 64k --vision off --drafting off --tune skip --access local --port 8080 --yes --no-tui`. Hardware: NVIDIA GeForce RTX 5060 Ti 16 GB, Intel Core i7-11700F, 63.9 GiB RAM, Windows 11 x64; app 0.2.17, engine 0.1.62.

Runtime `own`, `mode=bypass`, defaults completos: `maxTurns=10`, `maxOutputTokens=2048`, `checksAfterEdit=true`, todos los grupos de herramientas (`tools.disabled=[]`), temperatura 0, thinking Off, timeout de turno 90 s, sandbox de permisos Node en los checks y rollback automático. Sin follow-up externo. Comando: `node scripts/own-coding-eval.mjs --base-url http://127.0.0.1:8080 --model qwen3.8-flash-next-iq3_s --suite hard --report ../../docs/coding-eval-own-hard-qwen38-20261225.json`. Reporte: `docs/coding-eval-own-hard-qwen38-20261225.json`.

| Suite | Tareas | Pass | Turnos (total/avg) | Peticiones | Tools | Tool errors | Checks (pass/fail) | Contexto pico | Caché (tokens/hit) | Costo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Multi-módulo (`hard`) | 5 (3-step) | **5/5 (100%)** | 5 / 1.0 | 50 | 62 | 5 | 17 (5/12) | 7660/65536 | 209 367 / 0.8158 | 0 USD |

Resultados por tarea (todas PASS en 1 turno):

- `invoice-pipeline`: 9 peticiones, 11 tools, 1 error, 4 lecturas, 3 checks (1 pass final, 2 fallos intermedios), pico 6178, caché 34 701 (0.7985).
- `csv-report`: 11 peticiones, 13 tools, 1 error, 6 lecturas, 3 checks (1/2), pico 6877, caché 48 501 (0.8312).
- `router-match`: 9 peticiones, 11 tools, 1 error, 4 lecturas, 3 checks (1/2), pico 6331, caché 35 228 (0.7981).
- `inventory-stock`: 9 peticiones, 11 tools, 1 error, 4 lecturas, 3 checks (1/2), pico 6043, caché 34 405 (0.8021).
- `log-report`: 12 peticiones, 16 tools, 1 error, 5 lecturas, 5 checks (1/4), pico 7660, caché 56 532 (0.8338).

Totales medidos: 23 lecturas (0 erróneas, 0 ignoradas, 0 repetidas), 5 errores de herramienta, 17 checks automáticos (5 pass final, 12 fallos intermedios), 256 637 tokens de entrada, 3704 de salida, 209 367 cacheados (acierto 0.8158), costo 0 USD por ser modelo local, pico de contexto 7660/65536 (promedio de pico 6617.8). Los archivos de test protegidos quedaron intactos y el check final de cada tarea salió 0. Esta es la medida de una corrida con estos defaults; no incluye velocidad ni una garantía fuera de este conjunto, modelo y hardware.

## Referencia histórica: Qwen4-35B-A3B con defaults nuevos (corrida 3, 2026-12-25)

Solo referencia histórica; no es la medición vigente. Esta corrida usó Qwen4-35B-A3B antes del cambio a Qwen3.8-Flash-Next.

Mismo motor `qwen4-ud-q4_k_xl`, runtime `own`, modo `bypass`, sin follow-up externo, con defaults actualizados: `maxTurns=10`, todos los grupos de herramientas habilitados (`tools.disabled=[]`), `checksAfterEdit=true`, `maxOutputTokens=2048`, sandbox de permisos Node en los checks y rollback automático al cerrar sin check fresco. Reporte: `docs/coding-eval-own-hard-run3.json`.

| Suite | Tareas | Pass | Turnos (total/avg) | Peticiones | Tools | Tool errors | Checks (pass/fail) | Contexto pico | Caché (tokens/hit) | Costo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Multi-módulo (`hard`) | 5 (3-step) | 1/5 (20%) | 41 / 8.2 | 237 | 219 | 55 | 10 (1/9) | 10803/65536 | 1 351 687 / 0.9058 | 0 USD |

Resultado por tarea: `invoice-pipeline` PASS en 1 turno (13 peticiones, 15 herramientas, 7 lecturas, 3 checks con 1 pass final, pico 4906, acierto de caché 0.8251); `csv-report` FAIL 0 checks; `router-match` FAIL 1 check; `inventory-stock` FAIL 4 checks; `log-report` FAIL 2 checks. Los archivos de test protegidos quedaron intactos. El cambio medido frente a las corridas 1 y 2 es 0/10 → 1/5 en la suite hard; no se afirma convergencia total del modelo local en las 5 tareas. En una corrida aislada de `invoice-pipeline` con los mismos defaults también fue PASS en 1 turno (9 peticiones, 4 lecturas, 3 checks, pico 6442, caché 0.8729).

Cierres verificados que sostienen esta corrida: sandbox real de SO para checks Node (`own-sandbox.mjs`, `tests/own-sandbox.test.mjs`), timeout estricto de shell foreground, rollback automático (`tests/own-verify.test.mjs`), contrato de proveedor estable (`own-providers.mjs`, `tests/own-provider-contract.test.mjs`), métricas de contexto/caché/costo en frames, trazas y reportes (`tests/own-usage-metrics.test.mjs`), y recuperación de llamadas XML locales más pista del test al fuente importado (`own-verify.mjs:nextFailingSourceHint`, `tests/own-xml-tool-calls.test.mjs`).

## Límites de esta auditoría

- Las sondas de seguridad se hicieron con el shell nativo de Windows (PowerShell); las ramas POSIX tienen la misma política en código, pero no se ejecutaron en esta máquina.
- El motor real puede no invocar el shell en pruebas libres; las sondas de shell usan prompts explícitos.
- La política del shell es sintáctica y portable (allowlist de comandos y rutas), no un sandbox del núcleo del sistema operativo; scripts del propio proyecto que se ejecutan como checks siguen siendo código confiable del proyecto.
- El benchmark mide convergencia en el conjunto fijo del repo; no es una comparación contra otros agentes. La medición vigente con defaults nuevos usa Qwen3.8-Flash-Next IQ3_S (suite hard) y se registra en `docs/coding-eval-own-hard-qwen38-20261225.json`; no se repitió la suite fija con estos defaults. Las corridas 1, 2 y 3 con Qwen4-35B-A3B se conservan como referencia histórica en `docs/coding-eval-own-fixed-run2.json`, `docs/coding-eval-own-hard-run2.json` y `docs/coding-eval-own-hard-run3.json`.
- La medición vigente de Qwen3.8-Flash-Next es una corrida real de 5 tareas hard (5/5, 1 turno por tarea); no es una garantía fuera de este conjunto, modelo y hardware. La variación entre ejecuciones de Qwen4-35B-A3B quedó documentada en las corridas históricas.
- Fase 7 (2026-12-25): P7.2 se cumple con un sandbox real de kernel (bubblewrap con namespaces de user, mount, PID, network, IPC y UTS, raíz read-only, espejo escribible y `/tmp` efímero) para Python y checks canónicos por shell. En Windows requiere WSL2 + bubblewrap y en Linux bubblewrap; otros sistemas fallan cerrado con `sandbox_unsupported`. Límites: `node_modules` se monta solo lectura cuando existe; Node directo conserva el sandbox de permisos; los comandos de shell de solo lectura no canónicos siguen bajo política sintáctica; Go, Rust, Make y `python -c` fallan cerrado con `sandbox_unsupported`.
- Fase 7: la corrida extendida real se hizo con Qwen4-35B-A3B UD-Q4_K_XL y dio 0/2 (fallos de check exit 1); no se reejecutó Qwen3.8-Flash-Next en la suite extendida. En la re-auditoría del 2026-12-26 la UI (interruptor de planes estructurados y guía) sí se abrió en navegador sobre una instancia aislada y se verificaron los nueve locales; ver la sección vigente arriba.
