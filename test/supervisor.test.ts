import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const destinationsFile = fileURLToPath(new URL('./fixtures/destinations.json', import.meta.url));

async function setup(options: Record<string, unknown> = {}) {
  const { registerSupervisorTools } = await import('../src/tools/supervisor.js');
  const tools = new Map<string, any>();
  const calls: any[] = [];
  const server = {
    registerTool(name: string, definition: any, handler: any) {
      tools.set(name, { definition, handler });
    },
  };
  registerSupervisorTools(server as any, {
    destinationsFile,
    actorId: 'chat-42',
    commandTimeoutS: 180,
    http: async (request: any) => {
      calls.push(request);
      if (request.method === 'POST' && request.path.endsWith('/take_control')) {
        return { session: 'opaque-session', generation: 7, ttl_s: 120 };
      }
      if (request.method === 'POST' && request.path.endsWith('/commands')) {
        return { command_id: 'command-1' };
      }
      if (request.method === 'GET' && request.path.includes('/commands/')) {
        return { status: 'succeeded' };
      }
      return { control: 'restoring' };
    },
    ...options,
  });
  const run = async (name: string, input: any = {}) => {
    const result = await tools.get(name).handler(input);
    return JSON.parse(result.content[0].text);
  };
  return { tools, calls, run };
}

async function takeControl(run: (name: string, input?: any) => Promise<any>) {
  assert.deepEqual(await run('agv_take_control', { robot: 'bcr_bot_1' }), {
    ok: true,
    robot: 'bcr_bot_1',
    generation: 7,
    ttl_s: 120,
  });
}

test('take control retains the opaque session and commands use it without exposing it', async () => {
  const { calls, run } = await setup();
  await takeControl(run);
  assert.deepEqual(calls[0], {
    method: 'POST',
    path: '/supervisor/robots/bcr_bot_1/take_control',
    body: { actor: { kind: 'llm', id: 'chat-42' }, on_task: null, preempt: false },
  });
  assert.deepEqual(await run('agv_go_to', { robot: 'bcr_bot_1', destination: 'cargador_test' }), {
    ok: true,
    command_id: 'command-1',
    status: 'succeeded',
  });
  assert.deepEqual(calls[1], {
    method: 'POST',
    path: '/supervisor/robots/bcr_bot_1/commands',
    body: {
      session: 'opaque-session',
      kind: 'go_to',
      destination: 'cargador_test',
      if_occupied: 'fail',
    },
  });
  assert.deepEqual(calls[2], {
    method: 'GET',
    path: '/supervisor/robots/bcr_bot_1/commands/command-1',
    params: { wait: 30 },
  });
  assert.equal(JSON.stringify(await run('agv_release_control', { robot: 'bcr_bot_1' })).includes('opaque-session'), false);
});

test('go_to defaults occupied destinations to fail and preserves alternatives', async () => {
  const occupied = await setup({
    http: async (request: any) => {
      occupied.calls.push(request);
      if (request.path.endsWith('/take_control')) {
        return { session: 'opaque-session', generation: 7, ttl_s: 120 };
      }
      throw {
        response: {
          data: {
            error: 'destination_occupied',
            detail: 'cargador_test is occupied',
            by: 'bcr_bot_2',
            alternatives: ['cargador_alt', 'descanso_test'],
          },
        },
      };
    },
  });
  await takeControl(occupied.run);
  assert.deepEqual(await occupied.run('agv_go_to', { robot: 'bcr_bot_1', destination: 'cargador_test' }), {
    ok: false,
    error: 'destination_occupied',
    detail: 'cargador_test is occupied',
    by: 'bcr_bot_2',
    alternatives: ['cargador_alt', 'descanso_test'],
  });
  assert.deepEqual(occupied.calls[1].body, {
    session: 'opaque-session',
    kind: 'go_to',
    destination: 'cargador_test',
    if_occupied: 'fail',
  });
});

test('go_to requests nearest_free and returns the actual destination', async () => {
  const redirected = await setup({
    http: async (request: any) => {
      redirected.calls.push(request);
      if (request.path.endsWith('/take_control')) {
        return { session: 'opaque-session', generation: 7, ttl_s: 120 };
      }
      if (request.method === 'POST') return { command_id: 'go-to-2' };
      return { status: 'succeeded', destination: 'descanso_test', requested: 'cargador_test' };
    },
  });
  await takeControl(redirected.run);
  assert.deepEqual(
    await redirected.run('agv_go_to', {
      robot: 'bcr_bot_1',
      destination: 'cargador_test',
      if_occupied: 'nearest_free',
    }),
    {
      ok: true,
      command_id: 'go-to-2',
      status: 'succeeded',
      destination: 'descanso_test',
      requested: 'cargador_test',
    }
  );
  assert.deepEqual(redirected.calls[1].body, {
    session: 'opaque-session',
    kind: 'go_to',
    destination: 'cargador_test',
    if_occupied: 'nearest_free',
  });
});

test('commands without a local session do not call the supervisor', async () => {
  const { calls, run } = await setup();
  assert.deepEqual(await run('agv_stop', { robot: 'bcr_bot_1' }), {
    ok: false,
    error: 'not_owner',
    detail: 'No active local supervisor session for robot: bcr_bot_1',
  });
  assert.equal(calls.length, 0);
});

