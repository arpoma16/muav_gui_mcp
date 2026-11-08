import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

export const config = {
  // Explicit opt-ins for legacy demos; both controls are disabled by default.
  MCP_AGV_DIRECT_MOTION: process.env.MCP_AGV_DIRECT_MOTION === 'enabled',
  MCP_RAW_ROS: process.env.MCP_RAW_ROS === 'enabled',

  // RMF task API: token is required for every REST operation.
  RMF_API_URL: process.env.RMF_API_URL || 'http://localhost:8000',
  RMF_API_TOKEN: process.env.RMF_API_TOKEN || '',
  INDRA_DESTINATIONS_FILE:
    process.env.INDRA_DESTINATIONS_FILE || '/home/grvc/work/Indra/indra/config/destinations.json',
  RMF_REQUEST_TIMEOUT: parseInt(process.env.RMF_REQUEST_TIMEOUT || '5000'),

  // Robot supervisor API. Direct robot motion is mediated exclusively through this service.
  SUPERVISOR_URL: process.env.SUPERVISOR_URL || 'http://localhost:8093',
  SUPERVISOR_REQUEST_TIMEOUT: parseInt(process.env.SUPERVISOR_REQUEST_TIMEOUT || '35000'),
  SUPERVISOR_COMMAND_TIMEOUT_S: parseInt(process.env.SUPERVISOR_COMMAND_TIMEOUT_S || '180'),
  MCP_ACTOR_ID: process.env.MCP_ACTOR_ID || 'llm',

  // Base URL for multiuav_gui API
  BASE_URL: process.env.MUAV_API_URL || 'http://localhost:4000/api',

  // API authentication token (if required)
  API_TOKEN: process.env.MUAV_API_TOKEN || false,

  // Server configuration
  SERVER_PORT: parseInt(process.env.SERVER_PORT || '3001'),

  // Request timeout in milliseconds
  REQUEST_TIMEOUT: parseInt(process.env.REQUEST_TIMEOUT || '5000'),

  // Enable debug logging
  DEBUG: process.env.DEBUG === 'true' || process.env.DEBUG === '1',

  // SSL verification (for development)
  SSL_VERIFY: process.env.SSL_VERIFY !== 'false',
};

// Log configuration on startup (without sensitive data)
if (config.DEBUG) {
  console.log('Configuration loaded:', {
    BASE_URL: config.BASE_URL,
    SERVER_PORT: config.SERVER_PORT,
    REQUEST_TIMEOUT: config.REQUEST_TIMEOUT,
    SSL_VERIFY: config.SSL_VERIFY,
    API_TOKEN: config.API_TOKEN ? '[CONFIGURED]' : '[NOT SET]',
  });
}
