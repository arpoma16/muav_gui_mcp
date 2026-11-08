# ind-mcp — TASK3 completion report (Wave 2 resumed)

Date: 2026-11-08
Status: COMPLETE for TASK3 Part A and Part B, verified offline.
Branch: feat/vehicle-aware-planning (unchanged).
Baseline: 2946e8e1d2d745f98d7f351c3533024e4cfba2eb.
This report supersedes the previous blocked REPORT2.md. TASK3 resolves and overrides TASK2's ambiguous targeting rules. Contract headings still say v1, but their v2 sections/history contain the authorized transport changes; those sections were implemented without editing the contracts.

## Files changed

- src/tools/agvCommand.ts: add guards to six direct AGV handlers, preserving all legacy code.
- src/tools/command.ts: guard send_command, load_mission_to_uav and start_mission before command/mission requests.
- src/tools/ros.ts: guard both raw mutation tools; registration remains disabled in the unchanged tool index.
- src/config.ts: add independent exact-value environment switches MCP_AGV_DIRECT_MOTION and MCP_RAW_ROS, both disabled unless their value equals enabled.
- src/utils/motionGuard.ts (new): shared direct, raw and fail-closed device guards.
- src/tools/rmfTasks.ts: transport v2 staging at both ends, destination station in drop_cart, 60000 ms drop estimate; require staging on both cart stations.
- test/motionGuard.test.ts (new): 12 offline guard, compatibility and RMF-isolation tests using mocked HTTP.
- test/rmfTasks.test.ts: update exact request equality for v2 and add missing-staging rejection coverage.
- README.md: concise policy, opt-in switches, residual send_task risk and transport v2 requirements.

No dependency, package.json, lockfile, fixture, tool-index or other source files were changed. No branch or commit was created. REPORT2.md is the only delivery artifact written outside the MCP repository.

## Implemented behavior and detection criterion

1. Six direct AGV tools return exactly {ok:false,error:"direct_motion_disabled",detail:"use agv_go_to_place / agv_transport_cart / agv_cancel_task"} before any GCS HTTP unless MCP_AGV_DIRECT_MOTION=enabled.
2. Device-bound tools query GET /devices for each invocation, with no classification cache, and match the exact ID. platform.vehicleType=ugv OR category=agv denies. Unknown IDs, duplicate IDs, unavailable/malformed catalogs and missing or unrecognized classifications return device_unresolved before any mutation. Known UAV types pass unchanged. Known usv is classified as non-ground. Legacy direct enablement restores the old device-bound behavior without lookup.
3. Raw ROS publishing and service calls return raw_ros_disabled before any HTTP unless the separate MCP_RAW_ROS=enabled switch is set. Neither switch enables the other. Read-only ROS and AGV tools remain usable; the map-reading service inside get_free_position_near is unaffected.
4. send_task remains intentionally unguarded, as TASK3 explicitly requires. The original request/behavior is preserved. README records that the residual path depends on ind-indra's rosbridge topics_pub_glob and ind-gcs's AGV allowedTools restrictions. This MCP change alone is NOT a claim of end-to-end E7 closure.
5. All five RMF tools remain independent of both motion switches. No interrupt, resume, kill, supervisor integration or new tool was introduced.
6. Cart transport navigates to pickup.cart.staging and dropoff.cart.staging using their yaw in radians. pick_cart.station=from, drop_cart.station=to; both estimates are 60000 ms. Missing staging is not_a_cart_station before REST. Names, robot validation, RMF envelopes and request identity retain prior behavior.

Authoritative device evidence from the prior read-only investigation: MCP src/tools/devices.ts exposes /devices platform.vehicleType; GCS server/models/devices.js:112-142 constructs it from deviceModel; server/config/status.js:60-67 defines ugv and non-ground types. No robot-name guessing or mission_id lookup was introduced.

## Movement inventory

Line references below refer to the final source. The movement column identifies the underlying legacy capability; the policy below governs whether it is callable by default. “Indirect” identifies preparation or agent continuation; it does not assert that the endpoint itself actuates a robot.

