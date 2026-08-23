import { z } from 'zod';
import {
  PositionXYZSchema,
  PositionXYZArraySchema,
  WaypointBaseSchema,
  RouteAttributesSchema,
  OriginGlobalSchema,
} from './common.js';
import { ObstacleModelEntrySchema } from './missions.js';
// ============================================================================
// Waypoint Schemas (for collision validation)
// ============================================================================


//  id: z.string().describe(`Unique identifier for the waypoint describe in next format "route_id:type:relevant_info_for_type:"
//    type=inspection "route_id:inspection:target_id:waypoint_index:rotation:altitude"
//    example: "route_1:inspection:turbine_A1:01:90deg:level_midel"
//     type=transit  "route_id:transit:from:to:number" example: "route_1:transit:turbine_A1:turbine_A2:01"`),
const WaypointTypeSchema = z.preprocess(
  val => (typeof val === 'string' ? val.trim().toLowerCase().replace(/[^a-z]/g, '') : val),
  z.enum(['inspection', 'transit', 'takeoff', 'landing'])
).describe('Type of waypoint');

const WaypointXYZSchema = z.object({
  type: WaypointTypeSchema,
  target_name: z
    .string()
    .optional()
    .describe('Target name to waypoint inspect (required for inspection waypoints)'),
  notes: z
    .string()
    .optional()
    .describe('memotenical notes for this waypoint'),
  pos: PositionXYZArraySchema,//or PositionXYZSchema
  ...WaypointBaseSchema,
});

// ============================================================================
// Route Schemas (for collision validation)
// ============================================================================

const CollisionRouteSchema = z.object({
  name: z.string().describe('Route name identifier'),
  description: z.string().optional().describe('Route description example: "inspection of Windturbine A1, A2, A3 starting from the base station  of UAV 1 , visiting  four by each turbine at  hum height of 20 meters"'),
  uav: z.string().describe('Device name'),
  attributes: RouteAttributesSchema,
  wp: z.array(WaypointXYZSchema).describe('Array of waypoints'),
});

// ============================================================================
// Mission Schema (for collision validation)
// ============================================================================

const CollisionMissionSchema = z
  .object({
    description: z.string().optional().describe('Mission description'),
    global_origin: OriginGlobalSchema,
    route: z.array(CollisionRouteSchema).describe('Array of routes to validate'),
  })
  .describe('Mission data structure for collision validation');

// ============================================================================
// Validation Input Schemas
// ============================================================================

export const ValidateCollisionsInputSchema = {
  chat_id: z.string().describe('The current chat identifier'),
  target_ids: z.array(z.string()).describe('Target identifiers to validate the mission against'),
  mission: CollisionMissionSchema.describe('Mission data with routes and waypoints to validate'),
  collision_objects: z
    .array(ObstacleModelEntrySchema)
    .describe(
      'All physical objects in the scene that require collision checking. ' +
        'MUST include: (1) obstacles to avoid (buildings, trees, etc.), AND (2) inspection targets (turbines, panels, etc.) '
    ),
  is_final_attempt: z
    .boolean()
    .optional()
    .describe(
      'Set to true only on the last allowed refinement iteration (MAX_VALIDATION_ITERATIONS reached). ' +
        'When true and the mission is still invalid, the mission is persisted as-is and the parent agent ' +
        'is notified of the failure with the saved plan ID and the full validation report, instead of ' +
        'leaving the parent chat waiting indefinitely.'
    ),
};

export const ResolveCollisionsInputSchema = {
  mission: CollisionMissionSchema.describe(
    'Mission data with routes and waypoints to validate and resolve'
  ),
  collision_objects: z.array(ObstacleModelEntrySchema).describe('Array of obstacles to check for collisions'),
};

// ============================================================================
// Output Types (for documentation)
// ============================================================================

/**
 * Collision result structure returned by validation
 */
export interface CollisionResult {
  hasCollision: boolean;
  obstacleName: string;
  obstacleType: string;
  zoneType: 'exclusion' | 'caution';
  segmentIndex: number;
  collisionPoint: { x: number; y: number; z: number };
  penetrationDepth: number;
}

/**
 * Route validation result
 */
export interface RouteValidationResult {
  routeId: number;
  routeName: string;
  uav: string;
  valid: boolean;
  collisions: CollisionResult[];
  warnings: CollisionResult[];
  summary: {
    totalWaypoints: number;
    totalSegments: number;
    collisionCount: number;
    warningCount: number;
  };
}

/**
 * Mission validation result
 */
export interface MissionValidationResult {
  valid: boolean;
  totalCollisions: number;
  totalWarnings: number;
  routes: RouteValidationResult[];
  report: string;
}

/**
 * Collision resolution result
 */
export interface CollisionResolutionResult {
  modified: boolean;
  message?: string;
  detoursApplied?: number;
  mission: object;
  report?: string;
  validation: MissionValidationResult;
}

