import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { config } from '../config.js';
import { textResult } from '../utils.js';
import { createSupervisorHttp, type SupervisorHttp } from '../utils/supervisorApi.js';

const catalogSchema = z.object({
  version: z.literal(1),
  destinations: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.enum(['pickup', 'dropoff', 'charger', 'parking']),
      cart: z.object({ yaw_deg: z.number().finite(), staging: z.string().optional() }).nullish(),
    })
  ),
});

type Catalog = z.infer<typeof catalogSchema>;
type SupervisorSession = { session: string; generation: number };

class LocalError extends Error {
  constructor(
    readonly code: string,
    detail: string
  ) {
    super(detail);
  }
}

export interface SupervisorToolOptions {
  destinationsFile?: string;
  actorId?: string;
  commandTimeoutS?: number;
  http?: SupervisorHttp;
  now?: () => number;
}

const CONTROL_LOSS_CODES = new Set(['control_revoked', 'stale_session', 'not_owner']);
const FINAL_COMMAND_STATUSES = new Set(['succeeded', 'failed', 'canceled', 'revoked']);

export function registerSupervisorTools(server: McpServer, options: SupervisorToolOptions = {}) {
  const http = options.http ?? createSupervisorHttp();
  const actorId = options.actorId ?? config.MCP_ACTOR_ID;
  const commandTimeoutS = options.commandTimeoutS ?? config.SUPERVISOR_COMMAND_TIMEOUT_S;
  const now = options.now ?? Date.now;
  const sessions = new Map<string, SupervisorSession>();
  const loadCatalog = async (): Promise<Catalog> =>
    catalogSchema.parse(
      JSON.parse(await readFile(options.destinationsFile ?? config.INDRA_DESTINATIONS_FILE, 'utf8'))
    );
  const localError = (code: string, detail: string) => {
    throw new LocalError(code, detail);
  };
  const destination = async (id: string) => {
    const entry = (await loadCatalog()).destinations.find(item => item.id === id);
    if (!entry) localError('unknown_destination', `Unknown destination: ${id}`);
    return entry;
  };
  const cartStation = async (id: string) => {
    const entry = await destination(id);
    if (!entry.cart) localError('not_a_cart_station', `Not a cart station: ${id}`);
    return entry;
  };
  const sessionFor = (robot: string) => {
    const session = sessions.get(robot);
    if (!session) localError('not_owner', `No active local supervisor session for robot: ${robot}`);
    return session;
  };
  const asResult = (error: unknown, robot?: string) => {
    if (error instanceof LocalError) return { ok: false, error: error.code, detail: error.message };
    const response = (error as any)?.response?.data;
    if (response && typeof response.error === 'string') {
      if (robot && CONTROL_LOSS_CODES.has(response.error)) sessions.delete(robot);
      const { error: code, detail = null, ...extra } = response;
      return { ok: false, error: code, detail, ...extra };
    }
    return {
      ok: false,
      error: 'supervisor_unavailable',
      detail: 'Supervisor request unavailable',
    };
  };
  const guard =
    (handler: (input: any) => Promise<unknown>, robot?: (input: any) => string | undefined) =>
    async (input: any) => {
      try {
        return textResult(await handler(input));
      } catch (error) {
        return textResult(asResult(error, robot?.(input)));
      }
    };
  const takeControl = async (robot: string, onTask: 'pause' | null) => {
    const result = await http({
      method: 'POST',
      path: `/supervisor/robots/${encodeURIComponent(robot)}/take_control`,
      body: { actor: { kind: 'llm', id: actorId }, on_task: onTask, preempt: false },
    });
    if (typeof result?.session !== 'string' || !Number.isInteger(result?.generation)) {
      throw new Error('Supervisor returned an invalid control session');
    }
    sessions.set(robot, { session: result.session, generation: result.generation });
    return { ok: true, robot, generation: result.generation, ttl_s: result.ttl_s };
  };
  const waitForCommand = async (robot: string, commandId: string) => {
    const deadline = now() + Math.max(0, commandTimeoutS) * 1000;
    while (now() < deadline) {
      const result = await http({
        method: 'GET',
        path: `/supervisor/robots/${encodeURIComponent(robot)}/commands/${encodeURIComponent(commandId)}`,
        params: { wait: 30 },
      });
      if (!FINAL_COMMAND_STATUSES.has(result?.status)) continue;
      if (result.status === 'succeeded') {
        const { status, ...extra } = result;
        return { ok: true, command_id: commandId, status, ...extra };
      }
      if (result.status === 'revoked') sessions.delete(robot);
      const {
        error = result.status === 'revoked' ? 'control_revoked' : 'command_failed',
        status,
        ...extra
      } = result;
      return { ok: false, error, command_id: commandId, status, ...extra };
    }
    return { ok: false, error: 'timeout', command_id: commandId };
  };
  const command = async (robot: string, payload: Record<string, unknown>) => {
    const activeSession = sessionFor(robot);
    const accepted = await http({
      method: 'POST',
      path: `/supervisor/robots/${encodeURIComponent(robot)}/commands`,
      body: { session: activeSession.session, ...payload },
    });
    if (typeof accepted?.command_id !== 'string' || !accepted.command_id) {
      throw new Error('Supervisor returned an invalid command id');
    }
    return waitForCommand(robot, accepted.command_id);
  };

  server.registerTool(
    'agv_supervisor_state',
    {
      description:
        'Read supervisor state for all robots or one named robot. This tool does not take control.',
      inputSchema: { robot: z.string().optional() },
    },
    guard(async ({ robot }) =>
      http({
        method: 'GET',
        path: robot ? `/supervisor/robots/${encodeURIComponent(robot)}` : '/supervisor/robots',
      })
    )
  );
  server.registerTool(
    'agv_take_control',
    {
      description:
        'Request control before any direct robot command. A robot with an RMF task returns robot_busy. Control TTL is 120 seconds and an operator may revoke it; release control when finished.',
      inputSchema: { robot: z.string() },
    },
    guard(
      ({ robot }) => takeControl(robot, null),
      input => input.robot
    )
  );
  server.registerTool(
    'agv_interrupt_task',
    {
      description:
        "REQUIRES GCS TOOL_APPROVAL_REQUIRED: pause the robot's RMF task and request control. Use only after explicit human approval; the operator may still revoke control.",
      inputSchema: { robot: z.string() },
    },
    guard(
      ({ robot }) => takeControl(robot, 'pause'),
      input => input.robot
    )
  );
  server.registerTool(
    'agv_release_control',
    {
      description:
        'Release this MCP control session and let the supervisor restore normal robot operation.',
      inputSchema: { robot: z.string() },
    },
    guard(
      async ({ robot }) => {
        const activeSession = sessionFor(robot);
        const result = await http({
          method: 'POST',
          path: `/supervisor/robots/${encodeURIComponent(robot)}/release_control`,
          body: { session: activeSession.session },
        });
        sessions.delete(robot);
        return { ok: true, robot, control: result?.control ?? null };
      },
      input => input.robot
    )
  );
  server.registerTool(
    'agv_go_to',
    {
      description:
        'Move an owned robot only to a named catalog destination. If it is occupied, choose a returned alternative or retry with if_occupied="nearest_free" to use the closest free named destination. Request control first and release it when finished.',
      inputSchema: {
        robot: z.string(),
        destination: z.string(),
        if_occupied: z.enum(['fail', 'nearest_free']).optional().default('fail'),
      },
    },
    guard(
      async ({ robot, destination: destinationId, if_occupied = 'fail' }) => {
        await destination(destinationId);
        return command(robot, { kind: 'go_to', destination: destinationId, if_occupied });
      },
      input => input.robot
    )
  );
  server.registerTool(
    'agv_move',
    {
      description:
        'Run a bounded relative move on an owned robot: forward up to 2 m, backward up to 1 m, or rotate up to 180 degrees. Request control first.',
      inputSchema: {
        robot: z.string(),
        motion: z.enum(['forward', 'backward', 'rotate']),
        value: z.number().finite(),
      },
    },
    guard(
      async ({ robot, motion, value }) => {
        const limits = { forward: 2, backward: 1, rotate: 180 } as const;
        if (value < 0 || value > limits[motion]) {
          localError(
            'out_of_bounds',
            `Value for ${motion} must be between 0 and ${limits[motion]}`
          );
        }
        return command(robot, { kind: 'move', motion, value });
      },
      input => input.robot
    )
  );
  for (const [name, kind, description] of [
    [
      'agv_pick_cart',
      'pick_cart',
      'Pick up a cart at a named catalog cart station. Request control first.',
    ],
    [
      'agv_place_cart',
      'place_cart',
      'Place a cart at a named catalog cart station. Request control first.',
    ],
  ] as const) {
    server.registerTool(
      name,
      { description, inputSchema: { robot: z.string(), station: z.string() } },
      guard(
        async ({ robot, station }) => {
          await cartStation(station);
          return command(robot, { kind, station });
        },
        input => input.robot
      )
    );
  }
  server.registerTool(
    'agv_drop_cart',
    {
      description: "Drop the cart at the owned robot's current position. Request control first.",
      inputSchema: { robot: z.string() },
    },
    guard(
      ({ robot }) => command(robot, { kind: 'drop_cart' }),
      input => input.robot
    )
  );
  server.registerTool(
    'agv_stop',
    {
      description:
        'Stop the active command on an owned robot and return immediately. Request control first.',
      inputSchema: { robot: z.string() },
    },
    guard(
      async ({ robot }) => {
        const activeSession = sessionFor(robot);
        const result = await http({
          method: 'POST',
          path: `/supervisor/robots/${encodeURIComponent(robot)}/commands`,
          body: { session: activeSession.session, kind: 'stop' },
        });
        if (result?.command_id !== null && typeof result?.command_id !== 'string') {
          throw new Error('Supervisor returned an invalid stop command id');
        }
        return { ok: true, robot, stopped: result.command_id };
      },
      input => input.robot
    )
  );
}