| Tool — source registration | Endpoint / flow | Produces or affects AGV movement? |
| --- | --- | --- |
| move_to_world_pose_agv — src/tools/agvCommand.ts:60 | POST /ros/action_send_goal_raw | Yes, direct navigation goal |
| move_relative_robot_frame — src/tools/agvCommand.ts:392 | GET /ros/subscribe_once, then POST /ros/action_send_goal_raw | Yes, direct navigation goal |
| cancel_agv_action — src/tools/agvCommand.ts:174 | POST /ros/action_cancel_raw | Yes, changes navigation execution |
| send_stop_agv — src/tools/agvCommand.ts:191 | POST /ros/publish, robot goal_pose_cancel | Yes, changes navigation execution |
| pickup_object_agv — src/tools/agvCommand.ts:307 | POST /ros/service_call, robot pickup | Yes, manipulator actuation |
| drop_object_agv — src/tools/agvCommand.ts:342 | POST /ros/service_call, robot drop | Yes, manipulator actuation |
| send_command — src/tools/command.ts:8 | POST /commands/send, caller-supplied type/attributes | Yes, arbitrary device command |
| load_mission_to_uav — src/tools/command.ts:31 | GET /missions/plans/:id; POST /commands/send, LoadMission | Indirect execution preparation; target accepts arbitrary deviceId |
| start_mission — src/tools/command.ts:63 | POST /commands/send, CommandMission | Yes, starts a mission for arbitrary deviceId |
| send_task — src/tools/command.ts:99 | POST /missions/sendTask; planner and scheduler dispatch | Yes, potentially; recipients selected later |
| ros_service_call — src/tools/ros.ts:132 | POST /ros/service_call | Yes, arbitrary service can actuate |
| pub_ros_topic — src/tools/ros.ts:164 | POST /ros/publish | Yes, arbitrary publication can command movement |
| agv_go_to_place — src/tools/rmfTasks.ts:135 | RMF POST /tasks/robot_task or /tasks/dispatch_task | Yes, authorized RMF path; must remain enabled |
| agv_transport_cart — src/tools/rmfTasks.ts:161 | Same RMF submission endpoints | Yes, authorized RMF path; must remain enabled |
| agv_cancel_task — src/tools/rmfTasks.ts:231 | RMF POST /tasks/cancel_task | Yes, authorized RMF cancellation; must remain enabled |
| request_mission_plan — src/tools/missions.ts:187 (dynamic registration) | POST /missions/convert/geodetic-to-xyz, POST /chat/subagents | Indirect planning and agent continuation, no direct actuation |
| delegate_mission_plan_generation — src/tools/missions.ts:188 (dynamic registration) | Same registration factory, invocation near :188 | Indirect planning and agent continuation, no direct actuation |
| validate_mission — src/tools/missions.ts:298 | POST /missions/validate; helper at :22-28 converts, persists /missions/plans and injects /chat/subagents/:id/inject | Indirect: saves plan and resumes agent, which may call execution tools |

`registerRosTools` is currently commented out in `src/tools/index.ts:12`; its dormant mutation tools are included as TASK2 requires. Re-enabling them without guards would reintroduce raw bypasses.

## Read-only and other non-actuating tools

| Tool — source registration | Endpoint / behavior | Movement? |
| --- | --- | --- |
| get_agv_fleet — src/tools/agvCommand.ts:48 | GET /devices/with-positions | No |
| get_agv_state — src/tools/agvCommand.ts:211 | GET /ros/subscribe_once (odometry) | No |
| get_agv_action_status — src/tools/agvCommand.ts:158 | GET /ros/action_status_raw | No |
| get_agv_lidar — src/tools/agvCommand.ts:512 | GET /ros/subscribe_once (scan) | No |
| get_free_position_near — src/tools/agvCommand.ts:231 | Device positions and map-grid read helper | No |
| wait_seconds — src/tools/agvCommand.ts:377 | Local timer | No |
| get_available_commands — src/tools/command.ts:84 | GET /commands/send | No |
| get_ros_topics_list — src/tools/ros.ts:11 | GET /ros/topics | No |
| get_ros_message_type — src/tools/ros.ts:33 | GET /ros/topics_type | No |
| get_ros_message_structure — src/tools/ros.ts:58 | GET /ros/message_details | No |
| subscribe_ros_topic_once — src/tools/ros.ts:88 | GET /ros/subscribe_once | No |
| get_ros_services_list — src/tools/ros.ts:110 | GET /ros/services | No |
| get_devices — src/tools/devices.ts:7 | GET /devices | No |
| download_device_camera_image — src/tools/devices.ts:34 | GET /devices/:id/snapshot | No |
| get_fleet_telemetry — src/tools/position.ts:7 | GET /positions | No |
| get_element_groups — src/tools/planning.ts:8 | GET /markers/groups | No |
| get_registered_objects — src/tools/planning.ts:25 | GET /markers/elements | No |
| get_bases_with_assignments — src/tools/planning.ts:53 | GET /markers/bases/assigned | No |
| agv_list_destinations — src/tools/rmfTasks.ts:117 | Local destinations JSON | No |
| agv_list_tasks — src/tools/rmfTasks.ts:247 | RMF GET /tasks | No |
| mark_step_complete — src/tools/missions.ts:65 | Local planning-step acknowledgment | No |
| submit_mission_plan — src/tools/missions.ts:193 | Local plan validation and acknowledgment | No direct actuation |
| show_mission_xyz — src/tools/missions.ts:241 | POST /missions/showXYZ | No, visualization |
| show_mission_to_user — src/tools/missions.ts:263 | GET /missions/plans/show/:id | No, visualization |


## Test-first evidence

Before implementation, test/motionGuard.test.ts observed three failing tests and zero passing: the six direct tools, the device-bound ugv/category checks, and raw ROS mutation rejection. Updated field-by-field v2 expectations also failed against the old implementation (two failures, nine passes in the existing RMF suite). These are observed functional RED results, not missing-module failures.

