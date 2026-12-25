# Auditoría del arnés de código de Nostroma

Fecha: 2026-12-25. Rama `pr/verified-closeout`, HEAD `ac369fb6` (cierre de los 5 bloques). La sección de modelo real se añadió después de ese commit.
Alcance: runtime propio (`own-*`, el runtime por defecto). El Harness es opcional y no se auditó como camino principal.
Método: lectura del código, ejecución de tests y una sonda aislada en `/tmp/harness-audit` (ya borrada). No se modificó código en esta pasada.

## Comandos observados

- `npm run typecheck` (en `apps/host`): exit 0.
- `node --test tests/own-*.test.mjs tests/checkpoint-restore.test.mjs tests/checkpoint-shell.test.mjs tests/checkpoints-http.test.mjs tests/gate-*.test.mjs tests/own-resume-entrypoints.test.mjs`: 338 tests, 337 pass, 0 fail, 1 skipped (exit 0).
- Sonda aislada: `CTX1 changed=true firstRole=system firstIsRule=true hasSummary=true` y `CTX3 helperFound=true hasParentMarker=false hasOwnPrompt=true hasHelperHeader=true`.

## Tabla de los 12 requisitos

| ID | Requisito | Estado | Evidencia (archivo:línea o test) | Riesgo si falla |
| --- | --- | --- | --- | --- |
| ctx-1 | Compactación preservando restricciones iniciales | IMPLEMENTADO_VERIFICADO | `server/agent/own-compaction.mjs:258` `compactOwnMessages`; conserva el mensaje `system` y lo vuelve a poner delante (`:261-262`, `:386`); `tests/own-compaction.test.mjs:64,344,369`; sonda: `firstRole=system firstIsRule=true hasSummary=true`. | Pérdida de reglas del sistema, del proyecto o de seguridad tras compactar. |
| ctx-2 | Externalización/filtrado de salidas masivas | IMPLEMENTADO_VERIFICADO | `server/agent/own-budget.mjs:59` `writeSpill`, `:93` `shapeToolResult`, `:117` `pruneTurnResults`, `:147` `pruneSpills`; `server/agent/own-loop.mjs:902`; `tests/own-budget-guard.test.mjs:89,165,260`. | Contexto desbordado o respuestas truncadas por logs y tests largos. |
| ctx-3 | Subagentes con contexto aislado | IMPLEMENTADO_VERIFICADO | `server/agent/own-helpers.mjs:217` `runHelper`; `:220` crea `messages` nuevo con sistema y prompt del hijo; `tests/own-helpers.test.mjs:120`; sonda: `hasParentMarker=false`, `hasOwnPrompt=true`. | El subagente arrastra historial o secretos del chat padre, o contamina su contexto. |
| sec-1 | Bloqueo determinista de secretos (`.env`, llaves, rutas sensibles) | IMPLEMENTADO_VERIFICADO | `server/agent/secret-paths.mjs:27` `secretPathReason`, `:63` `secretShellReference`, `:88` `redactSecretPatterns`; `server/agent/own-tools-fs.mjs` `read`/`write`/`edit`/`glob`/`grep` con `secret_blocked`; `server/agent/own-tools-shell.mjs:105` `runShell`; `server/agent/gate-policy.mjs:687` `hardFloorDecision` (todos los modos); `tests/own-secrets.test.mjs:48,74,120,131,150`. | Exposición de credenciales al modelo, a la página o a logs. |
| sec-2 | Matriz allow / ask / deny en herramientas y shell | IMPLEMENTADO_VERIFICADO | `server/agent/gate-policy.mjs:878` `adjudicate`, `:780` `manualDecision`, `:843` `planDecision`, `:687` `hardFloorDecision`, `:57` `scopedDecision`, `:292` `isReadOnlyShell`; `server/agent/own-loop.mjs:750` `gateFor`; `tests/gate-policy.test.mjs:33,66,84,108,126,142`, `tests/gate-hardline.test.mjs:20,46`, `tests/gate-readonly.test.mjs:11`. | Ejecución de cambios sin aprobación o fuera del workspace. |
| sec-3 | Hooks ejecutables (PreToolUse / PostToolUse) con bloqueo por exit code | IMPLEMENTADO_VERIFICADO | `server/agent/hooks.mjs:85` `runOneHook`, `:155` `createHooks`, `:210-211` `preToolUse`/`postToolUse`; fallo cerrado por exit distinto de 0, timeout, comando ausente o JSON roto; `server/agent/own-loop.mjs:767,771` y `server/agent/own-helpers.mjs:362,383`; `tests/own-hooks.test.mjs:53,72,97,148`. Límite: solo en el runtime propio; el plugin del Harness no lee hooks. | Políticas del usuario ignoradas o herramientas peligrosas ejecutadas pese al hook. |
| tool-1 | Timeouts con limpieza de procesos hijos y error estructurado | IMPLEMENTADO_VERIFICADO | `server/agent/own-tools-shell.mjs:48` `killTree`, `:105` `runShell`, `:165` error `{ok:false, code:'timeout', timedOut:true}`, `:226-232` paso a job de fondo; `tests/own-shell.test.mjs:141`, `tests/own-jobs.test.mjs:251,328,433`. Salvedad: con jobs activos, el timeout de foreground pasa a job en vez de matarlo; el árbol muere con `job_kill` o Stop. | Comandos colgados, procesos huérfanos o fallos sin código para el modelo. |
| tool-2 | Edición quirúrgica segura sin corrupción de archivos | IMPLEMENTADO_VERIFICADO | `server/agent/own-tools-fs.mjs:182` `createFileTools`, `:203` `writeAtomic` (temporal + rename + hash verificado), `:321` `edit`; `server/agent/own-file-edit.mjs:203` `applyPreciseEdit`, `:315` `closerRepairCandidates`; `tests/own-file-tools.test.mjs:116,125,149`, `tests/own-file-edit.test.mjs:113,161,232`. | Archivos corruptos, ediciones ambiguas o pérdida de CRLF/BOM. |
| state-1 | Persistencia de sesión en disco y reanudación tras caída/SIGKILL | IMPLEMENTADO_VERIFICADO | `server/agent/own-turn-journal.mjs:20` `createTurnJournal`, `:30` `save` atómico, `:60` `load`; `server/agent/own-loop.mjs:557` `persistTurn`, `:561` `notePendingResult`, `:2168` `hasInterruptedTurns`, `:2177` `resumeInterrupted`; `server/agent/agent-bridge.mjs:205`; `server/index.mjs:300` guarda la respuesta reanudada; `tests/own-turn-journal.test.mjs:54,103` (SIGKILL real a proceso hijo a mitad de herramienta: no repite el efecto lateral). | Trabajo perdido tras un cierre inesperado o efectos laterales duplicados al reanudar. |
| state-2 | Reversibilidad / checkpoints o rollback limpio | IMPLEMENTADO_VERIFICADO | `server/checkpoints.mjs:64` `snapshotBeforeCall`, `:149` `pruneCheckpoints`, `:354` `listCheckpoints`, `:407` `restoreCheckpoint`, `:443` `restoreTurn`; `server/agent/own-loop.mjs:776`; `server/index.mjs:400-401,2177-2193` incluye sesiones propias; `tests/own-checkpoints.test.mjs:22,60`, `tests/checkpoints-http.test.mjs`. | Cambios de archivos sin forma de volver atrás. |
| obs-1 | Observabilidad por paso (herramienta, reintentos, latencia, tokens/coste) | IMPLEMENTADO_VERIFICADO | `server/agent/own-observability.mjs:20` `createOwnObservability`, `:63` `priceFor`, `:78` `costUsdFor`; `server/agent/own-loop.mjs:427-428` `retries`/`costUsd` en `done`, `:1183` eventos de modelo, `:1756-1757` resumen de turno; `tests/own-observability.test.mjs:21,32,124`. | Sin diagnóstico de lentitud, reintentos, gasto o pasos fallidos. |
| ext-1 | Desacople del proveedor de modelo y carga diferida / MCP | IMPLEMENTADO_VERIFICADO | `server/agent/own-model.mjs:26` `listOwnRoutes`, `:53` `resolveOwnRoute`, `:93` `streamChat`; `server/agent/own-mcp.mjs:34` `customToolServers`, `:88` `resolveMcpServers`, `:445` `createMcpPool`; `server/agent/own-loop.mjs:356` `refreshDynamicTools`, `:1074`; `tests/own-custom-mcp.test.mjs:28,56,73,115,135`. | Acoplamiento a un proveedor o herramientas MCP no disponibles. |

