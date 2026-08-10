import { z } from 'zod';
import {
  PositionXYZSchema,
  WaypointBaseSchema,
  RouteAttributesSchema,
  ObstacleSchema,
  OriginGlobalSchema,
} from './common.js';

// ============================================================================
// Position schemas (mission-specific)
// ============================================================================

const PositionGlobalSchema = z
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

const GeoLocationSchema = z
  .object({
    lat: z.number().describe('Latitude in decimal degrees'),
    lng: z.number().describe('Longitude in decimal degrees'),
    alt: z.number().describe('Altitude in meters, default to 0 if not specified'),
  })
  .describe('Geographic location');

const PositionLocalSchema = z
  .array(z.number())
  .length(3)
  .refine(coords => coords[2] >= 0, {
    message: 'Altitude must be non-negative',
  })
  .describe('Position array [x, y, z in meters x+East, y+North, z+Up]');

// ============================================================================
// Waypoint schemas
// ============================================================================

const WaypointSchema = z.object({
  pos: PositionGlobalSchema,
  ...WaypointBaseSchema,
});

const WaypointSchemaXYZ = z.object({
  type: z.enum(['inspection', 'transit', 'takeoff', 'landing']).describe('Type of waypoint'),
  notes: z.string().optional().describe('Additional notes or instructions for this waypoint'),
  pos: PositionLocalSchema,
  ...WaypointBaseSchema,
});

const DetailedWaypointSchemaXYZ = z
  .object({
    type: z.enum(['inspection', 'transit', 'takeoff', 'landing']).describe('Type of waypoint'),
    target_id: z
      .string()
      .optional()
      .describe(
        'Identifier of the target element associated with this waypoint (required for inspection waypoints)'
      ),
    notes: z.string().optional().describe('Additional notes or instructions for this waypoint'),
    pos: PositionXYZSchema,
    ...WaypointBaseSchema,
  })
  .superRefine((data, ctx) => {
    if (data.type === 'inspection' && !data.target_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'target_id is required for inspection waypoints',
        path: ['target_id'],
      });
    }
  });

// ============================================================================
// Route schemas
// ============================================================================

const RouteBaseSchema = {
  name: z.string().describe('Route name (short description)'),
  uav: z.string().describe('UAV identifier (e.g., px4_3)'),
  id: z.number().describe('Route ID (starting from 0)'),
  attributes: RouteAttributesSchema,
  uav_type: z.string().describe('UAV type (e.g., px4_ros2, px4_sitl)'),
};

const RouteSchema = z.object({
  ...RouteBaseSchema,
  wp: z.array(WaypointSchema).describe('Array of waypoints defining the route'),
});

const RouteSchemaXYZ = z.object({
  ...RouteBaseSchema,
  wp: z.array(WaypointSchemaXYZ).describe('Array of waypoints defining the route'),
});
const DetailedRouteSchemaXYZ = z.object({
  ...RouteBaseSchema,
  wp: z
    .array(DetailedWaypointSchemaXYZ.describe('Detailed waypoint with local position and actions'))
    .describe('Array of waypoints defining the route'),
});

// ============================================================================
// Mission schemas
// ============================================================================

const MissionBaseSchema = {
  name: z.string().describe('Mission name (short description of the mission)'),
  description: z.string().optional().describe('Mission description'),
};

const MissionSchema = z.object({
  ...MissionBaseSchema,
  route: z.array(RouteSchema).describe('Array of routes'),
});

const showMissionSchema = {
  missionPlanid: z.number().describe('Identifier of the mission plan to show'),
};
const MissionSchemaXYZ = z.object({
  ...MissionBaseSchema,
  global_origin: OriginGlobalSchema,
  route: z.array(RouteSchemaXYZ).describe('Array of routes'),
});

// ============================================================================
// Filtered mission schema components
// ============================================================================

const TargetElementSchema = z.object({
  name: z.string().describe('Name of the element to inspect'),
  type: z
    .string()
    .describe('Type of the element to inspect (e.g., wind turbine, solar panel, etc.)'),
  group_name: z.string().describe('Group or category the element belongs to'),
  position: GeoLocationSchema.describe('Position of the element'),
  attributes: z
    .record(z.string(), z.union([z.string(), z.number()]))
    .optional()
    .describe(
      'Physical/geometric attributes of the element (dimensions, orientation, operational state, etc.), copied verbatim from the source data returned by get_registered_objects — do not summarize, reformat, or infer values.'
    ),
  metadata: z.string().optional().describe('Information about the elements to inspect'),
});

const GroupInformationSchema = z.object({
  elements_name: z.string().describe('Name or names of the elements to consider for the mission'),
  group_name: z.string().describe('Group or category the elements belong to'),
  shared_characteristics: z
    .string()
    .describe(
      'Complete description of physical and geometric characteristics shared by all elements in this group. Include dimensions, orientation, operational state, etc.'
    ),
});

