import {
  AlertsPatchRequestSchema, AlertsPatchResponseSchema, BuildingPatchRequestSchema,
  BuildingPatchResponseSchema, BuildingsResponseSchema, ClusterGetResponseSchema,
  ClusterPatchRequestSchema, ClusterPatchResponseSchema, ClusterPostRequestSchema,
  ClusterPostResponseSchema,
  FloorPlanQuerySchema, FloorPlanResponseSchema, FloorPlanUploadResponseSchema,
  FloorPlanUploadSchema, LoginPostRequestSchema, LoginPostResponseSchema,
  LogoutPostRequestSchema, LogoutPostResponseSchema, RoomPatchRequestSchema,
  RoomPatchResponseSchema, RoomPostRequestSchema, RoomPostResponseSchema,
  RoomResponseSchema, SessionResponseSchema, SetupPostRequestSchema, SetupPostResponseSchema,
  RoomHistoryQuerySchema, RoomHistoryResponseSchema, BuildingAlertsQuerySchema, BuildingAlertsResponseSchema,
  BuildingHeatmapQuerySchema,
  BuildingHeatmapResponseSchema,
} from '@ssd/contracts';
import type {
  BuildingPatchRequest, ClusterPostRequest, ClustersPatchRequest,
  FloorPlanUpload, LoginPostRequest, RoomPatchRequest, RoomPostRequest, SetupPostRequest,
  RoomHistoryQuery, BuildingAlertsQuery,
  BuildingHeatmapQuery,
} from '@ssd/contracts';

type Schema<T> = {
  safeParse(value: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } };
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

function validate<T>(schema: Schema<T>, value: unknown, responsePath?: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const fieldPath = issue?.path.map(String).join('.');
  if (responsePath) {
    throw new Error(`The server response for ${responsePath} has an unexpected format${fieldPath ? ` (${fieldPath})` : ''}.`);
  }
  if (!issue) throw new Error('Check the form values and try again.');
  throw new Error(fieldPath ? `${fieldPath}: ${issue.message}` : issue.message);
}

function withQueryParams(path: string, params: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value);
  }
  return `${path}?${search}`;
}

async function errorMessage(response: Response) {
  if (response.status >= 500) return 'The server could not complete the request. Try again.';
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === 'object' && 'error' in body &&
      typeof body.error === 'string' && body.error.length <= 200) return body.error;
  return `The request failed (HTTP ${response.status}). Try again.`;
}