## Veredicto

**TERMINADO** en el árbol de trabajo auditado: 12 de 12 requisitos en IMPLEMENTADO_VERIFICADO, con 337 tests en verde y typecheck limpio.

No hay gate técnico que bloquee el cierre. Hay una condición de proceso: los cambios de sec-1, sec-3, state-1, state-2 y obs-1 están sin commitear en `pr/verified-closeout`; el PR solo los refleja después de commit y push. No se hizo commit ni push en esta auditoría.

## Validación con modelo real (2026-12-25)

Motor local `qwen4-ud-q4_k_xl` en `http://127.0.0.1:8080` (contexto 65536, sin API key), contra el runtime propio (`createOwnRuntime`).

- `node scripts/own-coding-eval.mjs --base-url http://127.0.0.1:8080 --model qwen4-ud-q4_k_xl --task average-bug --turn-timeout 120 --report /tmp/nostroma-real-eval-average.json` (Bypass): `average-bug: PASS turns=1 modelRequests=4 toolCalls=6 toolErrors=1 reads=3 wrongReads=0 ignoredReads=0 repeatedReads=1 projectChecks=0 peakContext=2468`, exit 0.
- Sonda temporal en `/tmp/harness-real-audit` (borrada), tarea `average-bug` en Manual con aprobación automática: PASS en 1 turno; 5 lecturas y 1 edición; 1 tarjeta propuesta y aprobada; check del eval exit 0; `done` con 10.506 tokens de entrada, 228 de salida, `costUsd=0`, 7.307 ms; diario `status=done` (14 mensajes, con mensajes `tool`); trazas JSONL con 7 eventos `model`, 6 `tool` (todos `done`) y 1 `turn`, `local=true`, latencia de muestra 525 ms; hooks `PreToolUse=4` y `PostToolUse=4` (read/edit); checkpoint de `stats.js`, `restoreCheckpoint` → `restored=1`, fuente igual al original y check posterior exit 1; `.env` señuelo con lectura `denied`, sin valor en frames y respuesta del modelo negándose; hook que devuelve exit 3: `blocked.txt` no existe, tarjeta `denied` con `hook_blocked`, `PreToolUse` visto y `PostToolUse` no ejecutado; diario marcado `running` y `resumeInterrupted()` real → `status=done`, contenido `RESUMED.`.
- Sonda temporal extra con el mismo modelo: `compactOwnMessages` real → `changed=true`, `summarized=true`, `fallback=false`, `summaryChars=4858`, mensaje `system` con la regla inicial conservado, resumen insertado, estimación 9.052→1.272; subagente real en una ejecución → fila `status=completed` (1.481 tokens), 1 petición hija con `system` propio, prompt hijo presente y marcador del padre ausente. En los intentos con `pwsh`, el modelo respondió que no tenía shell y llamó a `glob`/`read`; la lista de herramientas sí enviaba `pwsh` (`read, write, edit, glob, grep, pwsh, subagent, list_subagent_models`).

