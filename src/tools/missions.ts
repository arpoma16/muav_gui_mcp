import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { apiGet, apiPost, textResult, errorResult } from '../utils.js';
import { z } from 'zod';
import {
  MissionSchemaXYZ,
  filteredMissionSchema,
  markedStepSchema,
  showMissionSchema,
  submitMissionPlanSchema,
  Request_mission_plan_schema,
} from '../schemas/missions.js';
import { ValidateCollisionsInputSchema } from '../schemas/collision.js';
import { encode } from '@toon-format/toon';

async function persistAndNotifyParent(
  chat_id: string,
  mission: any,
  toolName: string,
  status: string,
  description: string,
  extraPayload: Record<string, unknown> = {}
) {
  const missionGeodetic = await apiPost('/missions/convert/xyz-to-geodetic', { version: '3', ...mission });
  const savedMissionPlan = await apiPost('/missions/plans', { missionData: missionGeodetic });
  await apiPost(`/chat/subagents/${chat_id}/inject`, {
    toolName,
    status,
    description,
    payload: { missionPlanId: savedMissionPlan.id, ...extraPayload },
  });
  return savedMissionPlan;
}

export function registerMissionTools(server: McpServer) {
  console.log('[MISSIONS] Registering mission tools...');

  // server.tool('get_missions', 'get list of missions registered in the platform', {}, async () => {
  //   console.log('[GET_MISSIONS] Tool called');
  //   const result = await apiGet('/missions');
  //   return {
  //     content: [
  //       {
  //         type: 'text',
  //         text: JSON.stringify(result, null, 2),
  //       },
  //     ],
  //   };
  // });

  server.registerTool(
    'mark_step_complete',
    {
      description: `Mark a logical mission-planning step as completed when no physical tool call is needed.Advances the MISSION PLANNING STATUS to the next step.`,
      inputSchema: markedStepSchema,
    },
    async args => {
      console.log('[MARK_STEP_COMPLETE] Tool called with args:', args);
      const { stepId, reasoning_summary } = args;
      console.log(
        `[MARK_STEP_COMPLETE] Step ${stepId} marked as complete with summary: ${reasoning_summary}`
      );
      return textResult(`SUCCESS. Step ${stepId} marked as complete. You can now move to the next step.`);
    }
  );

  server.registerTool(
    'request_mission_plan',
    {
      description: `Submit pre-collected and filtered data to the mission planner sub-agent.
    REQUIRES: target elements from get_registered_objects, drone info from get_devices/get_fleet_telemetry, and obstacle data.
    Do NOT call this tool without first gathering all required data through the appropriate tools.
    The mission planner will return a complete mission plan suitable for visualization and loading to the UAV.
    If returning "planning mission start" or similar, the planner accepted the request and is working asynchronously.
    Wait for the next response before calling this tool again.
    `,
      inputSchema: Request_mission_plan_schema,
    },
    async args => {
      console.log('[REQUEST_MISSION_PLAN] Tool called');
      const {
        chat_id,
        user_request,
        mission_strategy,
        mission_strategy_description,
        targets_length,
        targets,
        selected_devices,
      } = args;

      if (targets_length !== targets.length) {
        console.error(
          `[REQUEST_MISSION_PLAN] targets_length mismatch: declared ${targets_length}, received ${targets.length}`
        );
        return errorResult(
          `REJECTED. targets_length (${targets_length}) does not match the number of targets provided (${targets.length}). ` +
            `Re-check the targets you gathered from get_registered_objects and resubmit with a consistent count.`
        );
      }

      const paramsToConvert = { selected_devices, targets };

      try {
        // Step 1: convert geodetic briefing → XYZ
        // this call  function convertMissionBriefingToXYZ in ../multiuav_gcs/server/models/mission/coordinateConverter.js
        const missionDataXYZ = await apiPost('/missions/convert/geodetic-to-xyz', paramsToConvert);

        // Step 2: build the planner prompt and launch subagent
        const userMessage = `Execute the MISSION PLANNING SEQUENCE for solve the user request
      ${user_request}  using a ${mission_strategy} strategy following the description: ${mission_strategy_description}.

## global_origin_coordinates
${JSON.stringify(missionDataXYZ.global_origin)}
## Devices Information
${encode(missionDataXYZ.devices)}
## Elements to Inspect
${encode(missionDataXYZ.targets)}
## obstacles Information
${encode(missionDataXYZ.obstacles)}
## boundaries the devices must work into the mission area
${encode(missionDataXYZ.boundaries)}`;

        const origin = missionDataXYZ.global_origin;
        const contextInstructions = origin
          ? `- global_origin_coordinates: ${JSON.stringify(origin)} (lat, lng in decimal degrees)\n
            - target_ids: ${missionDataXYZ.targets.map((e: any) => e.id).join(', ')}`
          : '';

        const contextParams = {
          globalOrigin: origin,
          targetCount: targets_length,
          targetIds: targets.map((e: any) => e.id),
        };

        const subagentResponse = await apiPost('/chat/subagents', {
          parentChatId: chat_id,
          agentType: 'planner',
          userMessage,
          contextInstructions,
          contextParams,
          parentToolName: 'request_mission_plan',
        });

        return textResult('Planning mission started. No missionPlanId exists yet and none will exist until the [SUBAGENT_RESULT] message arrives. Do not invent one, do not call any tool requiring it, just tell the user the plan is generating and stop.');
      } catch (error: any) {
        const serverMessage = error?.response?.data?.error ?? error?.message ?? 'Unknown error';
        console.error('[REQUEST_MISSION_PLAN] Error:', serverMessage);
        return errorResult(`Error requesting mission plan: ${serverMessage}`);
      }
    }
  );

    server.registerTool(
    'delegate_mission_plan_generation',
    {
      description: `Submit pre-collected and filtered data to the mission planner sub-agent.
    REQUIRES: target elements from get_registered_objects, drone info from get_devices/get_fleet_telemetry, and obstacle data.
    Do NOT call this tool without first gathering all required data through the appropriate tools.
    The mission planner will return a complete mission plan suitable for visualization and loading to the UAV.
    If returning "planning mission start" or similar, the planner accepted the request and is working asynchronously.
    Wait for the next response before calling this tool again.
    `,
      inputSchema: Request_mission_plan_schema,
    },
    async args => {
      console.log('[REQUEST_MISSION_PLAN] Tool called');
      const {
        chat_id,
        user_request,
        mission_strategy,
        mission_strategy_description,
        targets_length,
        targets,
        selected_devices,
      } = args;

      if (targets_length !== targets.length) {
        console.error(
          `[REQUEST_MISSION_PLAN] targets_length mismatch: declared ${targets_length}, received ${targets.length}`
        );
        return errorResult(
          `REJECTED. targets_length (${targets_length}) does not match the number of targets provided (${targets.length}). ` +
            `Re-check the targets you gathered from get_registered_objects and resubmit with a consistent count.`
        );
      }

      const paramsToConvert = { selected_devices, targets };

      try {
        // Step 1: convert geodetic briefing → XYZ
        // this call  function convertMissionBriefingToXYZ in ../multiuav_gcs/server/models/mission/coordinateConverter.js
        const missionDataXYZ = await apiPost('/missions/convert/geodetic-to-xyz', paramsToConvert);

        // Step 2: build the planner prompt and launch subagent
        const userMessage = `Execute the MISSION PLANNING SEQUENCE for solve the user request
      ${user_request}  using a ${mission_strategy} strategy following the description: ${mission_strategy_description}.

## global_origin_coordinates
${JSON.stringify(missionDataXYZ.global_origin)}
## Devices Information
${encode(missionDataXYZ.devices)}
## Elements to Inspect
${encode(missionDataXYZ.targets)}
## obstacles Information
${encode(missionDataXYZ.obstacles)}
## boundaries the devices must work into the mission area
${encode(missionDataXYZ.boundaries)}`;

        const origin = missionDataXYZ.global_origin;
        const contextInstructions = origin
          ? `- global_origin_coordinates: ${JSON.stringify(origin)} (lat, lng in decimal degrees)\n
            - target_ids: ${missionDataXYZ.targets.map((e: any) => e.id).join(', ')}`
          : '';

        const contextParams = {
          globalOrigin: origin,
          targetCount: targets_length,
          targetIds: targets.map((e: any) => e.id),
        };

        const subagentResponse = await apiPost('/chat/subagents', {
          parentChatId: chat_id,
          agentType: 'plannerFast',
          userMessage,
          contextInstructions,
          contextParams,
          parentToolName: 'delegate_mission_plan_generation',
        });

        return textResult('Planning mission started. No missionPlanId exists yet and none will exist until the [SUBAGENT_RESULT] message arrives. Do not invent one, do not call any tool requiring it, just tell the user the plan is generating and stop.');
      } catch (error: any) {
        const serverMessage = error?.response?.data?.error ?? error?.message ?? 'Unknown error';
        console.error('[REQUEST_MISSION_PLAN] Error:', serverMessage);
        return errorResult(`Error requesting mission plan: ${serverMessage}`);
      }
    }
  );

  const MAX_ROUTE_IMBALANCE_RATIO = 2.0;

  server.registerTool(
    'submit_mission_plan',
    {
      description: `Submit the complete multi-UAV inspection mission plan, covering obstacle modeling through route ordering (Steps 1-5).
    Step 6 (collision validation/refinement) is handled separately in a follow-up tool call.
    The plan is validated for coverage (no omitted/fabricated targets), assignment self-consistency, and route balance before being accepted.`,
      inputSchema: submitMissionPlanSchema,
    },
    async args => {
      console.log('[SUBMIT_MISSION_PLAN] Tool called');
      const { expected_target_names, step3_assignment } = args;

      const errors: string[] = [];

      const assignedNames = new Set(step3_assignment.assignments.flatMap(a => a.target_names));
      const expectedNames = new Set(expected_target_names);

      const missing = [...expectedNames].filter(name => !assignedNames.has(name));
      const extra = [...assignedNames].filter(name => !expectedNames.has(name));
      if (missing.length > 0) {
        errors.push(`Omission: targets not assigned: ${missing.join(', ')}`);
      }
      if (extra.length > 0) {
        errors.push(`Fabrication: unknown target names: ${extra.join(', ')}`);
      }

      if (step3_assignment.n_assigned !== assignedNames.size) {
        errors.push('n_assigned field does not match actual assignment count');
      }

      if (step3_assignment.balance_ratio > MAX_ROUTE_IMBALANCE_RATIO) {
        errors.push(
          `Balance ratio ${step3_assignment.balance_ratio} exceeds limit ${MAX_ROUTE_IMBALANCE_RATIO}`
        );
      }

      if (errors.length > 0) {
        console.log('[SUBMIT_MISSION_PLAN] Validation failed:', errors);
        return errorResult(`REJECTED. Fix the following issues and resubmit:\n- ${errors.join('\n- ')}`);
      }

      console.log(`[SUBMIT_MISSION_PLAN] Plan accepted for chat`);
      return textResult(
        'SUCCESS. Mission plan (Steps 1-5) accepted. Proceed to Step 6 (collision validation).'
      );
    }
  );

  server.registerTool(
    'show_mission_xyz',
    {
      description: `Display an XYZ mission plan on the platform map for user review.
    Waypoints must use local XYZ coordinates (meters). All routes belong in a single mission.`,
      inputSchema: {
        missionDataXYZ: MissionSchemaXYZ.describe('Complete Mission data structure'),
      },
    },
    async args => {
      try {
        const { missionDataXYZ } = args;
        const missionWithVersion = { version: '3', ...missionDataXYZ };
        const result = await apiPost('/missions/showXYZ', missionWithVersion);
        return textResult({ result });
      } catch (error: any) {
        console.error('Error:', error);
        return errorResult(`Error creating mission: ${error.message}`);
      }
    }
  );

  server.registerTool(
    'show_mission_to_user',
    {
      description: `Display mission plan. Call after mission creation to visualize the result.`,
      inputSchema: showMissionSchema,
    },
    async args => {
      console.log('\n\n=== CREATE_MISSION HANDLER STARTED ===');
      console.log('Raw args:', args);
      console.log('Args type:', typeof args);
      console.log('Args keys:', Object.keys(args || {}));

      try {
        const { missionPlanid } = args;

        const result = await apiGet(`/missions/plans/show/${missionPlanid}`);

        return textResult({ result, description: 'Mission showed successfully' });
      } catch (error: any) {
        console.error('\n\n!!! ERROR IN CREATE_MISSION !!!');
        console.error('Error:', error);
        console.error('Error message:', error.message);
        console.error('Error stack:', error.stack);
        console.error('=================================\n');

        return errorResult(`Error creating mission: ${error.message}`);
      }
    }
  );


  // ============================================================================
  // Validation Tools (Collision Detection and Resolution)
  // ============================================================================

  server.registerTool(
    'validate_mission',
    {
      description: `Critically validates a multi-route XYZ mission against a 3D obstacle database.
    Use this tool as a mandatory safety check before finalizing any flight plan.
    This is also the FINAL tool call of the mission — if the mission is valid, it is automatically
    persisted and sent to the parent agent. There is no separate "complete mission" step.

    The tool detects:
    1. COLLISIONS with obstacles: Physical intersections with obstacles (includes obstacle name, exact XYZ coordinates, and penetration depth in meters).
    2. Collisions between UAVs.
    3. ROUTE VIOLATIONS: Any route segments that exceed the defined operational boundaries or violate UAV-specific flight constraints.
    4. MISSION INTEGRITY: Ensures all targets are covered, no duplicates exist, and all routes are self-consistent.

    Input: Must contain all mission routes in a single batch.
    Output: A detailed diagnostic report. If 'isError' is true, the mission MUST be rejected or recalculated based on the specific failing segments provided.

    Set is_final_attempt=true only when calling this on the last allowed refinement iteration
    (MAX_VALIDATION_ITERATIONS reached). In that case, even if the mission is still invalid, it is
    persisted as-is and the parent agent is notified of the failure — do not silently give up without
    calling this tool one last time with the flag set, or the parent chat will wait forever.`,
      inputSchema: ValidateCollisionsInputSchema,
    },
    async args => {
      console.log('[VALIDATE_COLLISIONS] Tool called');
      const { chat_id,target_ids, mission, collision_objects, is_final_attempt } = args;

      let result;
      try {
        // this call  function validateCollisions in ../multiuav_gcs/server/controllers/mission.js
        result = await apiPost('/missions/validate', { mission, collision_objects, target_ids });
      } catch (error: any) {
        console.error('[VALIDATE_COLLISIONS] Error validating:', error);
        return errorResult(`Error validating mission collisions: ${error.message}`);
      }
      if (!result.valid && !is_final_attempt) {
        const statusPrefix = '❌ MISSION INVALID See details below:\n';
        return textResult({
          valid: result.valid,
          collisions: result.totalCollisions,
          report: statusPrefix + result.report,
        });
      }

      const status = result.valid ? 'valid' : 'failed';
      const description = result.valid
        ? 'Mission validated successfully'
        : 'Mission planning exhausted its refinement iterations and still has unresolved collisions';

      let savedMissionPlan;
      try {
        savedMissionPlan = await persistAndNotifyParent(chat_id, mission, 'request_mission_plan', status, description, {
          validationReport: result.report,
          totalCollisions: result.totalCollisions,
        });
      } catch (error: any) {
        console.error('[VALIDATE_COLLISIONS] Error persisting/notifying:', error);
        return errorResult(
          `Mission ${result.valid ? 'validated OK' : 'validation failed on the final attempt'} but failed to persist and notify the parent agent: ${error.message}. Call validate_mission again to retry.`
        );
      }

      const statusPrefix = result.valid
        ? `MISSION valid, completed mission generation with planID ${savedMissionPlan.id} and reported to Parent Agent\n`
        : `❌ MISSION INVALID after exhausting refinement iterations. Saved as-is with planID ${savedMissionPlan.id} and reported to Parent Agent.\n`;
      return textResult({
        valid: result.valid,
        collisions: result.totalCollisions,
        report: statusPrefix + result.report,
      });
    }
  );
  

  // server.tool(
  //   'resolve_mission_collisions',
  //   `Validate a mission for collisions and AUTOMATICALLY RESOLVE them with detours.

  //   Use this tool when you have a mission with potential collisions and want the system
  //   to automatically generate safe detours around obstacles.

  //   The resolution process:
  //   1. First validates the mission against obstacles
  //   2. If collisions are found, generates detour waypoints to avoid obstacles
  //   3. Returns the modified mission with safe flight paths

  //   The tool returns:
  //   - modified: boolean indicating if the mission was changed
  //   - detoursApplied: number of detour maneuvers added
  //   - mission: the corrected mission (or original if no collisions)
  //   - report: human-readable summary of changes made
  //   - validation: final validation result after corrections

  //   Obstacle format example:
  //   {
  //     "name": "building_A",
  //     "type": "building",
  //     "position": {"x": 200, "y": 100, "z": 0},
  //     "zones": {
  //       "exclusion_zone": "cylinder: radius=20m, height=50m",
  //       "caution_zone": "cylinder: radius=30m, height=55m",
  //       "safe_zone": "beyond 35m radius"
  //     },
  //     "safe_passages": ["fly over at 60m altitude", "approach from east"],
  //     "aabb": {
  //       "min_point": {"x": 180, "y": 80, "z": 0},
  //       "max_point": {"x": 220, "y": 120, "z": 50}
  //     }
  //   }`,
  //   ResolveCollisionsInputSchema,
  //   async (args) => {
  //     console.log('[RESOLVE_COLLISIONS] Tool called');
  //     try {
  //       const { mission, obstacles } = args;
  //       const result = await apiPost('/missions/resolve', { mission, obstacles });
  //       return {
  //         content: [
  //           {
  //             type: 'text',
  //             text: JSON.stringify(result, null, 2),
  //           },
  //         ],
  //       };
  //     } catch (error: any) {
  //       console.error('[RESOLVE_COLLISIONS] Error:', error);
  //       return {
  //         content: [
  //           {
  //             type: 'text',
  //             text: `Error resolving mission collisions: ${error.message}`,
  //           },
  //         ],
  //         isError: true,
  //       };
  //     }
  //   }
  // );

  console.log('[MISSIONS] Registered collision detection tools');
  console.log('[MISSIONS] All mission tools registered successfully');
}
