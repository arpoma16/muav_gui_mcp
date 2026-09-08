import { z } from 'zod';
import {
  PositionXYZSchema,
  PositionXYZArraySchema,
  PositionGeoSchema,
  PositionGeoArraySchema,
  WaypointBaseSchema,
  RouteAttributesSchema,
  OriginGlobalSchema,
} from './common.js';

// ============================================================================
// Waypoint schemas
// ============================================================================

const WaypointGeoSchema = z.object({
  pos: PositionGeoArraySchema,
  ...WaypointBaseSchema,
});

const WaypointTypeSchema = z.preprocess(
  val => (typeof val === 'string' ? val.trim().toLowerCase().replace(/[^a-z]/g, '') : val),
  z.enum(['inspection', 'transit', 'takeoff', 'landing'])
).describe('Type of waypoint');

const WaypointXYZSchema = z.object({
  type: WaypointTypeSchema,
  notes: z.string().optional().describe('Additional notes or instructions for this waypoint'),
  pos: PositionXYZArraySchema,
  ...WaypointBaseSchema,
});

// ============================================================================
// Route schemas
// ============================================================================

const RouteBaseSchema = {
  name: z.string().describe('Route name (short description)'),
  description: z.string().optional().describe('Route description examples: "Route for inspection of wind turbines A1, A2, and A3 with a focus on blade and tower inspection "'),
  uav: z.string().describe('UAV identifier (e.g., px4_3)'),
  id: z.number().describe('Route ID (starting from 0)'),
  attributes: RouteAttributesSchema,
  uav_type: z.string().describe('UAV type (e.g., px4_ros2, px4_sitl)'),
};

const RouteSchema = z.object({
  ...RouteBaseSchema,
  wp: z.array(WaypointGeoSchema).describe('Array of waypoints defining the route'),
});

