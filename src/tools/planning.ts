import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiGet, apiPost, textResult } from '../utils.js';

export function registerPlanningTools(server: McpServer) {

  server.registerTool(
    'get_element_groups',
    {
      description: `Returns the lightweight list of registered element groups (id, name, type, description) WITHOUT their items/coordinates. Use this first to see what groups exist and decide which ones are relevant, then call get_registered_objects with those group_ids to fetch only the needed elements — this keeps large deployments from flooding the context with every object at once.`,
      inputSchema: {},
    },
    async () => {
      const data = await apiGet('/markers/groups');

      const groupCount = data.length ?? 0;

      const summary = JSON.stringify(data, null, 2);

      return textResult(`Found ${groupCount} element group(s):\n\n${summary}`);
    }
  );

  server.registerTool(
    'get_registered_objects',
    {
      description: `Returns registered objects/elements in the system with their GPS coordinates (latitude, longitude), type, and additional attributes. Use before creating inspection missions for named elements or when the user asks about available objects. If the deployment has many groups, call get_element_groups first and pass group_ids here to fetch only the relevant ones and avoid overloading the context.`,
      inputSchema: {
        group_ids: z
          .array(z.number())
          .optional()
          .describe(
            'Optional list of group IDs (from get_element_groups) to restrict the returned elements to. Omit to return every registered group. if null or empty, returns all registered objects in the system.'
          ),
      },
    },
    async ({ group_ids }) => {
      const data = await apiGet(
        '/markers/elements',
        group_ids && group_ids.length > 0 ? { groupIds: group_ids.join(',') } : {}
      );

      // Format as a readable summary
      const groupCount = data.length ?? 0;

      const summary = JSON.stringify(data, null, 2);

      return textResult(`Found ${groupCount} element group(s):\n\n${summary}`);
    }
  );

  server.registerTool(
    'get_bases_with_assignments',
    {
      description: `Returns all operation bases with their GPS positions and assigned drones. Each base includes id, coordinates, and assigned device (or null). Use when drone positions are unknown, drones are offline, or you need departure points for mission planning.`,
      inputSchema: {},
    },
    async () => {
      const data = await apiGet('/markers/bases/assigned');

      const basesWithDrones = data.filter((b: { device: unknown }) => b.device !== null);
      const basesWithoutDrones = data.filter((b: { device: unknown }) => b.device === null);

      const summary = JSON.stringify(data, null, 2);

      return textResult(
        `Found ${data.length} base(s): ${basesWithDrones.length} with assigned drones, ${basesWithoutDrones.length} without assignment.\n\n${summary}`
      );
    }
  );

  // server.tool(
  //   "get_object_characteristics",
  //   `Obtiene características detalladas de elementos específicos para planificar inspecciones seguras.

  //   DEVUELVE:
  //   - Dimensiones estructurales (altura hub, longitud palas, diámetro rotor)
  //   - Parámetros de seguridad calculados (altitudes mínimas, distancias)
  //   - Zonas de inspección recomendadas
  //   - Sistema de coordenadas y elevación del terreno`,
  //   {
  //     elementName: z.string().describe("Nombre del elemento (ej: 'Line A', 'Torre B')"),
  //   },
  //   async (args) => {
  //     const element = await apiGet(`/planning/getElementCharacteristics/${args.elementName}`);

  //     if (element.type === 'windTurbine') {
  //       const hubHeight = parseFloat(element.hub_height);
  //       const bladeLength = parseFloat(element.blade_length);

  //       return {
  //         content: [{
  //           type: "text",
  //           text: JSON.stringify({
  //             ...element,
  //             calculated: {
  //               total_height: hubHeight + bladeLength,
  //               safe_altitude: hubHeight + bladeLength + 20,
  //               rotor_diameter: bladeLength * 2,
  //               min_horizontal_distance: bladeLength + 10
  //             }
  //           }, null, 2)
  //         }]
  //       };
  //     }

  //     // For other element types, return raw data
  //     return {
  //       content: [{
  //         type: "text",
  //         text: JSON.stringify(element, null, 2)
  //       }]
  //     };
  //   }
  // );
}
