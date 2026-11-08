# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

TypeScript MCP (Model Context Protocol) server for the MultiUAV-GUI ground control station. It is a git submodule of `llm_planner_gcs`; its main client is the GCS backend (`multiuav_gcs/server`, via `mcpClient.js`), which exposes these tools to its chat agents. UAV/GCS tools call the GCS REST API; AGV task tools call the separate RMF REST api-server. The default transport used by the GCS is HTTP streamable.

## Development Commands

Node `>=22.17.0` (`.nvmrc`: 22.17.1; run `nvm use`). ESM project (`"type": "module"`), so relative imports use the `.js` suffix even in `.ts` files.

```bash
npm install

# Dev with hot reload (tsx watch). Transport is argv[2]; defaults to stdio
npm run dev:http     # HTTP streamable, POST/GET/DELETE /mcp on SERVER_PORT (3001)
npm run dev:sse      # SSE: GET /sse + POST /messages
npm run dev:stdio
npm run dev:inspector  # MCP Inspector

# Offline tests (node:test via tsx) and type checking; no live services needed
npm test
node --import tsx --test test/rmfTasks.test.ts                          # one file
node --import tsx --test --test-name-pattern 'missing token' test/*.test.ts  # one test

npx tsc --noEmit
npm run format       # prettier on src/**/*.ts (format:check for CI-style check)

# Production
npm run build        # tsc --build -> ./lib/
npm run start:http   # also start:sse; the stdio script is misspelled "start:sdtio"
```

VS Code launch configs (`.vscode/`, `.aitk/mcp.json`): "Debug in Agent Builder", "Debug SSE in Inspector (Edge/Chrome)", "Debug STDIO in Inspector". Inspector uses ports 5173/3000.

## Architecture

### Startup and transports

- `src/index.ts` picks the transport. `stdio` and `sse` share the singleton `server` from `src/server.ts`; SSE keeps a single `transport` variable, so it supports one connection at a time.
- `src/httpStemeable.ts` (sic) ignores the singleton and calls `createServer()` per MCP session, keyed by the `mcp-session-id` header. Any module-level state in tool files is shared across sessions.
- `createServer()` registers resources (`src/resources.ts`), prompts (`src/prompts.ts`) and tools (`src/tools/index.ts`).
- `src/config.ts` reads `.env` (template: `src/.env.example`) once at import time. The guard switches are therefore fixed at startup.

### Two backends, two clients

- GCS: `src/utils.ts` exports `apiGet`, `apiPost`, `apiGetBinary` (axios, `MUAV_API_URL`), plus `textResult`/`errorResult` for building MCP responses.
- RMF: `src/utils/rmfApi.ts` `createRmfHttp` is an injectable HTTP function (tests inject a fake). Never route RMF calls through `apiGet`/`apiPost`, and never mix the two token settings.

### Tool modules (`src/tools/`, registered in `index.ts`)

| Module | Tools |
| --- | --- |
| `devices.ts` | `get_devices`, `download_device_camera_image` |
| `command.ts` | `send_command`, `load_mission_to_uav`, `start_mission`, `get_available_commands`, `send_task` |
| `agvCommand.ts` | Read-only `get_agv_fleet`, `get_agv_state`, `get_agv_action_status`, `get_agv_lidar`, `get_free_position_near`, `wait_seconds`; six guarded legacy motion tools |
| `rmfTasks.ts` | `agv_list_destinations`, `agv_go_to_place`, `agv_transport_cart`, `agv_cancel_task`, `agv_list_tasks` |
| `missions.ts` | Planner delegation and validation (see below), `mark_step_complete`, `show_mission_xyz`, `show_mission_to_user`, `submit_mission_plan` |
| `planning.ts` | `get_element_groups`, `get_registered_objects`, `get_bases_with_assignments` |
| `position.ts` | `get_fleet_telemetry` |
| `ros.ts` | Raw ROS tools; `registerRosTools` is deliberately commented out in `index.ts` |

Which agent sees which tool is decided by the `allowedTools` frontmatter of the agent definitions in the GCS repo (`multiuav_gcs/server/models/chat/agents/`), not here. Tools that look duplicated are intentional.

### Mission planning flow (`missions.ts`)

1. `request_mission_plan` (agent `planner`) and `delegate_mission_plan_generation` (agent `plannerFast`) share one handler, `registerPlannerDelegationTool`. It checks `targets_length`, converts the geodetic briefing to local XYZ with `POST /missions/convert/geodetic-to-xyz`, builds the planner prompt (device, target, obstacle and boundary data is encoded with `@toon-format/toon`), and spawns a GCS sub-agent with `POST /chat/subagents`. It returns immediately; the plan ID arrives later as a `[SUBAGENT_RESULT]` message.
2. The sub-agent finishes by calling `validate_mission` (`POST /missions/validate`). If the mission is valid, or if `is_final_attempt=true`, `persistAndNotifyParent` converts the mission back to geodetic coordinates, saves it (`POST /missions/plans`) and injects the result into the parent chat (`POST /chat/subagents/:chat_id/inject`). If the final call is skipped, the parent chat waits forever.
3. `submit_mission_plan` is intentionally not wired into the current flow. It is reserved for a future planner version.