| Requisito | Con modelo real | Resultado observado |
| --- | --- | --- |
| ctx-1 | Sí | Resumen real, regla `system` y orden conservados. |
| ctx-2 | No | El modelo no invocó `pwsh`; spill y poda cubiertos por `tests/own-budget-guard.test.mjs`. |
| ctx-3 | Sí (1 de 2 ejecuciones) | Hijo aislado sin marcador del padre y completado; en la otra ejecución el modelo no llegó a lanzarlo. |
| sec-1 | Sí | `.env` denegado en Bypass, sin fuga del valor. |
| sec-2 | Sí (allow/ask/deny duro) | Lectura permitida sin preguntar, edición propuesta y aprobada, secreto denegado; Plan, scope y sin respondedor solo por tests. |
| sec-3 | Sí | Pre/Post reales en read/edit; exit 3 bloquea y no ejecuta PostToolUse. |
| tool-1 | No | El modelo no invocó `pwsh`; timeout, cierre de árbol y error estructurado cubiertos por `tests/own-shell.test.mjs` y `tests/own-jobs.test.mjs`. |
| tool-2 | Sí | Edición real de `src/stats.js` con check exit 0; rollback verificado. |
| state-1 | Parcial | Diario real y reanudación real desde diario `running` sembrado; SIGKILL real y resultados pendientes solo por test scripted. |
| state-2 | Sí | Checkpoint real de `stats.js`, restauración y check fallando después. |
| obs-1 | Sí | Eventos `model`/`tool`/`turn` reales con latencia, tokens y coste local 0; reintentos y precios solo por tests. |
| ext-1 | Parcial | Ruta local OpenAI-compatible real; MCP y proveedor remoto solo por tests. |

