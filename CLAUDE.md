# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

TypeScript-based MCP (Model Context Protocol) server for the MultiUAV-GUI ground control station. UAV tools use the GCS backend API; AGV task tools use the separate RMF REST api-server. The default LLM transport is HTTP streamable transport. RMF tools were added in `2946e8e`; `a624e55` adds default-deny motion guards and cart transport v2.

## Development Commands

```bash
# Install dependencies
npm install

# Development with hot reload (choose one transport)
npm run dev:sse      # SSE transport on port 3001
npm run dev:stdio    # STDIO transport
npm run dev:http     # HTTP streamable transport

# Offline tests and type checking (no live services required)
npm test
npx tsc --noEmit

# Build for production
npm run build        # Outputs to ./lib/

# Production run
npm run start:sse    # SSE mode
npm run start:stdio  # STDIO mode
npm run start:http   # HTTP mode

# Debug with MCP Inspector
npm run dev:inspector
```

### VS Code Debugging

- **Debug in Agent Builder**: F5 with "Debug in Agent Builder" configuration
- **Debug SSE in Inspector**: Use "Debug SSE in Inspector (Edge/Chrome)" compound
- **Debug STDIO in Inspector**: Use "Debug STDIO in Inspector" compound

## Architecture

### Entry Points

- `src/index.ts` - Server launcher supporting three transports: `stdio`, `sse`, `http`
- `src/server.ts` - MCP server instance creation, registers resources/prompts/tools

### Core Components

| File               | Purpose                                                             |
| ------------------ | ------------------------------------------------------------------- |
| `src/config.ts`    | Environment configuration (API URL, tokens, timeouts)               |
| `src/utils.ts`     | GCS API helpers (`apiGet`, `apiPost`) for backend communication     |
| `src/utils/rmfApi.ts` | Injectable RMF HTTP client with bearer authentication and timeout |
| `src/utils/motionGuard.ts` | Direct AGV, device-bound and raw ROS authorization guards |
| `src/resources.ts` | MCP resources (devices, positions, missions, routes)                |
| `src/prompts.ts`   | Pre-built prompts (safety check, mission planning, status analysis) |

### Tool Modules (`src/tools/`)

| Module        | Tools Provided                                                                                |
| ------------- | --------------------------------------------------------------------------------------------- |
| `devices.ts`  | `get_devices` - List registered robots                                                        |
| `rmfTasks.ts` | `agv_list_destinations`, `agv_go_to_place`, `agv_transport_cart`, `agv_cancel_task`, `agv_list_tasks` |
| `agvCommand.ts` | Guarded legacy AGV motion plus read-only fleet/state/LIDAR tools |
| `ros.ts` | Raw ROS mutations guarded separately; module is not registered in the default tool index |
| `command.ts`  | `send_command`, `load_mission_to_uav`, `start_mission`, `get_available_commands`, `send_task` |
| `missions.ts` | `get_missions`, `build_mission`, `request_mission_plan`                                       |
| `planning.ts` | `get_registered_objects` - Get GPS-located inspection elements                                |
| `position.ts` | `get_fleet_telemetry` - Real-time UAV positions, battery, status                              |

### Schemas (`src/schemas/`)

- `missions.ts` - Zod schemas for `WaypointSchema`, `RouteSchema`, `MissionSchema`

## Configuration

Environment variables (via `.env` or process environment):

| Variable          | Default                     | Description              |
| ----------------- | --------------------------- | ------------------------ |
| `MUAV_API_URL`    | `http://localhost:4000/api` | Backend API base URL     |
| `MUAV_API_TOKEN`  | -                           | Optional API auth token  |
| `SERVER_PORT`     | `3001`                      | MCP server port          |
| `REQUEST_TIMEOUT` | `5000`                      | API request timeout (ms) |
| `DEBUG`           | `false`                     | Enable debug logging     |
| `RMF_API_URL` | `http://localhost:8000` | RMF REST base URL, separate from the GCS API |
| `RMF_API_TOKEN` | Unset | Mandatory already-issued bearer token for every RMF REST request |
| `INDRA_DESTINATIONS_FILE` | `/home/grvc/work/Indra/indra/config/destinations.json` | Generated robot/destination catalog |
| `RMF_REQUEST_TIMEOUT` | `5000` | RMF HTTP request timeout (ms) |
| `MCP_AGV_DIRECT_MOTION` | Disabled | Only the exact value `enabled` restores legacy direct AGV/device-bound commands |
| `MCP_RAW_ROS` | Disabled | Only the exact value `enabled` permits raw ROS mutations; does not register ROS tools |

## Key Patterns

### Adding New Tools

1. Create tool file in `src/tools/` following existing pattern
2. Use `server.registerTool(name, { description, inputSchema }, handler)` from MCP SDK (`server.tool(...)` is deprecated)
3. Register in `src/tools/index.ts` via `registerXTools(server)`
4. Use `apiGet`/`apiPost` for GCS communication; use the injectable client in `src/utils/rmfApi.ts` for RMF. Keep the endpoints and authentication settings separate.

### AGV task and motion invariants

- RMF handlers expose named destinations only. Validate robot and destination names
  against `INDRA_DESTINATIONS_FILE` before REST; derive staging/orientation from
  the catalog rather than accepting coordinates from the LLM.
- Require `RMF_API_TOKEN` for every RMF HTTP request, including reads. Missing or
  blank tokens return `rmf_unavailable` with detail `RMF_API_TOKEN not set` without
  HTTP. Local `agv_list_destinations` needs no token. Preserve captured
  `{ok:false,error,detail}` failures and submission IDs from `state.booking.id`.
- Cart transport v2 navigates to both stations' `cart.staging`, using their yaw
  in radians. `pick_cart` receives `{station: from}` and `drop_cart` receives
  `{station: to}`; both action estimates are 60000 ms. A cart station missing
  staging is `not_a_cart_station` before REST. Do not revert to navigation to
  the dropoff center or an empty `drop_cart` description.
- Preserve `guardDirectMotion` before HTTP in all six legacy motion handlers:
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
  opt-ins for legacy demos, read once at startup. Preserve the unregistered
  `registerRosTools` call in the default index. Keep existing read-only tools and
  all five RMF tools independent of these switches.
- `send_task` deliberately has no MCP guard: its input has no device target and
  the GCS selects recipients later. This residual bypass must be constrained by
  the AGV profile's `allowedTools` (ind-gcs) and rosbridge `topics_pub_glob`
  (ind-indra). Do not claim that MCP guards alone close end-to-end E7.
- Verify changes with `npm test` and `npx tsc --noEmit`. Tests under `test/` mock
  HTTP and use a small destinations fixture and in-memory MCP transport. Preserve
  coverage for default denial before mutation, explicit legacy opt-ins, fail-closed
  device resolution, unaffected read-only/RMF tools and exact v2 cart payloads.
  Offline checks do not establish real REST behavior or physical safety.

### Tool Handler Structure

```typescript
server.registerTool(
  'tool_name',
  {
    description: 'Tool description',
    inputSchema: { param: z.string().describe('Param description') },
  },
  async ({ param }) => {
    const result = await apiGet('/endpoint');
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  }
);
```

## Dependencies

- `@modelcontextprotocol/sdk` - MCP server framework
- `axios` - HTTP client for backend API
- `zod` - Schema validation for tool inputs
- `express` - SSE/HTTP transport server
