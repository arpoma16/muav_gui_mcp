import { config } from '../config.js';
import { apiGet, textResult } from '../utils.js';

const directMotionDenied = () =>
  textResult({
    ok: false,
    error: 'direct_motion_disabled',
    detail: 'use agv_go_to_place / agv_transport_cart / agv_cancel_task',
  });

export function guardDirectMotion() {
  return config.MCP_AGV_DIRECT_MOTION ? undefined : directMotionDenied();
}

export function guardRawRos() {
  return config.MCP_RAW_ROS
    ? undefined
    : textResult({
        ok: false,
        error: 'raw_ros_disabled',
        detail: 'raw ROS mutations require MCP_RAW_ROS=enabled',
      });
}

// Resolve each invocation from the authoritative device list. Unknown identity or
// classification must never fall through as a UAV. Do not cache this decision.
export async function guardDeviceMotion(deviceId: number) {
  if (config.MCP_AGV_DIRECT_MOTION) return undefined;
  const unresolved = () =>
    textResult({
      ok: false,
      error: 'device_unresolved',
      detail: 'device identity or vehicle classification unavailable',
    });
  try {
    const devices = await apiGet('/devices');
    if (!Array.isArray(devices)) return unresolved();
    const matches = devices.filter(device => device?.id === deviceId);
    if (matches.length !== 1) return unresolved();
    const device = matches[0];
    if (device.platform?.vehicleType === 'ugv' || device.category === 'agv') {
      return directMotionDenied();
    }
    const nonGroundTypes = ['multirotor', 'fixed_wing', 'vtol', 'flapping_wing', 'usv'];
    if (!nonGroundTypes.includes(device.platform?.vehicleType)) return unresolved();
    return undefined;
  } catch {
    return unresolved();
  }
}
