import { guardRawRos } from '../utils/motionGuard.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { apiGet, apiPost, textResult } from '../utils.js';
import { isArray } from 'node:util';
import { ca, ms } from 'zod/v4/locales';

export function registerRosTools(server: McpServer) {
  server.registerTool(
    'get_ros_topics_list',
    {
      description: 'Get the current ROS topics of devices are connecting to the server',
      inputSchema: {},
    },
    async ({}) => {
      try {
        const result = await apiGet(`/ros/topics`);
        return textResult(result.topics);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );

  server.registerTool(
    'get_ros_message_type',
    {
      description: 'Get the message type for a given ROS topic or ros service',
      inputSchema: { topic: z.string().min(1).max(100).describe('Topic name') },
    },
    async ({ topic }) => {
      try {
        const result = await apiGet(`/ros/topics_type`, { topic });
        if (!result) {
          throw new Error(`Topic '${topic}' not found`);
        }
        return textResult(result);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );

  server.registerTool(
    'get_ros_message_structure',
    {
      description: 'Retrieve the detailed structure and fields of a ROS message type',
      inputSchema: { msg_type: z.string().min(1).max(100).describe('message type') },
    },
    async ({ msg_type }) => {
      try {
        const result = await apiGet(`/ros/message_details`, { type: msg_type });

        if (!result) {
          throw new Error(`Message type '${msg_type}' not found`);
        }
        if (Array.isArray(result) && result.length === 0) {
          throw new Error(`Message type '${msg_type}' doesn't exist`);
        }

        return textResult(result);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );

  server.registerTool(
    'subscribe_ros_topic_once',
    {
      description: 'Subscribe to a ROS topic once',
      inputSchema: { topic: z.string().min(1).max(100).describe('Topic name') },
    },
    async ({ topic }) => {
      try {
        const result = await apiGet(`/ros/subscribe_once`, { topic });
        return textResult(result);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );

  server.registerTool(
    'get_ros_services_list',
    {
      description: 'Get the current ROS services of devices are connecting to the server',
      inputSchema: {},
    },
    async ({}) => {
      try {
        const result = await apiGet(`/ros/services`);
        return textResult(result.services);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );

  server.registerTool(
    'ros_service_call',
    {
      description: 'Call a ROS service with a request message',
      inputSchema: {
        service: z.string().min(1).max(100),
        serviceType: z.string().min(1).max(1000),
        request: z.object({}).passthrough(),
      },
    },
    async ({ service, serviceType, request }) => {
      const denied = guardRawRos();
      if (denied) return denied;
      try {
        const result = await apiPost(`/ros/service_call`, {
          service: service,
          serviceType: serviceType,
          message: request,
        });
        return textResult(result);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );

  server.registerTool(
    'pub_ros_topic',
    {
      description: 'Publish a message to a ROS topic',
      inputSchema: {
        topic: z.string().min(1).max(100),
        messageType: z.string().min(1).max(1000),
        message: z.object({}).passthrough(),
      },
    },
    async ({ topic, messageType, message }) => {
      const denied = guardRawRos();
      if (denied) return denied;
      try {
        console.log('message', message);
        const result = await apiPost(`/ros/publish`, {
          topic: topic,
          messageType: messageType,
          message: message,
        });
        return textResult(result);
      } catch (error: any) {
        if (error.response?.status === 500) {
          throw new Error(
            `Server error: ${error.response?.data?.message || error.response?.data?.error || 'Internal server error occurred'}`
          );
        }
        // Re-throw other errors
        throw error;
      }
    }
  );
}
