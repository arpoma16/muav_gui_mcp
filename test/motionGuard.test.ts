import { test } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { config } from '../src/config.js';
import { registerAGVCommandTools } from '../src/tools/agvCommand.js';
import { registerCommandTools } from '../src/tools/command.js';
import { registerRosTools } from '../src/tools/ros.js';

const denied = {
  ok: false,
  error: 'direct_motion_disabled',
  detail: 'use agv_go_to_place / agv_transport_cart / agv_cancel_task',
};
const directInputs: Record<string, any> = {
  move_to_world_pose_agv: { deviceName: 'bcr_bot_1', x: 1, y: 2, yaw: 0, blocking: false },
  move_relative_robot_frame: {
    deviceName: 'bcr_bot_1',
    fwd: 1,
    lat: 0,
    yaw_world: 0,
    blocking: false,
  },
  cancel_agv_action: { deviceName: 'bcr_bot_1' },
  send_stop_agv: { deviceName: 'bcr_bot_1' },
  pickup_object_agv: { deviceName: 'bcr_bot_1' },
  drop_object_agv: { deviceName: 'bcr_bot_1' },
};
const deviceInputs = {
  send_command: { type: 'Move', attributes: { x: 1 } },
  load_mission_to_uav: { missionPlanId: 9 },
  start_mission: {},
};
const rawInputs = {
  pub_ros_topic: { topic: '/cmd_vel', messageType: 'geometry_msgs/msg/Twist', message: {} },
  ros_service_call: { service: '/global_move', serviceType: 'std_srvs/srv/Trigger', request: {} },
};
const devices = [
  { id: 1, name: 'bcr_bot_1', platform: { vehicleType: 'ugv' } },
  { id: 2, name: 'uav_1', category: 'px4', platform: { vehicleType: 'multirotor' } },
  { id: 3, name: 'legacy_agv', category: 'agv', platform: { vehicleType: 'multirotor' } },
  { id: 4, name: 'unknown', platform: null },
];
function setup(t: any, direct = false, raw = false, catalog: any = devices) {
  const current = config as any;
  const previous = { direct: current.MCP_AGV_DIRECT_MOTION, raw: current.MCP_RAW_ROS };
  current.MCP_AGV_DIRECT_MOTION = direct;
  current.MCP_RAW_ROS = raw;
  const adapter = axios.defaults.adapter;
  const calls: any[] = [];
  axios.defaults.adapter = async request => {
    const path = new URL(request.url!, 'http://mock.invalid').pathname.replace(/^\/api/, '');
    const body = typeof request.data === 'string' ? JSON.parse(request.data) : request.data;
    calls.push({ path, method: request.method, body, params: request.params });
    let data: any = { state: 'success' };
    if (path === '/devices') {
      if (catalog instanceof Error) throw catalog;
      data = catalog;
    } else if (path === '/missions/plans/9') data = { missionData: { route: [{ uav: 'uav_1' }] } };
    else if (path === '/devices/with-positions') data = [];
    else if (path === '/ros/subscribe_once')
      data = {
        pose: { pose: { position: { x: 0, y: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } },
        ranges: [1, 2],
        angle_min: 0,
        angle_increment: 0.1,
        range_min: 0.1,
        range_max: 10,
      };
    return { data, status: 200, statusText: 'OK', headers: {}, config: request };
  };
  t.after(() => {
    axios.defaults.adapter = adapter;
    current.MCP_AGV_DIRECT_MOTION = previous.direct;
    current.MCP_RAW_ROS = previous.raw;
  });
  const handlers = new Map<string, any>();
  const server = {
    registerTool(name: string, definition: any, handler: any) {
      handlers.set(name, handler);
    },
  };
  registerAGVCommandTools(server as any);
  registerCommandTools(server as any);
  registerRosTools(server as any);
  const run = async (name: string, input: any = {}) =>
    JSON.parse((await handlers.get(name)(input)).content[0].text);
  return { run, calls, handlers };
}

test('six direct AGV tools reject before any GCS HTTP call', async t => {
  const { run, calls } = setup(t);
  for (const [name, input] of Object.entries(directInputs))
    assert.deepEqual(await run(name, input), denied, name);
  assert.equal(calls.length, 0);
});

test('all device-bound tools reject ugv or agv category before mutation', async t => {
  const { run, calls } = setup(t);
  for (const [name, input] of Object.entries(deviceInputs)) {
    for (const deviceId of [1, 3])
      assert.deepEqual(await run(name, { ...input, deviceId }), denied, name);
  }
  assert.equal(calls.length, 6);
  assert.ok(calls.every(call => call.method === 'get' && call.path === '/devices'));
});

test('raw ROS mutations reject every target before any GCS HTTP call', async t => {
  const { run, calls } = setup(t);
  for (const [name, input] of Object.entries(rawInputs)) {
    const result = await run(name, input);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'raw_ros_disabled');
  }
  assert.equal(calls.length, 0);
});