const DroneInformationSchema = z.object({
  name: z.string().describe('Device identifier (e.g., px4_3)'),
  type: z.string().describe('Device category (e.g., px4_ros2, px4_sitl)'),
  location: GeoLocationSchema.describe('Location of the device'),
  capabilities: z
    .object({ batteryLevel: z.number().optional().describe('Battery level of the drone (0-100)') })
    .optional()
    .describe('Additional drone capabilities or specifications'),
});

const MissionRequirementsSchema = z
  .object({
    mission_type: z
      .string()
      .describe(
        'Name of the type of mission ,e.g., simple inspection, circular  inspection, detailed inspection, etc..'
      ),
    mission_strategy: z.string().describe(
      `The COMPLETE inspection strategy for the selected inspection type.
Include ALL of the Strategy  and examples if provided
DO NOT summarize. Copy the FULL strategy text.`
    ),
  })
  .describe('Specific information about the mission requirements and objectives');

const UserContextSchema = z
  .object({
    user_request: z.string().describe('The intent of the user request that led to this mission'),
    additional_info: z
      .string()
      .describe(
        'Additional context about UAVs, mission, or inspection targets not captured elsewhere. ' +
          'Examples: specific flight constraints, weather conditions, time restrictions, ' +
          'particular inspection requirements, or relevant element characteristics.'
      ),
  })
  .describe('Contextual information about the user making the request');

const dimensionSchema = z
  .object({
    height: z.number().describe('Total height of the obstacle'),
    radius: z.number().optional().describe('Radius or half-width for cylindrical approximation'),
    width: z.number().optional().describe('Width (if rectangular)'),
    length: z.number().optional().describe('Length (if rectangular)'),
  })
  .describe('Physical dimensions of the object');

const obstacle_elements = z
  .object({
    id: z.string().describe('Identifier of the obstacle element'),
    type: z.string().describe('Type of the element (e.g., building, tree, power line, etc.)'),
    position: GeoLocationSchema.describe('Position of the element'),
    dimensions: dimensionSchema,
    metadata: z
      .string()
      .optional()
      .describe('Additional contextual information about the obstacle'),
  })
  .describe(
    'ALL other elements in the area that are NOT inspection targets. These are obstacles that must be avoided during flight. CRITICAL for collision avoidance and safe path planning.'
  );

const filteredMissionSchema = {
  chat_id: z.string().describe('chat identifier'),
  user_context: UserContextSchema,
  mission_requirements: MissionRequirementsSchema,
  target_context: z.string().describe('Contextual information about the inspection targets examples: number of targets, types of targets, distribution of targets, etc.'),
  target_elements: z
    .array(TargetElementSchema)
    .describe('List of elements to inspect with all available information'),
  //group_information: z.array(GroupInformationSchema).describe('List of element types to consider for the mission'), Ehlo separada la información puede causar que haya más alucinaciones. 
  obstacle_elements: z
    .array(obstacle_elements)
    .describe(
      'ALL elements in the area that are NOT inspection targets. These are obstacles that must be avoided during flight. CRITICAL for collision avoidance and safe path planning.'
    ),
  //points_of_interest: z
  //  .array(z.object({}))
  //  .describe('List of POI IDs to inspect given by the user'),
  drone_information: z
    .array(DroneInformationSchema)
    .describe('Complete information about the drone that will execute the mission'),
};

const completeMissionSchema = {
  chat_id: z.string().describe('The main chat identifier'),
  status: z.string().describe('valid, error, incomplete, etc.'),
  description: z
    .string()
    .describe(
      'Summary the reason for the current status. If error, describe the error. If incomplete, describe what is missing. If valid, describe the main features of the mission.'
    ),
  missionDataXYZ: MissionSchemaXYZ.describe('Complete Mission data structure'),
};

const validateMissionSchema = {
  global_origin: OriginGlobalSchema,
  chat_id: z.string().describe('The chat identifier'),
  objectives: z.string().describe('Clear and concise list of mission objectives and goals'),
  route: z.array(DetailedRouteSchemaXYZ).describe('Array of routes'),
  collision_objects: z
    .array(ObstacleSchema)
    .describe(
      'All physical objects in the scene that require collision checking. ' +
        'MUST include: (1) obstacles to avoid (buildings, trees, etc.), AND (2) inspection targets (turbines, panels, etc.) '
    ),
};

const markedStepSchema = {
  stepId: z
    .string()
    .describe('Identifier of the mission step being marked as complete (e.g., "STEP 3")'),
  reasoning_summary: z.string().describe('Brief summary of the conclusion or outcome for this  step'),
  output: z.object({}).describe('Detailed output or results from this step, including any relevant data or observations'),
};

// ============================================================================
// Mission plan submission schema (Steps 1-5)
// ============================================================================

