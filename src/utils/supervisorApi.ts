import axios from 'axios';
import { config } from '../config.js';

export interface SupervisorRequest {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  params?: Record<string, number | string>;
}

export type SupervisorHttp = (request: SupervisorRequest) => Promise<any>;

export function createSupervisorHttp(
  settings = {
    url: config.SUPERVISOR_URL,
    timeout: config.SUPERVISOR_REQUEST_TIMEOUT,
  }
): SupervisorHttp {
  return async ({ method, path, body, params }) => {
    const response = await axios.request({
      baseURL: settings.url,
      url: path,
      method,
      data: body,
      params,
      timeout: settings.timeout,
    });
    return response.data;
  };
}
