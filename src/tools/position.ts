import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiGet, apiPost, textResult } from '../utils.js';

export function registerPositionsTools(server: McpServer) {
  server.registerTool(
    'get_fleet_telemetry',
    {
      description: `Returns the last reported telemetry for UAVs: GPS position (lat, lon, alt), heading, ground speed, battery level, and vehicle state under attributes: armState (ARMED/DISARMED), flightPhase (ON_GROUND/TAKEOFF/IN_AIR/LANDING) and flightMode (how it is being flown, e.g. MANUAL, ASSISTED, MISSION, RTL, OFFBOARD); UNKNOWN means the device does not report it. Values reflect the most recent update received from each device, not a live stream — a device that is offline still returns its last known telemetry, so freshness cannot be assumed. Pass device_ids to filter specific UAVs or omit for the entire fleet. Use to check drone availability before mission planning, verify positions during flight, or review the last known state of a UAV.`,
      inputSchema: {
        device_ids: z
          .array(z.number().describe('Device ID'))
          .optional()
          .describe(
            'Optional list of device IDs to filter by. Do NOT provide this parameter at all (not even an empty array) when the user wants telemetry for the entire fleet — omitting it returns all registered UAVs.'
          ),
      },
    },
    async ({ device_ids }) => {
      const positions = await apiGet('/positions', 
        device_ids && device_ids.length > 0 ? { deviceId: device_ids.join(',') } : {}

      );

      const posArray = Array.isArray(positions) ? positions : Object.values(positions);
      const online = posArray.filter((p: any) => p.attributes?.flightPhase === 'IN_AIR');
      const label = device_ids?.length
        ? `Telemetry for ${posArray.length} requested UAV(s)`
        : `Fleet telemetry: ${posArray.length} UAV(s) total`;
      const summary = JSON.stringify(posArray, null, 2);

      return textResult(`${label}, ${online.length} in air.\n\n${summary}`);
    }
  );
}