const XYSchema = z.object({ x: z.number(), y: z.number() });

const ObstacleModelEntrySchema = z
  .object({
    obstacle_id: z.string().describe('Identifier of the obstacle'),
    geometry_type: z.enum(['circle', 'aabb']).describe('Geometry type used to model the obstacle'),
    center: PositionXYZSchema.partial()
      .optional()
      .describe('Center position of the obstacle (used when geometry_type is "circle")'),
    bounds: z
      .object({
        min: XYSchema.partial().optional(),
        max: XYSchema.partial().optional(),
      })
      .optional()
      .describe('Axis-aligned bounding box (used when geometry_type is "aabb")'),
    r_safe: z.number().describe('Computed per Section 1 constants + clearance margin'),
    height: z.number().optional().describe('Height of the obstacle (if applicable)'),
    yaw: z.number().optional().describe('Yaw orientation of the obstacle (if applicable)'),
  })
  .describe('Single obstacle geometric model with its safety radius');

const Step1ObstacleModelSchema = z
  .object({
    obstacles: z.array(ObstacleModelEntrySchema).describe('List of modeled obstacles'),
  })
  .describe('Step 1: obstacle modeling');

const ClusterSchema = z
  .object({
    drone_id: z.string().describe('Identifier of the drone assigned to this cluster'),
    target_ids: z.array(z.string()).describe('Identifiers of the targets in this cluster'),
    centroid: XYSchema.partial().optional().describe('Centroid of the cluster'),
  })
  .describe('Single cluster of targets grouped for a drone');

const Step2ClusteringSchema = z
  .object({
    clusters: z.array(ClusterSchema).describe('List of target clusters'),
  })
  .describe('Step 2: clustering');

const AssignmentSchema = z
  .object({
    drone_id: z.string().describe('Identifier of the assigned drone'),
    target_ids: z.array(z.string()).describe('Identifiers of the targets assigned to this drone'),
  })
  .describe('Single drone-to-target assignment');

const Step3AssignmentSchema = z
  .object({
    assignments: z.array(AssignmentSchema).describe('List of drone-to-target assignments'),
    n_assigned: z.number().int().describe('Number of targets assigned'),
    n_total: z.number().int().describe('Total number of targets'),
    balance_ratio: z.number().describe('max_route_load / min_route_load'),
  })
  .describe('Step 3: assignment');

const PlanWaypointSchema = z
  .object({
    waypoint_id: z.string().describe('Identifier of the waypoint'),
    drone_id: z.string().describe('Identifier of the drone this waypoint belongs to'),
    target_id: z.string().describe('Identifier of the target this waypoint inspects'),
    position: PositionXYZSchema.partial().describe('Position of the waypoint'),
    mutable: z.boolean().describe('Whether this waypoint can be reordered/optimized downstream'),
  })
  .describe('Single mission waypoint');

const Step4WaypointsSchema = z
  .object({
    waypoints: z.array(PlanWaypointSchema).describe('List of waypoints'),
  })
  .describe('Step 4: waypoint generation');

const PlanRouteSchema = z
  .object({
    drone_id: z.string().describe('Identifier of the drone this route belongs to'),
    ordered_waypoint_ids: z
      .array(z.string())
      .describe('Ordered list of waypoint IDs defining the route'),
    total_twc: z.number().describe('Total time-weighted cost of the route'),
    iterations_applied: z
      .number()
      .int()
      .optional()
      .describe('Nearest-neighbor + 2-opt passes used'),
  })
  .describe('Single ordered route for a drone');

const Step5RouteSchema = z
  .object({
    routes: z.array(PlanRouteSchema).describe('List of ordered routes, one per drone'),
  })
  .describe('Step 5: route ordering');

const submitMissionPlanSchema = {
  chat_id: z.string().describe('Chat identifier of the planning session'),
  expected_target_ids: z
    .array(z.string())
    .describe(
      'Full set of inspection target IDs that MUST be covered by step3_assignment. Used to validate plan coverage (no omitted or fabricated targets).'
    ),
  step1_obstacle_model: Step1ObstacleModelSchema,
  step2_clustering: Step2ClusteringSchema,
  step3_assignment: Step3AssignmentSchema,
  step4_waypoints: Step4WaypointsSchema,
  step5_route: Step5RouteSchema,
  reasoning_summary: z
    .string()
    .optional()
    .describe(
      'Brief natural-language rationale for key tradeoffs made (e.g. why balance was relaxed). NOT a substitute for the structured fields above.'
    ),
};

export {
  completeMissionSchema,
  MissionSchema,
  showMissionSchema,
  MissionSchemaXYZ,
  RouteSchema,
  filteredMissionSchema,
  validateMissionSchema,
  markedStepSchema,
  submitMissionPlanSchema,
  ObstacleModelEntrySchema,
};
