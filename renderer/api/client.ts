import axios from 'axios';
import { useAuth } from '../store/auth';

export const api = axios.create({ baseURL: 'http://127.0.0.1:4848/api', timeout: 15000 });

const appKey = () => window.desktop?.apiKey ?? (import.meta as any).env?.VITE_API_KEY ?? 'dev-only-key';

api.interceptors.request.use((config) => {
  config.headers['x-app-key'] = appKey();
  const token = useAuth.getState().token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    if (err.response?.status === 401 && useAuth.getState().token) useAuth.getState().logout();
    return Promise.reject(err);
  },
);

/** Turns any API error into a message a shop owner can act on. */
export function errorMessage(err: unknown): string {
  const e = err as any;
  if (e?.response?.data?.message) return e.response.data.message;
  if (e?.code === 'ERR_NETWORK') return 'Cannot reach the application service. Restart the app and try again.';
  return 'Something went wrong. Please try again.';
}