test('stop completes synchronously with or without an active command', async () => {
  for (const command_id of [null, 'canceled-command'] as const) {
    const stopped = await setup({
      http: async (request: any) => {
        stopped.calls.push(request);
        if (request.path.endsWith('/take_control')) {
          return { session: 'opaque-session', generation: 7, ttl_s: 120 };
        }
        return { command_id };
      },
    });
    await takeControl(stopped.run);
    assert.deepEqual(await stopped.run('agv_stop', { robot: 'bcr_bot_1' }), {
      ok: true,
      robot: 'bcr_bot_1',
      stopped: command_id,
    });
    assert.equal(stopped.calls.some(call => call.method === 'GET'), false);
  }
});

test('stop clears its local session when supervisor revokes control', async () => {
  const stopped = await setup({
    http: async (request: any) => {
      stopped.calls.push(request);
      if (request.path.endsWith('/take_control')) {
        return { session: 'opaque-session', generation: 7, ttl_s: 120 };
      }
      throw { response: { data: { error: 'control_revoked', detail: 'operator took control' } } };
    },
  });
  await takeControl(stopped.run);
  assert.equal((await stopped.run('agv_stop', { robot: 'bcr_bot_1' })).error, 'control_revoked');
  assert.equal((await stopped.run('agv_stop', { robot: 'bcr_bot_1' })).error, 'not_owner');
  assert.equal(stopped.calls.length, 2);
});

test('control revocation clears the local session', async () => {
  const { calls, run } = await setup({
    http: async (request: any) => {
      calls.push(request);
      if (request.path.endsWith('/take_control')) return { session: 'opaque-session', generation: 7, ttl_s: 120 };
      throw { response: { data: { error: 'control_revoked', detail: 'operator took control', by: 'operator', reason: 'operator' } } };
    },
  });
  await takeControl(run);
  assert.deepEqual(await run('agv_stop', { robot: 'bcr_bot_1' }), {
    ok: false,
    error: 'control_revoked',
    detail: 'operator took control',
    by: 'operator',
    reason: 'operator',
  });
  assert.deepEqual(await run('agv_stop', { robot: 'bcr_bot_1' }), {
    ok: false,
    error: 'not_owner',
    detail: 'No active local supervisor session for robot: bcr_bot_1',
  });
  assert.equal(calls.length, 2);
});

test('move validates bounded relative motions locally', async () => {
  const { calls, run } = await setup();
  await takeControl(run);
  for (const input of [
    { robot: 'bcr_bot_1', motion: 'forward', value: 2.1 },
    { robot: 'bcr_bot_1', motion: 'backward', value: 1.1 },
    { robot: 'bcr_bot_1', motion: 'rotate', value: 180.1 },
    { robot: 'bcr_bot_1', motion: 'forward', value: -1 },
  ]) {
    assert.equal((await run('agv_move', input)).error, 'out_of_bounds');
  }
  assert.equal(calls.length, 1);
});

test('invalid destinations and cart stations do not call the supervisor', async () => {
  const { calls, run } = await setup();
  await takeControl(run);
  for (const [name, input, error] of [
    ['agv_go_to', { robot: 'bcr_bot_1', destination: 'missing' }, 'unknown_destination'],
    ['agv_pick_cart', { robot: 'bcr_bot_1', station: 'recogida_plain' }, 'not_a_cart_station'],
    ['agv_place_cart', { robot: 'bcr_bot_1', station: 'entrega_plain' }, 'not_a_cart_station'],
  ] as const) {
    assert.equal((await run(name, input)).error, error);
  }
  assert.equal(calls.length, 1);
});

test('command polling returns final status, failure and timeout without sending stop', async () => {
  const successful = await setup({
    http: async (request: any) => {
      successful.calls.push(request);
      if (request.path.endsWith('/take_control')) return { session: 'opaque', generation: 7, ttl_s: 120 };
      if (request.method === 'POST') return { command_id: 'poll-1' };
      return successful.calls.filter(call => call.method === 'GET').length === 1
        ? { status: 'running' }
        : { status: 'failed', error: 'command_failed', nav2_code: 9 };
    },
  });
  await takeControl(successful.run);
  assert.deepEqual(await successful.run('agv_drop_cart', { robot: 'bcr_bot_1' }), {
    ok: false,
    error: 'command_failed',
    command_id: 'poll-1',
    status: 'failed',
    nav2_code: 9,
  });
  const timeout = await setup({ commandTimeoutS: 0 });
  await takeControl(timeout.run);
  assert.deepEqual(await timeout.run('agv_drop_cart', { robot: 'bcr_bot_1' }), {
    ok: false,
    error: 'timeout',
    command_id: 'command-1',
  });
  assert.equal(timeout.calls.some(call => call.body?.kind === 'stop'), false);
});

test('unknown supervisor errors pass through and take-control modes differ exactly', async () => {
  const { calls, run } = await setup({
    http: async (request: any) => {
      calls.push(request);
      if (request.path.endsWith('/take_control')) return { session: 'opaque', generation: 7, ttl_s: 120 };
      throw { response: { data: { error: 'destination_occupied', detail: 'occupied', owner: 'other' } } };
    },
  });
  await takeControl(run);
  assert.deepEqual(await run('agv_stop', { robot: 'bcr_bot_1' }), {
    ok: false,
    error: 'destination_occupied',
    detail: 'occupied',
    owner: 'other',
  });
  assert.deepEqual(calls[0].body.on_task, null);
  const interrupted = await setup();
  await takeControl(interrupted.run);
  await interrupted.run('agv_release_control', { robot: 'bcr_bot_1' });
  await interrupted.run('agv_interrupt_task', { robot: 'bcr_bot_1' });
  assert.deepEqual(interrupted.calls.at(-1).body, {
    actor: { kind: 'llm', id: 'chat-42' },
    on_task: 'pause',
    preempt: false,
  });
});
