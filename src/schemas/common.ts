import { z } from 'zod';

// ============================================================================
// Position Schemas
// ============================================================================

export const PositionXYZSchema = z
  .object({
    x: z.number().describe('X coordinate in meters (East)'),
    y: z.number().describe('Y coordinate in meters (North)'),
    z: z.number().describe('Z coordinate in meters (Up)'),
  })
  .describe('Local position coordinates in meters');

export const PositionXYZArraySchema = z
  .array(z.number())
  .length(3)
  .refine(coords => coords[2] >= 0, {
    message: 'Altitude must be non-negative',
  })
  .describe('Position array [x, y, z in meters x+East, y+North, z+Up]');

export const OriginGlobalSchema = z
  .object({
    lat: z
      .number()
      .refine(lat => lat >= -90 && lat <= 90, {
        message: 'Latitude must be between -90 and 90',
      })
      .describe('Origin latitude in decimal degrees'),
    lng: z
      .number()
      .refine(lng => lng >= -180 && lng <= 180, {
        message: 'Longitude must be between -180 and 180',
      })
      .describe('Origin longitude in decimal degrees'),
    alt: z.number().describe('Origin altitude in meters'),
  })
  .describe('Global origin for local XYZ coordinates');

export const PositionGeoArraySchema = z
  .array(z.number())
  .length(3)
  .refine(coords => coords[0] >= -90 && coords[0] <= 90, {
    message: 'Latitude must be between -90 and 90',
  })
  .refine(coords => coords[1] >= -180 && coords[1] <= 180, {
    message: 'Longitude must be between -180 and 180',
  })
  .refine(coords => coords[2] >= 0, {
    message: 'Altitude must be non-negative',
  })
  .describe('Position array [latitude, longitude, altitude in meters from ground]');

export const PositionGeoSchema = z
  .object({
    lat: z.number().describe('Latitude in decimal degrees'),
    lng: z.number().describe('Longitude in decimal degrees'),
    alt: z.number().describe('Altitude in meters, default to 0 if not specified'),
  })
  .describe('Geographic location');


// ============================================================================
// Waypoint Base Schema
// ============================================================================

export const WaypointBaseSchema = {
  yaw: z
    .number()
    .min(-180)
    .max(180)
    .default(0)
    .describe('Yaw angle in degrees -180 to 180, 0 is North, 90 is East, -90 is West (optional)'),
  // speed: z.number().optional().describe('Speed at waypoint in m/s (optional)'),
  // gimbal: z.number().optional().describe('Gimbal pitch angle in degrees (optional)'),
  // action: z
  //   .record(z.any())
  //   .optional()
  //   .default({})
  //   .describe('Optional actions to perform at waypoint (default: empty object)'),
};

// ============================================================================
// Route Attributes Schema
// ============================================================================

export const RouteAttributesSchema = z
  .object({
    // max_vel: z.number().describe('Maximum velocity in m/s'),
    idle_vel: z.number().describe('Cruise speed in m/s'),
    mode_yaw: z
      .number()
      .default(3)
      .describe('Yaw mode (0-3). 0: Auto, 1: lock, 2: RC control, 3: waypoint yaw control heading'),
    // mode_gimbal: z.number().describe('Gimbal mode (0-2)'),
    // mode_trace: z.number().describe('Trace mode (0-2)'),
    // mode_landing: z.number().describe('Landing mode (0-2)'),
  })
  .describe('Flight attributes and modes');