test('unknown IDs and unavailable classifications fail closed for every device-bound tool', async t => {
  const { run, calls } = setup(t);
  for (const [name, input] of Object.entries(deviceInputs)) {
    for (const deviceId of [999, 4, '2']) {
      const result = await run(name, { ...input, deviceId });
      assert.equal(result.ok, false);
      assert.equal(result.error, 'device_unresolved');
    }
  }
  assert.equal(calls.length, 9);
  assert.ok(calls.every(call => call.method === 'get' && call.path === '/devices'));
});

test('device lookup errors fail closed without command or mission calls', async t => {
  const { run, calls } = setup(t, false, false, new Error('lookup unavailable'));
  for (const [name, input] of Object.entries(deviceInputs)) {
    const result = await run(name, { ...input, deviceId: 2 });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'device_unresolved');
  }
  assert.ok(calls.every(call => call.path === '/devices'));
});

test('known UAV passes every device-bound guard with its original request', async t => {
  const { run, calls } = setup(t);
  for (const [name, input] of Object.entries(deviceInputs)) {
    assert.equal((await run(name, { ...input, deviceId: 2 })).state, 'success');
  }
  assert.deepEqual(
    calls.filter(call => call.method === 'post').map(call => call.body),
    [
      { deviceId: 2, type: 'Move', attributes: { x: 1 } },
      { deviceId: 2, type: 'LoadMission', attributes: [{ uav: 'uav_1' }] },
      { deviceId: 2, type: 'CommandMission' },
    ]
  );
});

test('legacy direct-motion switch restores all six handlers and device-bound behavior', async t => {
  const { run, calls } = setup(t, true);
  for (const [name, input] of Object.entries(directInputs)) {
    assert.equal((await run(name, input)).state, 'success', name);
  }
  for (const [name, input] of Object.entries(deviceInputs))
    await run(name, { ...input, deviceId: 1 });
  assert.equal(calls.filter(call => call.method === 'post').length, 9);
  assert.ok(calls.every(call => call.path !== '/devices'));
  // Direct AGV enablement must not enable the independent raw ROS guard.
  for (const [name, input] of Object.entries(rawInputs))
    assert.equal((await run(name, input)).error, 'raw_ros_disabled');
});

test('raw ROS enablement restores raw calls without enabling direct AGV tools', async t => {
  const { run, calls } = setup(t, false, true);
  for (const [name, input] of Object.entries(rawInputs))
    assert.equal((await run(name, input)).state, 'success');
  assert.deepEqual(
    calls.map(call => [call.method, call.path]),
    [
      ['post', '/ros/publish'],
      ['post', '/ros/service_call'],
    ]
  );
  for (const [name, input] of Object.entries(directInputs))
    assert.deepEqual(await run(name, input), denied);
  assert.equal(calls.length, 2);
});

