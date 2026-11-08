# REPORT4 — tools del supervisor (E4/E8, D12, D15)

Estado: completado en `/home/grvc/work/px4/llm_planner_gcs/mcp_server`, rama `feat/vehicle-aware-planning`. No se cambió de rama, no hubo commits, push, instalación de paquetes, ROS, contenedores ni llamadas al supervisor real.

Actualización v1.3: `agv_go_to` acepta `if_occupied: "fail" | "nearest_free"`, por defecto `"fail"`. El cuerpo enviado siempre incluye ese valor; `destination_occupied` conserva `by` y `alternatives` sin modificación. Cuando termina correctamente, el resultado propaga `destination` y `requested` para informar una redirección `nearest_free`. La descripción explica ambas opciones.

## Archivos cambiados

- `src/tools/supervisor.ts` (nuevo): registro de las herramientas, estado de sesiones en memoria, validación local del catálogo, límites de movimiento, propagación de errores y espera long-poll.
- `src/utils/supervisorApi.ts` (nuevo): cliente HTTP inyectable para el supervisor.
- `src/tools/index.ts`: registra `registerSupervisorTools`.
- `src/config.ts`: añade `SUPERVISOR_URL`, `SUPERVISOR_REQUEST_TIMEOUT`, `SUPERVISOR_COMMAND_TIMEOUT_S` y `MCP_ACTOR_ID`.
- `src/.env.example`: documenta esas variables.
- `test/supervisor.test.ts` (nuevo): pruebas offline con mock HTTP.

## Diff resumido

- El movimiento nuevo sólo llega al supervisor: `take_control` guarda `{session, generation}` por robot y ningún resultado expone el token.
- Sin sesión local los comandos devuelven `not_owner` sin HTTP; `control_revoked`, `stale_session` y `not_owner` del supervisor eliminan la sesión local.
- `agv_go_to`, `agv_pick_cart` y `agv_place_cart` validan el catálogo antes de HTTP; `agv_move` limita forward a 2 m, backward a 1 m y rotate a 180 grados.
- Cada comando acepta `202 {command_id}` y consulta `GET .../commands/{id}?wait=30` hasta estado final o el límite configurado (180 s por defecto). Al expirar devuelve `timeout` y no envía `stop`.
- Errores del supervisor, incluso códigos desconocidos, se devuelven sin traducir; errores de conexión/timeout se devuelven como `supervisor_unavailable`.
- `agv_interrupt_task` usa exactamente `on_task: "pause"`; `agv_take_control` usa `on_task: null`.

## Tools para añadir al perfil `agv` de ind-gcs

`agv_supervisor_state`, `agv_take_control`, `agv_interrupt_task`, `agv_release_control`, `agv_go_to`, `agv_move`, `agv_pick_cart`, `agv_place_cart`, `agv_drop_cart`, `agv_stop`.

`agv_interrupt_task` está descrita explícitamente como operación que requiere `TOOL_APPROVAL_REQUIRED` y pausa una tarea RMF. La política efectiva debe configurarla `ind-gcs` al añadirla al perfil; este repositorio no contiene ese perfil.

## Verificación

Primero se ejecutó RED:

```text
node --import tsx --test test/supervisor.test.ts
ERR_MODULE_NOT_FOUND: Cannot find module '.../src/tools/supervisor.js'
tests 7
pass 0
fail 7
```

Salida final real de `npm test`:

```text
> muav_gui_assistant@0.0.1 test
> node --import tsx --test test/*.test.ts

1..33
# tests 33
# suites 0
# pass 33
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 838.012054
```

Salida real de `npx tsc --noEmit`: sin salida, código de salida 0.

`git diff --check`: sin salida, código de salida 0.

Las pruebas nuevas cubren: rutas y cuerpos exactos, sesión opaca/no expuesta, falta de sesión sin HTTP, limpieza por revocación, límites de `move`, destinos/estaciones inválidos sin HTTP, polling hasta `failed` y timeout sin `stop`, propagación de código desconocido, los dos modos de toma de control y las dos variantes `if_occupied` de `go_to`.

## No verificado

- No se llamó al supervisor real ni a ROS/RMF; la integración HTTP real, el long-poll de 30 s y la restauración posterior a `release_control` quedan para simulación.
- El handler MCP actual no recibe el `chatId` del GCS. Por ello el actor usa `MCP_ACTOR_ID`, con valor por defecto `"llm"`. Si ind-gcs expone el chatId al MCP, debe pasarlo o configurar esa variable con el identificador adecuado; de otro modo la identidad cooperativa no distingue chats.