const RouteSchemaXYZ = z.object({
  ...RouteBaseSchema,
  wp: z.array(WaypointXYZSchema).describe('Array of waypoints defining the route'),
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
  position: PositionGeoSchema.describe('Position of the element'),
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
  location: PositionGeoSchema.describe('Location of the device'),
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
    position: PositionGeoSchema.describe('Position of the element'),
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

const ObstacleModelEntrySchema = z
  .object({
    obstacle_name: z
      .string()
      .describe('Human-readable name of the obstacle/target, e.g. "A1", "B3" — same name used everywhere else in the plan'),
    geometry_type: z.enum(['circle', 'rectangle']).describe('Geometry type used to model the obstacle'),
    position: PositionXYZSchema.describe(
      'Horizontal center (x, y) and base/ground level (z) of the obstacle. ' +
        'z is NOT the geometric centroid - height extends upward from z, so z is where the obstacle meets the ground.'
    ),
    dimensions: z
      .object({
        radius: z
          .number()
          .optional()
          .describe('Radius of the obstacle in meters, before safety_margin (used when geometry_type is "circle")'),
        width: z
          .number()
          .optional()
          .describe(
            'Extent along the obstacle\'s local West-East axis at yaw=0, before safety_margin ' +
              '(used when geometry_type is "rectangle")'
          ),
        length: z
          .number()
          .optional()
          .describe(
            'Extent along the obstacle\'s local North-South axis at yaw=0, before safety_margin ' +
              '(used when geometry_type is "rectangle")'
          ),
      })
      .describe('Real footprint size of the obstacle, before rotation by yaw and before safety_margin'),
    safety_margin: z
      .number()
      .describe(
        'Extra clearance in meters to add around the obstacle\'s real geometry (dimensions), ' +
          'per Section 1 constants. Does NOT include the obstacle\'s own size.'
      ),
    height: z.number().describe('Height of the obstacle in meters (used for vertical clearance checks)'),
    yaw: z
      .number()
      .describe(
        'Rotation of the rectangle in degrees, same convention as waypoint yaw: 0=North, 90=East. ' +
          'Ignored for geometry_type "circle" (rotationally symmetric).'
      ),
  })
  .describe('Single obstacle geometric model with its real geometry and safety margin');

const Step1ObstacleModelSchema = z
  .object({
    obstacles: z.array(ObstacleModelEntrySchema).describe('List of modeled obstacles'),
  })
  .describe('Step 1: obstacle modeling');

const TargetDistanceSchema = z
  .object({
    target_name: z.string().describe('Name of the target'),
    distance: z.number().describe('Straight-line 3D distance in meters'),
  })
  .describe('One target and its measured distance from the reference point');

const DroneSpatialSchema = z
  .object({
    drone_name: z.string().describe('Name of the drone, e.g. "uav_1"'),
    position: PositionXYZSchema.describe("The drone's start position, from the mission input"),
    standing: z
      .string()
      .describe(
        'Where this drone sits relative to the target field, in words — e.g. "south-west corner, ' +
          'outside the field" or "centred, inside the field". Say where it is, not what it should fly.'
      ),
    nearest_targets: z
      .array(TargetDistanceSchema)
      .describe('The 3 closest targets to this drone, nearest first. Measured, not estimated.'),
    farthest_targets: z
      .array(TargetDistanceSchema)
      .describe('The 3 most distant targets from this drone, farthest first. Measured, not estimated.'),
  })
  .describe('Spatial standing of one drone with respect to the targets');

const TargetFieldSchema = z
  .object({
    span: z
      .object({
        x: z.number().describe('East-West extent of the target field in meters'),
        y: z.number().describe('North-South extent in meters'),
      })
      .describe('Bounding-box size of all targets together'),
    typical_spacing: z
      .number()
      .describe('Representative distance between neighbouring targets in meters — drives route length'),
    closest_pair: TargetDistanceSchema.array()
      .length(2)
      .describe('The two targets closest to each other, with their separation as the distance on each'),
    farthest_pair: TargetDistanceSchema.array()
      .length(2)
      .describe('The two targets farthest apart, with their separation as the distance on each'),
    layout: z
      .string()
      .describe(
        'The shape the targets actually form, read from XYZ only — e.g. "4x4 grid, ~250m spacing", ' +
          '"single line running north-south", "two dense pockets 1.8km apart", "scattered, no pattern". ' +
          'Never describe it using the input\'s `group` labels.'
      ),
  })
  .describe('Measured shape and scale of the target field as a whole');

const Step2SpatialAnalysisSchema = z
  .object({
    drones: z.array(DroneSpatialSchema).describe('One entry per drone available for the mission'),
    target_field: TargetFieldSchema,
    approach_notes: z
      .string()
      .describe(
        'What this geometry implies for inspection: which parts of the field are natural to sweep ' +
          'together, where routes would run long, which drone is badly placed for which region. ' +
          'OBSERVATIONS ONLY — this is not an assignment and not a route. Naming a drone-to-target ' +
          'commitment here is out of scope; Step 3 decides that against the makespan objective.'
      ),
  })
  .describe(
    'Step 2: spatial analysis. Measurements and observations only — positions, distances and the ' +
      'shape of the target field. It deliberately produces NO grouping and NO assignment: both are ' +
      "Step 3's, taken against the minimum-makespan objective."
  );

const AssignmentSchema = z
  .object({
    drone_name: z.string().describe('Name of the assigned drone, e.g. "uav_1"'),
    target_names: z.array(z.string()).describe('Names of the targets assigned to this drone'),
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

const TargetWaypointEntrySchema = z
  .object({
    label: z
      .string()
      .describe('Cardinal/position label for this waypoint within its target block, e.g. "Front", "Right", "Ring1-North"'),
    position: PositionXYZSchema.describe('Full x, y, z position of the waypoint — always required, never partial'),
    yaw: z.number().describe('Yaw in degrees, 0=North, 90=East'),
  })
  .describe('Single inspection waypoint within a target block, unordered — visit order is decided in Step 5');

const TargetBlockSchema = z
  .object({
    target_name: z.string().describe('Name of the target this block of waypoints inspects'),
    waypoints: z
      .array(TargetWaypointEntrySchema)
      .describe('Unordered set of inspection waypoints ringing this target, per the mission strategy'),
  })
  .describe('All inspection waypoints for a single target, before visit-order and entry/exit are decided');

const TakeoffLandingSchema = z
  .object({
    drone_name: z.string().describe('Name of the drone'),
    takeoff: PositionXYZSchema.describe('Takeoff waypoint position'),
    landing: PositionXYZSchema.describe('Landing waypoint position'),
  })
  .describe('Takeoff and landing positions for a single drone');

const Step4WaypointsSchema = z
  .object({
    takeoff_landing: z.array(TakeoffLandingSchema).describe('One entry per drone'),
    target_blocks: z.array(TargetBlockSchema).describe('One entry per target, full waypoint geometry'),
  })
  .describe('Step 4: waypoint generation');

const OrderedTargetSchema = z
  .object({
    target_name: z.string().describe('Name of the target, matching a target_blocks entry from step4_waypoints'),
    ordered_labels: z
      .array(z.string())
      .describe(
        'The waypoint labels from this target\'s step4_waypoints block, in visit order (entry first, exit last) — ' +
          'e.g. ["Front", "Right", "Back", "Left"]'
      ),
  })
  .describe('Visit order of one target\'s waypoints within a route');

const PlanRouteSchema = z
  .object({
    drone_name: z.string().describe('Name of the drone this route belongs to'),
    ordered_targets: z
      .array(OrderedTargetSchema)
      .describe('Visit order of targets for this drone, between Takeoff and Landing (implicit at both ends)'),
    total_twc: z.number().describe('Total time-weighted cost of the route'),
  })
  .describe('Single ordered route for a drone');

const Step5RouteSchema = z
  .object({
    routes: z.array(PlanRouteSchema).describe('List of ordered routes, one per drone'),
  })
  .describe('Step 5: route ordering');

const submitMissionPlanSchema = {
  expected_target_names: z
    .array(z.string())
    .describe(
      'Full set of inspection target names that MUST be covered by step3_assignment. Used to validate plan coverage (no omitted or fabricated targets).'
    ),
  step1_obstacle_model: Step1ObstacleModelSchema,
  step2_spatial_analysis: Step2SpatialAnalysisSchema,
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


const Request_mission_plan_schema = {
        chat_id: z.string().describe('chat identifier'),
        user_request: z.string().describe('The intent of the user request that led to this mission'),
        mission_strategy: z
          .string()
          .describe(
            'Name of the mission strategy to be used for planning (e.g., "circular", "linear", "grid", "custom")'
          ),
        mission_strategy_description: z.string().describe(
          `Full operational briefing for the planner sub-agent. The planner is a geometry executor ` +
          `with no knowledge of inspection strategies: it holds each target's real dimensions, the ` +
          `obstacles and the boundaries, and derives stand-off, altitudes and routes itself. What it ` +
          `cannot know is what this mission is for. Anything you omit here is a rule it will invent.\n\n` +
          `Never a single sentence. Cover, in order:\n` +
          `1. INTENT — what the user asked for.\n` +
          `2. FRAMING — what ONE camera frame must span, expressed as a rule over the target's ` +
          `dimensions, never as a distance in meters. You do not know the dimensions; the planner does.\n` +
          `3. VIEWPOINTS — how many per target, their angular placement relative to the element's ` +
          `heading, and camera orientation.\n` +
          `4. ALTITUDE — a rule derived from the element's own geometry (vertical midpoint, rings ` +
          `across the structure, a named structural section), not a fixed number.\n` +
          `5. CONSTRAINTS — explicit user overrides, exclusions or priorities. Concrete numbers belong ` +
          `here only when the user gave them.\n\n` +
          `Say nothing about visit order — neither between targets nor between a target's own ` +
          `waypoints. The planner computes both itself from real geometry and route cost; an order ` +
          `volunteered here replaces a better solution with a worse guess. An order the user dictated ` +
          `is part of their request and belongs in INTENT or CONSTRAINTS, in their words.\n\n` +
          `Close with the MISSION PARAMETERS block, verbatim and last.\n\n` +
          `Example — the content follows the chosen strategy and the user's request; ` +
          `copy the level of detail, not these placeholders:\n\n` +
          `"<intent, one or two lines>\n` +
          `FRAMING: <which of the target's dimensions one frame must span>\n` +
          `VIEWPOINTS: <count per target, angles, camera orientation>\n` +
          `ALTITUDE: <rule derived from the element's geometry>\n` +
          `CONSTRAINTS: <user overrides, or 'none stated'>\n\n` +
          `MISSION PARAMETERS\n` +
          `cruise_speed: <value>\n` +
          `camera_fov: <value>"`
          ),
        targets_length: z.number().describe('Number of targets to inspect'),
        targets: z
            .array(z.object({
              id: z.string().describe('Unique identifier of the element to inspect'),
              name: z.string().describe('Name of the element to inspect'),
              type: z.string().describe('Type of the element to inspect'),
              group: z.string().describe('Group Name'),}))
            .describe('List of elements to inspect '),
        selected_devices: z
              .array(z.object({
                id: z.string().describe('Device identifier'),
                name: z.string().describe('Device name'),
                category: z.string().describe('Device category/type'),
                battery_level: z.number().describe('Battery level percentage'),}))
              .describe(
                  'The subset of devices YOU deliberately selected for this mission after applying the online-status, proximity and workload filters. NOT the full fleet, NOT every online device — only the ones that will actually fly. Every device listed here expands the mission bounding box, and a device far from the targets can push the mission past the maximum allowed span and reject the whole plan.'
              ),
      }


export {
  MissionSchema,
  showMissionSchema,
  MissionSchemaXYZ,
  RouteSchema,
  filteredMissionSchema,
  markedStepSchema,
  submitMissionPlanSchema,
  ObstacleModelEntrySchema,
  Request_mission_plan_schema,
};
