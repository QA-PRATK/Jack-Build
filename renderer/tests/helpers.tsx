import { vi } from 'vitest';

/** Mocked API for UI tests: each test sets what each URL returns. */
export const apiMock = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() };

export const respond = (routes: Record<string, unknown | ((config?: any) => unknown)>) =>
  apiMock.get.mockImplementation((url: string, config?: any) => {
    const hit = routes[url];
    if (hit === undefined) return Promise.reject(Object.assign(new Error(`No mock for ${url}`), { response: { status: 404, data: { message: `No mock for ${url}` } } }));
    return Promise.resolve({ data: typeof hit === 'function' ? (hit as any)(config) : hit });
  });