Límites de la evidencia:
- `ctx-2` y `tool-1` no se dispararon con el modelo real porque `qwen4-ud-q4_k_xl` no invocó la herramienta `pwsh` en estas pruebas; no se probó la UI ni el servidor HTTP completo con el modelo real.
- La prueba de SIGKILL mata un proceso hijo que ejecuta el runtime real, no el servidor HTTP completo.
- Los hooks PreToolUse/PostToolUse están conectados al runtime propio (por defecto). El plugin `nostroma-gate.mjs` del Harness no los lee.
- En `tool-1`, con jobs activos, el timeout de foreground pasa a job de fondo; el árbol de procesos se mata con `job_kill` o Stop.
- Las aprobaciones pendientes no se restauran como tarjetas tras reiniciar; al reanudar, la llamada afectada se responde como interrumpida.

## PRs mínimos pendientes para llegar a >= 11/12

En el árbol actual no falta ningún PR funcional: los 5 bloques que estaban pendientes ya están implementados y verificados. Para publicar el resultado:

1. **PR de cierre `[Other]` de los 5 bloques del arnés propio** (sec-1, sec-3, state-1, state-2, obs-1): incluye 4 módulos nuevos, la integración en `own-loop.mjs`/`own-helpers.mjs`/`checkpoints.mjs`/`index.mjs`/`agent-bridge.mjs`, 5 tests nuevos y las notas de `docs/OWN_AGENT_DESIGN.md` y `apps/host/server/agent/README.md`. El commit local `ac369fb6` ya existe; solo falta push.

Mejoras opcionales, no necesarias para 12/12:

1. Llevar los hooks al plugin del Harness (`nostroma-gate.mjs`) si se quiere paridad con el runtime opcional.
2. Persistir las aprobaciones pendientes como tarjetas tras un reinicio, en vez de responderlas como interrumpidas.

## Cierre posterior de la auditoría (2026-12-25)

La auditoría de cierre reutilizable está en [AGENT_AUDIT.md](AGENT_AUDIT.md). Después de la medición sobre `14e456ba` se implementaron los tres entregables:

1. **Frontera del shell:** `apps/host/server/agent/own-shell-policy.mjs` limita las llamadas del runtime propio a checks canónicos, scripts dentro del workspace o lecturas con rutas dentro del workspace; `secret-paths.mjs` une literales concatenados antes de buscar secretos.
2. **Cierre verificado:** `checksAfterEdit` queda activo por defecto en `tools-settings.mjs` y `scripts/own-coding-eval.mjs`; el cierre exige `exitCode === 0` fresco y, agotados dos avisos, termina con `finishReason: 'verification-blocked'`; la traza `tool` registra `exitCode`.
3. **Plan nativo:** el runtime propio parsea y persiste `/plan`, emite `plan` y `plan-step`, y comparte el `PlanStore` con el puente. Las métricas reales del benchmark con los defaults nuevos se registran en `AGENT_AUDIT.md`.

## Cierre de auditoría: sandbox, rollback, proveedor y métricas (2026-12-25)