Zod input schemas are in `src/schemas/`: `missions.ts` (`MissionSchemaXYZ`, `requestMissionPlanSchema`, ...), `collision.ts` (`ValidateCollisionsInputSchema`) and `common.ts` (position/waypoint primitives). The schemas still use zod 3.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `MUAV_API_URL` | `http://localhost:4000/api` | GCS backend API base URL |
| `MUAV_API_TOKEN` | - | Optional GCS API token |
| `SERVER_PORT` | `3001` | MCP server port (sse/http) |
| `REQUEST_TIMEOUT` | `5000` | GCS request timeout (ms) |
| `DEBUG` | `false` | `true`/`1` logs config at startup |
| `SSL_VERIFY` | `true` | `false` disables verification |
| `RMF_API_URL` | `http://localhost:8000` | RMF REST base URL, separate from the GCS API |
| `RMF_API_TOKEN` | Unset | Mandatory already-issued bearer token for every RMF REST request |
| `INDRA_DESTINATIONS_FILE` | `/home/grvc/work/Indra/indra/config/destinations.json` | Generated robot/destination catalog |
| `RMF_REQUEST_TIMEOUT` | `5000` | RMF HTTP request timeout (ms) |
| `MCP_AGV_DIRECT_MOTION` | Disabled | Only the exact value `enabled` restores legacy direct AGV/device-bound commands |
| `MCP_RAW_ROS` | Disabled | Only the exact value `enabled` permits raw ROS mutations; does not register ROS tools |

## Key Patterns

### Adding new tools

1. Add a `registerXTools(server)` function in `src/tools/` and call it from `src/tools/index.ts`.
2. Use `server.registerTool(name, { description, inputSchema }, handler)`. `server.tool(...)` is deprecated.
3. Return results with `textResult`/`errorResult` from `src/utils.ts`. RMF handlers return `{ok:true,...}` or `{ok:false,error,detail}` instead.
4. If an agent needs the tool, add it to that agent's `allowedTools` in the GCS repo.

### AGV task and motion invariants

- RMF handlers expose named destinations only. Validate robot and destination names
  against `INDRA_DESTINATIONS_FILE` before REST; derive staging/orientation from
  the catalog rather than accepting coordinates from the LLM. With `robot`, use
  `POST /tasks/robot_task`; without it, use `POST /tasks/dispatch_task` with
  `fleet_name: "bcr_bot"`. HTTP 400 maps to `rmf_rejected`; connection or timeout
  failures map to `rmf_unavailable`.
- Require `RMF_API_TOKEN` for every RMF HTTP request, including reads. Missing or
  blank tokens return `rmf_unavailable` with detail `RMF_API_TOKEN not set` without
  HTTP. Local `agv_list_destinations` needs no token. Preserve captured
  `{ok:false,error,detail}` failures and submission IDs from `state.booking.id`.
- Cart transport v2 navigates to both stations' `cart.staging`, using their yaw
  in radians. `pick_cart` receives `{station: from}` and `drop_cart` receives
  `{station: to}`; both action estimates are 60000 ms. A cart station missing
  staging is `not_a_cart_station` before REST. Do not revert to navigation to
  the dropoff center or an empty `drop_cart` description.
- Preserve `guardDirectMotion` (`src/utils/motionGuard.ts`) before HTTP in all six legacy motion handlers:
  `move_to_world_pose_agv`, `move_relative_robot_frame`, `cancel_agv_action`,
  `send_stop_agv`, `pickup_object_agv`, `drop_object_agv`. Their default response
  is `direct_motion_disabled`, with detail
  `use agv_go_to_place / agv_transport_cart / agv_cancel_task`.
- Preserve `guardDeviceMotion` in `send_command`, `load_mission_to_uav` and
  `start_mission`. Resolve the exact ID through `GET /devices` for each call;
  `platform.vehicleType=ugv` or `category=agv` denies. Unknown/ambiguous identity,
  unavailable lookup or classification returns `device_unresolved` before a
  command. Do not guess identity from a name or cache authorization decisions.
- Keep raw `pub_ros_topic` and `ros_service_call` behind `guardRawRos`; default
  denial is `raw_ros_disabled`. The raw and direct-motion switches are independent
  opt-ins for legacy demos. Keep `registerRosTools` unregistered in the default
  index. Keep existing read-only tools and all five RMF tools independent of
  these switches.
- `send_task` deliberately has no MCP guard: its input has no device target and
  the GCS selects recipients later. The AGV profile's `allowedTools` (ind-gcs) and
  rosbridge `topics_pub_glob` (ind-indra) must constrain this remaining bypass.
  Do not claim that MCP guards alone close end-to-end E7.

### Tests

`test/*.test.ts` use `node:test`. They mock axios/RMF HTTP, read the small catalog
`test/fixtures/destinations.json`, and drive the tools through
`InMemoryTransport.createLinkedPair()`. Preserve coverage for default denial
before mutation, explicit legacy opt-ins, fail-closed device resolution, read-only
and RMF tools that the switches leave alone, and exact v2 cart payloads. Offline
checks do not establish real REST behavior or physical safety. `test/json/*.json`
and `test/test.http` are manual request samples for the mission endpoints, not
automated tests.
