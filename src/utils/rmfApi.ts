import axios from 'axios';
import { config } from '../config.js';

export interface RmfRequest {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  params?: Record<string, string | number>;
}
export type RmfHttp = (request: RmfRequest) => Promise<any>;

export function createRmfHttp(
  settings = {
    url: config.RMF_API_URL,
    token: config.RMF_API_TOKEN,
    timeout: config.RMF_REQUEST_TIMEOUT,
  }
): RmfHttp {
  return async ({ method, path, body, params }) => {
    if (!settings.token?.trim()) throw new Error('RMF_API_TOKEN not set');
    const response = await axios.request({
      baseURL: settings.url,
      url: path,
      method,
      data: body,
      params,
      headers: { Authorization: `Bearer ${settings.token}` },
      timeout: settings.timeout,
      // Do not follow redirects with a configured credential.
      maxRedirects: 0,
    });
    return response.data;
  };
}
