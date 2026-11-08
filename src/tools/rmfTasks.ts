import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { textResult } from '../utils.js';
import { createRmfHttp, type RmfHttp } from '../utils/rmfApi.js';

const kindSchema = z.enum(['pickup', 'dropoff', 'charger', 'parking']);
const catalogSchema = z.object({
  version: z.literal(1),
  robots: z.array(z.object({ name: z.string(), fleet: z.string() })),
  destinations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: kindSchema,
      cart: z.object({ yaw_deg: z.number().finite(), staging: z.string().optional() }).nullish(),
    })
  ),
});
type Catalog = z.infer<typeof catalogSchema>;
type Destination = Catalog['destinations'][number];

class RmfValidationError extends Error {
  constructor(
    public code: string,
    detail: string
  ) {
    super(detail);
  }
}

export interface RmfToolOptions {
  destinationsFile?: string;
  token?: string;
  http?: RmfHttp;
}

export function registerRmfTaskTools(server: McpServer, options: RmfToolOptions = {}) {
  const token = options.token ?? config.RMF_API_TOKEN;
  const http =
    options.http ??
    createRmfHttp({
      url: config.RMF_API_URL,
      token,
      timeout: config.RMF_REQUEST_TIMEOUT,
    });
  const load = async () =>
    catalogSchema.parse(
      JSON.parse(await readFile(options.destinationsFile ?? config.INDRA_DESTINATIONS_FILE, 'utf8'))
    );
  const robotEntry = (catalog: Catalog, robot?: string) => {
    if (robot === undefined) return undefined;
    const entry = catalog.robots.find(entry => entry.name === robot);
    if (!entry) throw new RmfValidationError('unknown_robot', `Unknown robot: ${robot}`);
    return entry;
  };
  const destinationEntry = (catalog: Catalog, id: string) => {
    const entry = catalog.destinations.find(entry => entry.id === id);
    if (!entry) throw new RmfValidationError('unknown_destination', `Unknown destination: ${id}`);
    return entry;
  };
  const station = (entry: Destination, kind: 'pickup' | 'dropoff') => {
    const prefix = kind === 'pickup' ? 'recogida_' : 'entrega_';
    if (
      entry.kind !== kind ||
      !entry.id.startsWith(prefix) ||
      !entry.cart ||
      !entry.cart.staging
    ) {
      throw new RmfValidationError('not_a_cart_station', `Not a ${kind} cart station: ${entry.id}`);
    }
    return entry;
  };
  const guard =
    (operation: (input: any) => Promise<unknown>, needsToken = true) =>
    async (input: any) => {
      try {
        if (needsToken && !token?.trim()) {
          throw new Error('RMF_API_TOKEN not set');
        }
        return textResult(await operation(input));
      } catch (error: any) {
        if (error instanceof RmfValidationError) {
          return textResult({ ok: false, error: error.code, detail: error.message });
        }
        if (error?.response?.status === 400) {
          const errors = error.response.data?.errors ?? null;
          return textResult({ ok: false, error: 'rmf_rejected', detail: errors, errors });
        }
        // Never serialize HTTP error objects: they may contain the bearer token.
        return textResult({
          ok: false,
          error: 'rmf_unavailable',
          detail:
            error?.message === 'RMF_API_TOKEN not set'
              ? 'RMF_API_TOKEN not set'
              : 'RMF request or destinations catalog unavailable',
        });
      }
    };
  const submit = async (request: Record<string, unknown>, robot?: Catalog['robots'][number]) => {
    const body = robot
      ? { type: 'robot_task_request', robot: robot.name, fleet: robot.fleet, request }
      : { type: 'dispatch_task_request', request: { ...request, fleet_name: 'bcr_bot' } };
    const result = await http({
      method: 'POST',
      path: robot ? '/tasks/robot_task' : '/tasks/dispatch_task',
      body,
    });
    const task_id = result?.state?.booking?.id;
    if (typeof task_id !== 'string' || !task_id) throw new Error('Missing task id');
    return { ok: true, task_id };
  };

  server.registerTool(
    'agv_list_destinations',
    {
      description:
        'List named RMF destinations, optionally filtered by kind. No coordinates are exposed.',
      inputSchema: { kind: kindSchema.optional() },
    },
    guard(async ({ kind }) => {
      const catalog = await load();
      return {
        ok: true,
        destinations: catalog.destinations
          .filter(entry => kind === undefined || entry.kind === kind)
          .map(({ id, name, kind, cart }) => ({ id, name, kind, cart_station: Boolean(cart) })),
      };
    }, false)
  );

  server.registerTool(
    'agv_go_to_place',
    {
      description:
        'Request RMF navigation to a named destination; omit robot to let RMF assign one.',
      inputSchema: { destination: z.string(), robot: z.string().optional() },
    },
    guard(async ({ destination, robot }) => {
      const catalog = await load();
      const selected = robotEntry(catalog, robot);
      destinationEntry(catalog, destination);
      return submit(
        {
          category: 'compose',
          description: {
            category: 'go_to_place',
            phases: [{ activity: { category: 'go_to_place', description: destination } }],
          },
          requester: 'llm',
          unix_millis_request_time: Date.now(),
        },
        selected
      );
    })
  );

  server.registerTool(
    'agv_transport_cart',
    {
      description:
        'Transport a cart from a named pickup to a named dropoff using catalog staging and orientation.',
      inputSchema: { from: z.string(), to: z.string(), robot: z.string().optional() },
    },
    guard(async ({ from, to, robot }) => {
      const catalog = await load();
      const selected = robotEntry(catalog, robot);
      const pickup = destinationEntry(catalog, from);
      const dropoff = destinationEntry(catalog, to);
      station(pickup, 'pickup');
      station(dropoff, 'dropoff');
      return submit(
        {
          category: 'compose',
          description: {
            category: 'transport_cart',
            phases: [
              {
                activity: {
                  category: 'sequence',
                  description: {
                    activities: [
                      {
                        category: 'go_to_place',
                        description: {
                          waypoint: pickup.cart.staging,
                          orientation: (pickup.cart.yaw_deg * Math.PI) / 180,
                        },
                      },
                      {
                        category: 'perform_action',
                        description: {
                          category: 'pick_cart',
                          description: { station: from },
                          unix_millis_action_duration_estimate: 60000,
                          use_tool_sink: false,
                        },
                      },
                      {
                        category: 'go_to_place',
                        description: {
                          waypoint: dropoff.cart.staging,
                          orientation: (dropoff.cart.yaw_deg * Math.PI) / 180,
                        },
                      },
                      {
                        category: 'perform_action',
                        description: {
                          category: 'drop_cart',
                          description: { station: to },
                          unix_millis_action_duration_estimate: 60000,
                          use_tool_sink: false,
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
          requester: 'llm',
        },
        selected
      );
    })
  );

  server.registerTool(
    'agv_cancel_task',
    {
      description: 'Cancel an RMF task by task id, labeled with requester llm.',
      inputSchema: { task_id: z.string() },
    },
    guard(async ({ task_id }) => {
      const result = await http({
        method: 'POST',
        path: '/tasks/cancel_task',
        body: { type: 'cancel_task_request', task_id, labels: ['llm'] },
      });
      return { ok: true, task_id, result };
    })
  );

  server.registerTool(
    'agv_list_tasks',
    {
      description:
        'List RMF tasks; active_only selects queued, standby, underway, delayed and blocked tasks. Paused is derived from unresolved interruptions.',
      inputSchema: { robot: z.string().optional(), active_only: z.boolean().optional() },
    },
    guard(async ({ robot, active_only }) => {
      if (robot !== undefined) robotEntry(await load(), robot);
      const params: Record<string, string | number> = active_only
        ? { status: 'queued,standby,underway,delayed,blocked', limit: 50 }
        : { limit: 20, order_by: '-unix_millis_request_time' };
      if (robot !== undefined) params.assigned_to = robot;
      const states = await http({ method: 'GET', path: '/tasks', params });
      return {
        ok: true,
        tasks: states.map((state: any) => ({
          task_id: state.booking?.id ?? null,
          robot: state.assigned_to?.name ?? null,
          category: state.description?.category ?? state.category ?? null,
          status: state.status ?? null,
          paused:
            state.interruptions == null
              ? null
              : Object.values(state.interruptions).some(
                  (interruption: any) => interruption != null && interruption.resumed == null
                ),
        })),
      };
    })
  );
}