All requested rules are now covered: exact direct denial with zero HTTP, legacy restoration, device lookup-only rejection, unknown ID and unavailable classification, UAV pass and original body, raw denial/independent enablement, read-only operation, deliberate send_task preservation, RMF isolation, exact v2 payload, missing pickup/dropoff staging. Tests use a compiled config module in an isolated VM to verify exact environment switch values without spawning subprocesses.

During test development, an assumption that every read-only result was JSON was corrected because LIDAR returns text. A subprocess-based config probe encountered sandbox EPERM; the authorized outside-sandbox probe passed, and the final test uses an in-process VM instead. Neither issue remains in the final suite.

## Actual npm test output

Command: npm test
Exit code: 0

```text

> muav_gui_assistant@0.0.1 test
> node --import tsx --test test/*.test.ts

TAP version 13
# Subtest: test/motionGuard.test.ts
ok 1 - test/motionGuard.test.ts
  ---
  duration_ms: 724.912648
  type: 'test'
  ...
# Subtest: test/rmfTasks.test.ts
ok 2 - test/rmfTasks.test.ts
  ---
  duration_ms: 319.902287
  type: 'test'
  ...
1..2
# tests 2
# suites 0
# pass 2
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 730.038579
```

The node test runner summarizes each file as a subtest in this environment. Direct execution exposes the individual counts:

- node --import tsx test/motionGuard.test.ts: 12 tests, 12 passed, 0 failed, exit 0 (repeated by parent after independent verification).
- node --import tsx test/rmfTasks.test.ts: 12 tests, 12 passed, 0 failed, exit 0.

## Actual TypeScript output

Command: npx tsc --noEmit
Exit code: 0
stdout/stderr: empty.

## Compatibility and independent verification

A scratch copy of baseline 2946e8e was compared against the final source with legacy switches enabled. Results, console stdout/stderr, HTTP requests, timeouts and successful behavior were identical for all 24 probed existing command/AGV/ROS tools:

```text
[dotenv@17.2.1] injecting env (0) from .env -- tip: ⚙️  load multiple .env files with { path: ['.env.local', '.env'] }
[dotenv@17.2.1] injecting env (0) from .env -- tip: 📡 version env with Radar: https://dotenvx.com/radar
PASS: 24 existing tools retain baseline MCP output, stdout/stderr, HTTP requests, timeouts and success behavior with legacy switches enabled.
```

An independent read-only verifier reported PASS for each TASK3 Part A rule (1–5) and Part B. In isolated scratch state it observed 12/12 guard tests, 12/12 RMF tests and npx --no-install tsc --noEmit exit 0; 21 malformed/ambiguous identity cases and two classification precedence cases also passed. Its own comparison found unchanged responses/requests across seven baseline command/ROS paths. It did not independently rerun the aggregate npm script; the parent ran that script successfully as recorded above.

git diff --check passed. No required check remains failed, skipped or pending. The gentle-ai executable is unavailable; no native RDD review receipt or approval is claimed. Independent verification is recorded separately above.

## Captured transport v2 JSON example

Captured from the implemented handler with the small fixture and injected mock; no live request.
Endpoint: POST /tasks/robot_task

```json
{
  "type": "robot_task_request",
  "robot": "bcr_bot_1",
  "fleet": "bcr_bot",
  "request": {
    "category": "compose",
    "description": {
      "category": "transport_cart",
      "phases": [
        {
          "activity": {
            "category": "sequence",
            "description": {
              "activities": [
                {
                  "category": "go_to_place",
                  "description": {
                    "waypoint": "recogida_test_staging",
                    "orientation": 1.5707963267948966
                  }
                },
                {
                  "category": "perform_action",
                  "description": {
                    "category": "pick_cart",
                    "description": {
                      "station": "recogida_test"
                    },
                    "unix_millis_action_duration_estimate": 60000,
                    "use_tool_sink": false
                  }
                },
                {
                  "category": "go_to_place",
                  "description": {
                    "waypoint": "entrega_test_staging",
                    "orientation": 3.0543261909900763
                  }
                },
                {
                  "category": "perform_action",
                  "description": {
                    "category": "drop_cart",
                    "description": {
                      "station": "entrega_test"
                    },
                    "unix_millis_action_duration_estimate": 60000,
                    "use_tool_sink": false
                  }
                }
              ]
            }
          }
        }
      ]
    },
    "requester": "llm"
  }
}
```

## Not verified and scope limits

- No live GCS, RMF REST, rosbridge, Nav2, Gazebo or hardware action was invoked or verified.
- No verification of the real destinations file, deployment token, live device classification, or downstream cart_handler/adapter v2 implementation was performed. Contract v2 says adapter/cart-handler support is pending; this is not a consumer implementation blocker.
- send_task residual risk is expressly accepted in TASK3 and remains; downstream rosbridge/profile changes are owned by other agents and were not inspected for runtime enforcement here.
- Read-only/mock tests establish software guard behavior, not that physical motion stopped or that the robot is safe to operate.
- No server, Docker, GCS build, install, contract edit, supervisor anticipation, commit, push or branch change occurred.

Risk: item 2 (motion authorization guards and legacy opt-ins); independently verified offline.