export function createApi(csrf: string | null = null, onSessionExpired?: () => void) {
  async function request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    if (csrf && init.method && init.method !== 'GET') headers.set('X-CSRF-Token', csrf);

    let response: Response;
    try {
      response = await fetch(`/api${path}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store' });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new Error('Could not reach the server. Check that the backend is running and try again.');
    }
    if (!response.ok) {
      if (response.status === 401 && csrf) onSessionExpired?.();
      throw new ApiError(response.status, await errorMessage(response));
    }
    return response;
  }

  async function json<T>(path: string, schema: Schema<T>, init?: RequestInit) {
    const response = await request(path, init);
    const value: unknown = await response.json().catch(() => undefined);
    return validate(schema, value, path.split('?')[0]);
  }

  function send<I, O>(path: string, method: 'POST' | 'PATCH', input: Schema<I>, output: Schema<O>, body: I) {
    return json(path, output, { method, body: JSON.stringify(validate(input, body)) });
  }

  async function remove(path: string) {
    const response = await request(path, { method: 'DELETE' });
    if (response.status !== 204) throw new Error(`The server response for ${path} has an unexpected status.`);
  }

  const buildingQuery = (path: string, id: string) => withQueryParams(path, validate(FloorPlanQuerySchema, { building_id: id }));

  return {
    session: (signal?: AbortSignal) => json('/session', SessionResponseSchema, { signal }),
    setup: (body: SetupPostRequest) => send('/setup', 'POST', SetupPostRequestSchema, SetupPostResponseSchema, body),
    login: (body: LoginPostRequest) => send('/login', 'POST', LoginPostRequestSchema, LoginPostResponseSchema, body),
    logout: () => send('/logout', 'POST', LogoutPostRequestSchema, LogoutPostResponseSchema, {}),
    buildings: (signal: AbortSignal) => json('/buildings', BuildingsResponseSchema, { signal }),
    saveBuilding: (id: string, body: BuildingPatchRequest) => send(`/buildings/${encodeURIComponent(id)}`, 'PATCH', BuildingPatchRequestSchema, BuildingPatchResponseSchema, body),
    rooms: (buildingId: string, signal: AbortSignal) => json(buildingQuery('/rooms', buildingId), RoomResponseSchema, { signal }),
    createRoom: (body: RoomPostRequest) => send('/rooms', 'POST', RoomPostRequestSchema, RoomPostResponseSchema, body),
    saveRoom: (id: string, body: RoomPatchRequest) => send(`/rooms/${encodeURIComponent(id)}`, 'PATCH', RoomPatchRequestSchema, RoomPatchResponseSchema, body),
    deleteRoom: (id: string) => remove(`/rooms/${encodeURIComponent(id)}`),
    clusters: (buildingId: string, signal: AbortSignal) => json(buildingQuery('/clusters', buildingId), ClusterGetResponseSchema, { signal }),
    createCluster: (body: ClusterPostRequest) => send('/clusters', 'POST', ClusterPostRequestSchema, ClusterPostResponseSchema, body),
    saveCluster: (id: string, body: ClustersPatchRequest) => send(`/clusters/${encodeURIComponent(id)}`, 'PATCH', ClusterPatchRequestSchema, ClusterPatchResponseSchema, body),
    deleteCluster: (id: string) => remove(`/clusters/${encodeURIComponent(id)}`),
    roomHistory: (roomId: string, params: RoomHistoryQuery, signal: AbortSignal) => {
      const query = validate(RoomHistoryQuerySchema, params);
      return json(withQueryParams(`/dashboard/history/${encodeURIComponent(roomId)}`, {
        ...query, limit: String(query.limit),
      }), RoomHistoryResponseSchema, { signal });
    },
    buildingAlerts: (params: BuildingAlertsQuery, signal: AbortSignal) => {
      const query = validate(BuildingAlertsQuerySchema, params);
      return json(withQueryParams('/dashboard/alerts', {
        ...query, limit: String(query.limit),
      }), BuildingAlertsResponseSchema, { signal });
    },
    heatmap: (params: BuildingHeatmapQuery, signal: AbortSignal) => {
      const query = validate(BuildingHeatmapQuerySchema, params);
      // SQLite compares these bounds to the stored UTC timestamp text.
      return json(withQueryParams('/dashboard/heatmap', {
        ...query,
        start: new Date(query.start).toISOString(),
        end: new Date(query.end).toISOString(),
      }), BuildingHeatmapResponseSchema, { signal });
    },
    acknowledge: (id: string) => send(`/alerts/${encodeURIComponent(id)}`, 'PATCH', AlertsPatchRequestSchema, AlertsPatchResponseSchema, {}),
    async floorPlan(buildingId: string, signal: AbortSignal) {
      const response = await request(buildingQuery('/floor-plan', buildingId), { signal });
      const { plan, plan_type } = validate(FloorPlanResponseSchema, {
        plan: new Uint8Array(await response.arrayBuffer()),
        plan_type: response.headers.get('content-type'),
      }, '/floor-plan');
      return new Blob([plan.slice()], { type: plan_type });
    },
    uploadPlan: (body: FloorPlanUpload) => send('/floor-plan', 'POST', FloorPlanUploadSchema, FloorPlanUploadResponseSchema, body),
  };
}

export type Api = ReturnType<typeof createApi>;