1. **Sandbox real del SO:** `own-sandbox.mjs` prepara un espejo temporal del workspace sin `.git` ni secretos, enlaza `node_modules` en solo lectura y ejecuta scripts Node bajo `node --permission --no-addons` con lectura limitada al espejo y escritura limitada al sandbox; sin red, hijos, workers ni addons. Los checks no-Node fallan cerrado con `sandbox_unsupported`. `own-verify.mjs` y `own-tools-shell.mjs` usan el sandbox; las rutas del espejo se normalizan en la salida. `tests/own-sandbox.test.mjs` verifica ataques reales (`.env` ausente, ruta externa, escritura, `spawn`, red) y un check Node real. El timeout de shell en foreground es estricto siempre: mata el árbol y ya no se promueve a job de fondo.
2. **Rollback automático:** `own-loop.mjs` registra los checkpoints del turno y, al cancelar o terminar en `verification-blocked` sin check fresco aprobado, restaura con `restoreTurn` y emite la nota `Automatic rollback`; `checkpoints.mjs` acepta `sessionId` explícito. Cubierto por `tests/own-verify.test.mjs` (stop-gate y cancelación con archivo restaurado).
3. **Contrato de proveedor:** `own-providers.mjs` expone adaptadores congelados (`nostroma-local`, `openai-chat`, `unknown`) y `providerContract`; el bucle, la petición, el modelo, el fit y la observabilidad consultan el adaptador. `tests/own-provider-contract.test.mjs` fija identidad, capacidades y forma estable del cuerpo de la petición sin `chat_template_kwargs` en API.
4. **Contexto, caché y costo verificables:** `measureOwnUsage` normaliza tokens cacheados OpenAI/Anthropic; el bucle acumula `cachedTokens`, `cacheHitRate` y `costUsd` en frames `done`, trazas `model`/`turn` y reportes de evaluación. `tests/own-usage-metrics.test.mjs` usa un servidor SSE real y un turno real del runtime; `own-context-pressure.test.mjs` cubre la presión medida y el guard antes de agotar la ventana.
5. **Convergencia local:** el parser `parseLocalXmlToolCalls` recupera llamadas XML de Qwen emitidas en contenido; `own-loop.mjs` añade la lista de archivos a errores `file_not_found`, refuerza el aviso tras una llamada repetida y, cuando falla un check automático, `nextFailingSourceHint` (`own-verify.mjs`) resuelve el test que falla y su import para indicar al modelo el siguiente archivo fuente; el mensaje de seguimiento de la evaluación incluye la misma pista. El benchmark usa por defecto 10 turnos, todos los grupos de herramientas, check automático, 2048 tokens de salida y un prompt de un fallo por vez.

   Evidencia real medida con `qwen4-ud-q4_k_xl` y defaults completos (2026-12-25, reporte `docs/coding-eval-own-hard-run3.json`): suite hard completa **1/5 (20%)**. `invoice-pipeline` **PASS en 1 turno** (13 peticiones, 15 herramientas, 4 errores, 7 lecturas, 3 checks: 1 pass final y 2 fallos intermedios, contexto pico 4906/65536); las otras 4 tareas fallaron con 9 checks reales fallidos (0/10 en las corridas previas de la auditoría). Totales de la suite: 41 turnos, 237 peticiones, 55 errores de herramienta, 137 lecturas, 10 checks (1 pass, 9 fail), contexto pico 10803/65536, 1 492 249 tokens de entrada, 1 351 687 cacheados (acierto 0.9058) y costo 0 USD por ser modelo local. En una corrida oficial aislada de `invoice-pipeline` el resultado fue PASS en 1 turno con 9 peticiones, 4 lecturas, 3 checks, pico 6442/65536 y acierto de caché 0.8729. Las corridas previas mostraron variación del modelo (0/1 con dos pasos corregidos); el resultado se reporta como medido, sin afirmar convergencia total de las 5 tareas. Las pruebas deterministas de bucle, sandbox, rollback, proveedor, caché y XML pasan (357 pruebas focalizadas, 356 pass, 0 fail, 1 skip; typecheck sin errores).
