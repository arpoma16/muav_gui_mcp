import { guardDeviceMotion } from '../utils/motionGuard.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiGet, apiPost, textResult, errorResult } from '../utils.js';

export function registerCommandTools(server: McpServer) {
  server.registerTool(
    'send_command',
    {
      description: 'Send a command to a  registered device/robot',
      inputSchema: {
        deviceId: z.number().describe('Device ID to send command to'),
        type: z.string().describe('Type of command to send'),
        attributes: z.any().describe('Attributes for the command'),
      },
    },
    async ({ deviceId, type, attributes }) => {
      const denied = await guardDeviceMotion(deviceId);
      if (denied) return denied;
      const result = await apiPost('/commands/send', {
        deviceId,
        type,
        attributes,
      });
      return textResult(result);
    }
  );

  // Tool: Load Mission
  server.registerTool(
    'load_mission_to_uav',
    {
      description: 'Load a saved mission plan to UAV devices by its plan ID',
      inputSchema: {
        deviceId: z.number().describe('Device ID to load mission'),
        missionPlanId: z.number().describe('Mission plan ID to load'),
      },
    },
    async ({ deviceId, missionPlanId }) => {
      const denied = await guardDeviceMotion(deviceId);
      if (denied) return denied;
      console.log('Loading mission plan:', missionPlanId, 'for device:', deviceId);

      const plan = await apiGet(`/missions/plans/${missionPlanId}`);
      if (!plan || !plan.missionData) {
        return errorResult(`Mission plan id ${missionPlanId}  , please check the plan ID and try again.`);
      }

      const routes = plan.missionData.route ?? plan.missionData;
      console.log('Loaded routes:', routes);

      const result = await apiPost('/commands/send', {
        deviceId,
        type: 'LoadMission',
        attributes: routes,
      });
      return textResult(result);
    }
  );

  //Tool: Start Mission
  server.registerTool(
    'start_mission',
    {
      description: 'send command start mission to UAV devices',
      inputSchema: {
        deviceId: z.number().describe('Device ID to start mission'),
      },
    },
    async ({ deviceId }) => {
      const denied = await guardDeviceMotion(deviceId);
      if (denied) return denied;
      const result = await apiPost('/commands/send', {
        deviceId: deviceId,
        type: 'CommandMission',
      });

      return textResult(result);
    }
  );

  // Tool: Get Available Commands
  server.registerTool(
    'get_available_commands',
    {
      description: 'Get the list of available commands for UAV devices',
      inputSchema: {
        deviceId: z.number().describe('Device ID to get commands for'),
      },
    },
    async () => {
      const commands = await apiGet('/commands/send');
      return textResult(commands);
    }
  );

  // Tool: Send Task to GCS
  server.registerTool(
    'send_task',
    {
      description: 'Send a high level task to GCS for UAV inspection',
      inputSchema: {
        mission_id: z.number().describe('Mission ID'),
        objetivo: z.number().describe('Objective: 0=Location, 1=Bird inspection, 2=Lidar survey'),
        loc: z
          .array(
            z.object({
              lat: z.number().describe('Latitude'),
              lng: z.number().describe('Longitude'),
              alt: z.number().describe('Altitude'),
            })
          )
          .describe('Location data with geo points'),
        meteo: z
          .array(
            z.object({
              temperature: z.number().describe('Temperature in Celsius'),
              humidity: z.number().describe('Humidity percentage'),
              windSpeed: z.number().describe('Wind speed in m/s'),
              windDirection: z.number().describe('Wind direction in degrees'),
            })
          )
          .describe('Meteorological data'),
      },
    },
    async ({ mission_id, objetivo, loc, meteo }) => {
      const result = await apiPost('/missions/sendTask', {
        mission_id,
        objetivo,
        loc,
        meteo,
      });
      return textResult(result);
    }
  );
}
