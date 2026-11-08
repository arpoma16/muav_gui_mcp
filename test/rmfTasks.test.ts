import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const destinationsFile = fileURLToPath(new URL('./fixtures/destinations.json', import.meta.url));
async function setup(options: Record<string, unknown> = {}) {
  const { registerRmfTaskTools } = await import('../src/tools/rmfTasks.js');
  const tools = new Map<string, any>();
  const calls: any[] = [];
  const server = {
    registerTool(name: string, definition: any, handler: any) {
      tools.set(name, { definition, handler });
    },
  };
  registerRmfTaskTools(server as any, {
    destinationsFile,
    token: 'test-token',
    http: async (request: any) => {
      calls.push(request);
      return { state: { booking: { id: 'task-1' } } };
    },
    ...options,
  });
  const run = async (name: string, input: any = {}) => {
    const result = await tools.get(name).handler(input);
    return JSON.parse(result.content[0].text);
  };
  return { tools, calls, run };
}
const transport = { from: 'recogida_test', to: 'entrega_test', robot: 'bcr_bot_1' };
const expectedRequest = {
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
                description: { waypoint: 'recogida_test_staging', orientation: Math.PI / 2 },
              },
              {
                category: 'perform_action',
                description: {
                  category: 'pick_cart',
                  description: { station: 'recogida_test' },
                  unix_millis_action_duration_estimate: 60000,
                  use_tool_sink: false,
                },
              },
              {
                category: 'go_to_place',
                description: {
                  waypoint: 'entrega_test_staging',
                  orientation: (175 * Math.PI) / 180,
                },
              },
              {
                category: 'perform_action',
                description: {
                  category: 'drop_cart',
                  description: { station: 'entrega_test' },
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
};

test('transport matches the complete contract body field by field', async () => {
  const { run, calls } = await setup();
  assert.deepEqual(await run('agv_transport_cart', transport), { ok: true, task_id: 'task-1' });
  assert.deepEqual(calls[0], {
    method: 'POST',
    path: '/tasks/robot_task',
    body: {
      type: 'robot_task_request',
      robot: 'bcr_bot_1',
      fleet: 'bcr_bot',
      request: expectedRequest,
    },
  });
});

test('invalid destinations, stations and robots never call REST', async () => {
  const { run, calls } = await setup();
  for (const [tool, input, error] of [
    ['agv_go_to_place', { destination: 'missing' }, 'unknown_destination'],
    ['agv_go_to_place', { destination: 'recogida_test_staging' }, 'unknown_destination'],
    ['agv_transport_cart', { ...transport, from: 'missing' }, 'unknown_destination'],
    ['agv_transport_cart', { ...transport, to: 'missing' }, 'unknown_destination'],
    ['agv_transport_cart', { ...transport, from: 'recogida_plain' }, 'not_a_cart_station'],
    ['agv_transport_cart', { ...transport, to: 'entrega_plain' }, 'not_a_cart_station'],
    ['agv_transport_cart', { ...transport, from: 'entrega_test' }, 'not_a_cart_station'],
    ['agv_transport_cart', { ...transport, to: 'recogida_test' }, 'not_a_cart_station'],
    ['agv_transport_cart', { ...transport, robot: 'tinyRobot1' }, 'unknown_robot'],
    ['agv_go_to_place', { destination: 'cargador_test', robot: 'missing' }, 'unknown_robot'],
    ['agv_list_tasks', { robot: 'missing' }, 'unknown_robot'],
  ] as const) {
    const result = await run(tool, input);
    assert.equal(result.ok, false);
    assert.equal(result.error, error);
    assert.equal(typeof result.detail, 'string');
  }
  assert.equal(calls.length, 0);
});

test('both navigation tools choose robot or dispatch endpoint and keep compose envelopes', async () => {
  const { run, calls } = await setup();
  const start = Date.now();
  for (const robot of ['bcr_bot_1', undefined]) {
    await run('agv_go_to_place', { destination: 'cargador_test', ...(robot ? { robot } : {}) });
    const call = calls.at(-1);
    assert.equal(call.path, robot ? '/tasks/robot_task' : '/tasks/dispatch_task');
    const request = {
      category: 'compose',
      description: {
        category: 'go_to_place',
        phases: [{ activity: { category: 'go_to_place', description: 'cargador_test' } }],
      },
      requester: 'llm',
      unix_millis_request_time: call.body.request.unix_millis_request_time,
    };
    assert.ok(
      request.unix_millis_request_time >= start && request.unix_millis_request_time <= Date.now()
    );
    assert.deepEqual(
      call.body,
      robot
        ? { type: 'robot_task_request', robot, fleet: 'bcr_bot', request }
        : { type: 'dispatch_task_request', request: { ...request, fleet_name: 'bcr_bot' } }
    );
  }
  await run('agv_transport_cart', { from: transport.from, to: transport.to });
  assert.deepEqual(calls.at(-1), {
    method: 'POST',
    path: '/tasks/dispatch_task',
    body: {
      type: 'dispatch_task_request',
      request: { ...expectedRequest, fleet_name: 'bcr_bot' },
    },
  });
});

test('HTTP 400 preserves errors; timeout and connection failures are captured', async () => {
  for (const failure of [
    { response: { status: 400, data: { errors: [{ code: 7, detail: 'Rejected' }] } } },
    { code: 'ECONNABORTED', message: 'timeout' },
    { code: 'ECONNREFUSED', message: 'refused' },
  ]) {
    const { run } = await setup({
      http: async () => {
        throw failure;
      },
    });
    for (const [name, input] of [
      ['agv_go_to_place', { destination: 'cargador_test' }],
      ['agv_transport_cart', transport],
      ['agv_cancel_task', { task_id: 'task-1' }],
      ['agv_list_tasks', {}],
    ] as const) {
      const result = await run(name, input);
      assert.equal(result.ok, false);
      assert.equal(result.error, 'response' in failure ? 'rmf_rejected' : 'rmf_unavailable');
      if ('response' in failure) assert.deepEqual(result.errors, failure.response.data.errors);
    }
  }
});

test('missing token blocks every REST tool but not the local catalog', async () => {
  const { run, calls } = await setup({ token: '' });
  for (const [name, input] of [
    ['agv_go_to_place', { destination: 'cargador_test' }],
    ['agv_transport_cart', transport],
    ['agv_cancel_task', { task_id: 'task-1' }],
    ['agv_list_tasks', {}],
  ] as const) {
    assert.deepEqual(await run(name, input), {
      ok: false,
      error: 'rmf_unavailable',
      detail: 'RMF_API_TOKEN not set',
    });
  }
  assert.equal((await run('agv_list_destinations')).ok, true);
  assert.equal(calls.length, 0);
});

test('task list builds the exact v1.2 queries and projects paused without inventing absent fields', async () => {
  const calls: any[] = [];
  const { run } = await setup({
    http: async (request: any) => {
      calls.push(request);
      return [
        {
          booking: { id: 'one' },
          assigned_to: { name: 'bcr_bot_1' },
          description: { category: 'transport_cart' },
          category: 'compose',
          status: 'underway',
          interruptions: [{ id: 'pause' }],
        },
        {
          category: 'go_to_place',
          status: 'completed',
          interruptions: [{ resumed: { unix_millis: 123 } }],
        },
        { interruptions: [] },
        { interruptions: { first: { resumed: {} }, second: {} } },
        {},
      ];
    },
  });
  for (const robot of [undefined, 'bcr_bot_1']) {
    for (const active_only of [true, false, undefined]) {
      const result = await run('agv_list_tasks', { robot, active_only });
      const params = active_only
        ? { status: 'queued,standby,underway,delayed,blocked', limit: 50 }
        : { limit: 20, order_by: '-unix_millis_request_time' };
      assert.deepEqual(calls.at(-1), {
        method: 'GET',
        path: '/tasks',
        params: { ...params, ...(robot ? { assigned_to: robot } : {}) },
      });
      assert.deepEqual(result, {
        ok: true,
        tasks: [
          {
            task_id: 'one',
            robot: 'bcr_bot_1',
            category: 'transport_cart',
            status: 'underway',
            paused: true,
          },
          {
            task_id: null,
            robot: null,
            category: 'go_to_place',
            status: 'completed',
            paused: false,
          },
          { task_id: null, robot: null, category: null, status: null, paused: false },
          { task_id: null, robot: null, category: null, status: null, paused: true },
          { task_id: null, robot: null, category: null, status: null, paused: null },
        ],
      });
    }
  }
});

test('cancel body is exact and catalog filtering exposes only named metadata', async () => {
  const { run, calls } = await setup();
  assert.equal((await run('agv_cancel_task', { task_id: 'task-1' })).ok, true);
  assert.deepEqual(calls[0], {
    method: 'POST',
    path: '/tasks/cancel_task',
    body: {
      type: 'cancel_task_request',
      task_id: 'task-1',
      labels: ['llm'],
    },
  });
  assert.deepEqual(await run('agv_list_destinations', { kind: 'charger' }), {
    ok: true,
    destinations: [
      { id: 'cargador_test', name: 'Test charger', kind: 'charger', cart_station: false },
    ],
  });
  const all = await run('agv_list_destinations');
  assert.equal(all.destinations.length, 5);
  assert.equal(all.destinations[0].cart_station, true);
  assert.equal(calls.length, 1);
});

test('exactly five schemas expose only contracted non-coordinate fields', async () => {
  const { tools } = await setup();
  const expected = {
    agv_list_destinations: ['kind'],
    agv_go_to_place: ['destination', 'robot'],
    agv_transport_cart: ['from', 'to', 'robot'],
    agv_cancel_task: ['task_id'],
    agv_list_tasks: ['robot', 'active_only'],
  };
  assert.deepEqual([...tools.keys()].sort(), Object.keys(expected).sort());
  for (const [name, fields] of Object.entries(expected)) {
    const shape = tools.get(name).definition.inputSchema;
    assert.deepEqual(Object.keys(shape), fields);
    for (const [field, schema] of Object.entries(shape) as [string, z.ZodTypeAny][]) {
      assert.equal(schema.safeParse(42).success, false, `${name}.${field} must not accept numbers`);
    }
  }
});

test('catalog failures and malformed RMF responses return captured errors', async () => {
  const { run, calls } = await setup({ destinationsFile: destinationsFile + '.missing' });
  for (const [name, input] of [
    ['agv_list_destinations', {}],
    ['agv_go_to_place', { destination: 'cargador_test' }],
    ['agv_transport_cart', transport],
    ['agv_list_tasks', { robot: 'bcr_bot_1' }],
  ] as const)
    assert.equal((await run(name, input)).error, 'rmf_unavailable');
  assert.equal(calls.length, 0);
  const malformed = await setup({ http: async () => ({}) });
  assert.equal(
    (await malformed.run('agv_go_to_place', { destination: 'cargador_test' })).ok,
    false
  );
  assert.equal((await malformed.run('agv_list_tasks')).ok, false);
});

test('HTTP adapter sends configured bearer token and timeout; no-token client never invokes axios', async () => {
  const { default: axios } = await import('axios');
  const { createRmfHttp } = await import('../src/utils/rmfApi.js');
  const original = axios.defaults.adapter;
  const requests: any[] = [];
  axios.defaults.adapter = async request => {
    requests.push(request);
    return {
      data: { accepted: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: request,
    };
  };
  try {
    const http = createRmfHttp({
      url: 'http://mock.invalid:8000',
      token: 'fixture-token',
      timeout: 1234,
    });
    assert.deepEqual(await http({ method: 'GET', path: '/tasks', params: { limit: 20 } }), {
      accepted: true,
    });
    assert.equal(requests[0].headers.get('Authorization'), 'Bearer fixture-token');
    assert.equal(requests[0].baseURL, 'http://mock.invalid:8000');
    assert.equal(requests[0].timeout, 1234);
    assert.equal(requests[0].maxRedirects, 0);
    await assert.rejects(
      createRmfHttp({ url: 'http://mock.invalid', token: '', timeout: 100 })({
        method: 'GET',
        path: '/tasks',
      }),
      /RMF_API_TOKEN not set/
    );
    assert.equal(requests.length, 1);
  } finally {
    axios.defaults.adapter = original;
  }
});

test('tools register and execute through the MCP in-memory transport', async () => {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { registerRmfTaskTools } = await import('../src/tools/rmfTasks.js');
  const server = new McpServer({ name: 'rmf-test', version: '1.0.0' });
  registerRmfTaskTools(server, {
    destinationsFile,
    token: 'test',
    http: async () => ({ state: { booking: { id: 'sdk-task' } } }),
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    assert.equal((await client.listTools()).tools.length, 5);
    const result = await client.callTool({ name: 'agv_transport_cart', arguments: transport });
    assert.deepEqual(JSON.parse((result.content as any)[0].text), {
      ok: true,
      task_id: 'sdk-task',
    });
  } finally {
    await client.close();
    await server.close();
  }
});

test('cart station without staging is rejected before REST, including a dropoff in v2', async t => {
  const { mkdtemp, readFile, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'ind-mcp-staging-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const id of ['recogida_test', 'entrega_test']) {
    const catalog = JSON.parse(await readFile(destinationsFile, 'utf8'));
    delete catalog.destinations.find((entry: any) => entry.id === id).cart.staging;
    const file = join(directory, 'destinations.json');
    await writeFile(file, JSON.stringify(catalog));
    const { run, calls } = await setup({ destinationsFile: file });
    const result = await run('agv_transport_cart', transport);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'not_a_cart_station');
    assert.equal(calls.length, 0);
  }
});
