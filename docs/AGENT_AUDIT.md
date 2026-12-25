# Auditoría del agente propio (`Nostroma_Ai`)

Fecha de la medición inicial: 2026-12-25. Revisión auditada: `14e456ba` (rama `pr/verified-closeout`).
La auditoría se hizo sin modificar el repo; las sondas se ejecutaron en una carpeta temporal fuera del proyecto.

## Veredicto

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
