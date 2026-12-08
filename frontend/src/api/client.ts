export interface LocationPayload {
  label: string;
  lat: number;
  lng: number;
}

export interface SafeZone {
  name: string;
  address: string;
  lat: number;
  lng: number;
  maps_url?: string;
  suggested_window: string;
}

export interface ItemPublic {
  id: string;
  type: "lost" | "found";
  status: "open" | "matched" | "verified" | "recovered";
  title: string;
  category: string;
  public_description: string;
  public_traits: {
    color: string;
    brand: string | null;
    material: string | null;
    distinctive_public_marks: string[];
  };
  location: LocationPayload;
  event_timestamp: string;
  image_thumbnail_b64: string | null;
  is_demo: boolean;
  relevance_score?: number | null;
  created_at: string;
}

export interface MatchPublic {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  hybrid_score: number;
  score_breakdown: {
    vector: number;
    geo: number;
    time: number;
    category: number;
    hybrid_score: number;
  };
  reasoning_trace: string;
  status: "candidate" | "verifying" | "verified" | "rejected" | "recovered";
  handoff_mode?: "pickup" | "delivery" | null;
  handoff_details?: string | null;
  safe_zone?: SafeZone | null;
  created_at: string;
}

export interface ItemCreateResponse {
  item: ItemPublic;
  reporter_token: string;
  matches_found: number;
  matches: MatchPublic[];
}

export interface VerificationStartResponse {
  verification_id: string;
  match_id: string;
  status: string;
  attempts_used: number;
  max_attempts: number;
  questions: { id: string; prompt: string }[];
}

export interface VerificationSubmitResponse {
  verification_id: string;
  match_id: string;
  passed: boolean;
  status: string;
  attempts_used: number;
  max_attempts: number;
  feedback: string;
  handoff_pin: string | null;
  safe_zone: SafeZone | null;
  revealed_image_b64: string | null;
}

export interface SightingComment {
  id: string;
  item_id: string;
  author_alias: string;
  message: string;
  created_at: string;
}

export interface ClaimFoundResponse {
  match: MatchPublic;
  claimant_token: string;
  lost_item_id: string;
}

export interface NotificationItem {
  id: string;
  match_id: string;
  event_type: string;
  title: string;
  message: string;
  maps_url: string | null;
  read: boolean;
  created_at: string;
}

export interface DemoPersona {
  label: string;
  item_id: string;
  reporter_token: string;
}

export interface PublicConfigResponse {
  firebase: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    appId: string;
  };
  googleAuthEnabled: boolean;
}

export interface HealthResponse {
  status: string;
  service: string;
  ai_mode: "live" | "fallback";
  storage_backend: "memory" | "firestore";
}

async function requestJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...options });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body.detail) detail = body.detail;
    } catch {
      // ignore non-json errors
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => requestJson<HealthResponse>("/api/health"),
  getPublicConfig: () => requestJson<PublicConfigResponse>("/api/public-config"),
  getSafeZones: () => requestJson<SafeZone[]>("/api/safe-zones"),
  getDemoPersonas: () => requestJson<Record<string, DemoPersona>>("/api/demo/personas"),
  listItems: (params?: {
    type?: string;
    zone?: string;
    category?: string;
    status?: string;
    active_only?: boolean;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.type) qs.set("type", params.type);
    if (params?.zone) qs.set("zone", params.zone);
    if (params?.category) qs.set("category", params.category);
    if (params?.status) qs.set("status", params.status);
    if (params?.active_only) qs.set("active_only", "true");
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<ItemPublic[]>(`/api/items${suffix}`);
  },
  listMatches: () => requestJson<MatchPublic[]>("/api/matches"),
  getMyItemIds: (idToken: string) =>
    requestJson<string[]>("/api/items/my-ids", {
      headers: { Authorization: `Bearer ${idToken}` },
    }),
  createItem: (payload: Record<string, unknown>, idToken?: string | null) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<ItemCreateResponse>("/api/items", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  },
  listComments: (itemId: string) =>
    requestJson<SightingComment[]>(`/api/items/${itemId}/comments`),
  addComment: (itemId: string, authorAlias: string, message: string) =>
    requestJson<SightingComment>(`/api/items/${itemId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_alias: authorAlias, message }),
    }),
  claimFoundItem: (itemId: string, idToken?: string | null) => {
    const headers: Record<string, string> = {};
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<ClaimFoundResponse>(`/api/items/${itemId}/claim`, {
      method: "POST",
      headers,
    });
  },
  startVerification: (matchId: string, token?: string | null, idToken?: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<VerificationStartResponse>(`/api/verifications/${matchId}/start`, {
      method: "POST",
      headers,
    });
  },
  submitVerification: (
    matchId: string,
    token: string | null,
    answers: { question_id: string; answer: string }[],
    idToken?: string | null,
  ) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<VerificationSubmitResponse>(`/api/verifications/${matchId}/submit`, {
      method: "POST",
      headers,
      body: JSON.stringify({ answers }),
    });
  },
  submitAppeal: (
    matchId: string,
    token: string | null,
    note: string,
    idToken?: string | null,
  ) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<{ verification_id: string; match_id: string; status: string; message: string }>(
      `/api/verifications/${matchId}/appeal`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ note }),
      },
    );
  },
  getAppealDetails: (matchId: string, token?: string | null, idToken?: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<{ match_id: string; status: string; appeal_note: string | null }>(
      `/api/verifications/${matchId}/appeal`,
      { headers },
    );
  },
  finderDecision: (
    matchId: string,
    token: string | null,
    approved: boolean,
    idToken?: string | null,
  ) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<{ match_id: string; status: string; message: string }>(
      `/api/verifications/${matchId}/finder-decision`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ approved }),
      },
    );
  },
  claimPin: (matchId: string, token?: string | null, idToken?: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<VerificationSubmitResponse>(`/api/verifications/${matchId}/claim-pin`, {
      method: "POST",
      headers,
    });
  },
  confirmHandoff: (matchId: string, pin: string, token?: string | null) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) {
      headers["X-Reporter-Token"] = token;
    }
    return requestJson<{ match_id: string; status: string; message: string }>(
      `/api/verifications/${matchId}/confirm-handoff`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ pin }),
      },
    );
  },
  setHandoffMode: (
    matchId: string,
    token: string,
    mode: "pickup" | "delivery",
    note?: string,
  ) =>
    requestJson<MatchPublic>(`/api/verifications/${matchId}/handoff-mode`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Reporter-Token": token,
      },
      body: JSON.stringify({ mode, note: note?.trim() || null }),
    }),
  listNotifications: (token?: string | null, idToken?: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<NotificationItem[]>("/api/notifications", { headers });
  },
  markNotificationRead: (id: string, token?: string | null, idToken?: string | null) => {
    const headers: Record<string, string> = {};
    if (token) headers["X-Reporter-Token"] = token;
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    return requestJson<NotificationItem>(`/api/notifications/${id}/read`, {
      method: "PATCH",
      headers,
    });
  },
};