test('read-only AGV and ROS tools keep working with both switches disabled', async t => {
  const { run, calls, handlers } = setup(t);
  for (const name of [
    'get_agv_fleet',
    'get_agv_state',
    'get_agv_action_status',
    'get_agv_lidar',
    'get_free_position_near',
  ]) {
    const count = calls.length;
    await handlers.get(name)({
      deviceName: 'bcr_bot_1',
      x: 0,
      y: 0,
      radius: 1,
      namespace: 'bcr_bot_1',
      count: 1,
    });
    assert.ok(calls.length > count, name);
  }
  for (const [name, input] of Object.entries({
    get_ros_topics_list: {},
    get_ros_message_type: { topic: '/scan' },
    get_ros_message_structure: { msg_type: 'sensor_msgs/msg/LaserScan' },
    subscribe_ros_topic_once: { topic: '/scan' },
    get_ros_services_list: {},
    get_available_commands: { deviceId: 1 },
  })) {
    const count = calls.length;
    await handlers.get(name)(input);
    assert.ok(calls.length > count, name);
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const count = calls.length;
  const waiting = handlers.get('wait_seconds')({ seconds: 1 });
  t.mock.timers.tick(1000);
  assert.match((await waiting).content[0].text, /Waited 1s/);
  assert.equal(calls.length, count);
});

test('send_task deliberately retains its original unbound request with switches disabled', async t => {
  const { run, calls } = setup(t);
  const input = { mission_id: 7, objetivo: 0, loc: [{ lat: 1, lng: 2, alt: 3 }], meteo: [] };
  assert.equal((await run('send_task', input)).state, 'success');
  assert.deepEqual(
    calls.map(({ path, method, body }) => ({ path, method, body })),
    [{ path: '/missions/sendTask', method: 'post', body: input }]
  );
});

test('only the exact enabled environment value activates either switch', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const ts = await import('typescript');
  const source = await readFile(new URL('../src/config.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  for (const value of [undefined, 'enabled', 'true', 'ENABLED']) {
    const exports: any = {};
    const env = { MCP_AGV_DIRECT_MOTION: value, MCP_RAW_ROS: value };
    runInNewContext(compiled, {
      exports,
      process: { env },
      require: () => ({ config() {} }),
      console,
    });
    assert.equal(exports.config.MCP_AGV_DIRECT_MOTION, value === 'enabled');
    assert.equal(exports.config.MCP_RAW_ROS, value === 'enabled');
  }
});

test('all RMF tools remain independent of both legacy switches', async t => {
  const { registerRmfTaskTools } = await import('../src/tools/rmfTasks.js');
  const { fileURLToPath } = await import('node:url');
  const current = config as any;
  const previous = [current.MCP_AGV_DIRECT_MOTION, current.MCP_RAW_ROS];
  t.after(() => {
    [current.MCP_AGV_DIRECT_MOTION, current.MCP_RAW_ROS] = previous;
  });
  for (const enabled of [false, true]) {
    current.MCP_AGV_DIRECT_MOTION = enabled;
    current.MCP_RAW_ROS = enabled;
    const handlers = new Map<string, any>();
    const calls: any[] = [];
    registerRmfTaskTools(
      {
        registerTool(name: string, definition: any, handler: any) {
          handlers.set(name, handler);
        },
      } as any,
      {
        token: 'fixture-token',
        destinationsFile: fileURLToPath(new URL('./fixtures/destinations.json', import.meta.url)),
        http: async request => {
          calls.push(request);
          return request.method === 'GET' ? [] : { state: { booking: { id: 'rmf-task' } } };
        },
      }
    );
    for (const [name, input] of Object.entries({
      agv_list_destinations: {},
      agv_go_to_place: { destination: 'cargador_test' },
      agv_transport_cart: { from: 'recogida_test', to: 'entrega_test' },
      agv_cancel_task: { task_id: 'rmf-task' },
      agv_list_tasks: {},
    })) {
      const result = JSON.parse((await handlers.get(name)(input)).content[0].text);
      assert.equal(result.ok, true, name);
    }
    assert.equal(calls.length, 4);
  }
});
