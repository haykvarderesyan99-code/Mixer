import axios from "axios";
import type { SignupForm } from "./types";
import { supabase } from "./lib/supabase";

export const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:4002";

export function resolveMediaUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  // Absolute URLs, protocol-relative URLs and data URIs are already resolvable.
  if (/^(https?:)?\/\//i.test(url) || /^data:/i.test(url)) return url;
  // Backend-relative upload paths must be resolved against the configured API
  // base URL so they do not accidentally resolve against the SPA origin.
  return `${API_BASE_URL}${url.startsWith("/") ? "" : "/"}${url}`;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { "Content-Type": "application/json" },
});

/**
 * Canonical contract D4: every REST call carries the current Supabase access
 * token as a Bearer credential. The server resolves the legacy numeric id
 * from the verified UUID; no legacy JWT is ever stored or sent.
 */
api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (accessToken) {
    config.headers.set("Authorization", `Bearer ${accessToken}`);
  }
  return config;
});

type RetriableConfig = { _retriedAfterRefresh?: boolean };

// On 401, refresh the Supabase session once and replay the request.
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error?.config as (RetriableConfig & typeof error.config) | undefined;
    const status = error?.response?.status;
    if (config && status === 401 && !config._retriedAfterRefresh) {
      config._retriedAfterRefresh = true;
      const { data, error: refreshError } = await supabase.auth.refreshSession();
      const accessToken = data.session?.access_token;
      if (!refreshError && accessToken && config.headers) {
        config.headers.set("Authorization", `Bearer ${accessToken}`);
        return api.request(config);
      }
    }
    return Promise.reject(error);
  },
);

/**
 * AUTH — Supabase is the single identity provider (Phase 1).
 * The legacy Express/SQLite auth (JWT in localStorage) has been removed.
 */

export type SignupResult = Awaited<ReturnType<typeof supabase.auth.signUp>>;
export type LoginResult = Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>;

export async function handleSignup(data: SignupForm): Promise<SignupResult> {
  return supabase.auth.signUp({
    email: data.email.trim(),
    password: data.password,
    options: {
      data: {
        username: data.username.trim(),
        display_name: `${data.firstname.trim()} ${data.lastname.trim()}`.trim(),
      },
    },
  });
}

export async function handleLogin(credentials: { username: string; password: string }): Promise<LoginResult> {
  return supabase.auth.signInWithPassword({
    email: credentials.username.trim(),
    password: credentials.password,
  });
}

/**
 * LEGACY ACCOUNT LINKING — contract D5/D5a.
 *
 * The Supabase access token (attached by the interceptor) proves the canonical
 * identity; the legacy username + password prove ownership of the historical
 * SQLite account. Linking grants the Supabase identity access to that legacy
 * account's legacy data — the UI must disclose this before calling link().
 */
export type LinkResult = { linked: boolean; userId: number; created: boolean };
export type UnlinkResult = { unlinked: boolean };

export class AccountLinkConflictError extends Error { }
export class AccountLinkInvalidCredentialsError extends Error { }

export async function linkLegacyAccount(username: string, password: string): Promise<LinkResult> {
  try {
    return (await api.post("/auth/link", { username: username.trim(), password })).data as LinkResult;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 409) throw new AccountLinkConflictError(error.response.data?.message ?? "Account linking conflict.");
      if (error.response?.status === 401) throw new AccountLinkInvalidCredentialsError(error.response.data?.message ?? "Legacy credentials are invalid.");
    }
    throw error;
  }
}

export async function unlinkLegacyAccount(): Promise<UnlinkResult> {
  try {
    return (await api.post("/auth/unlink")).data as UnlinkResult;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 409) {
      throw new AccountLinkConflictError(error.response.data?.message ?? "Account cannot be unlinked without a legacy password.");
    }
    throw error;
  }
}

/**
 * CHAT — legacy Express endpoints. Deprecated: they require the removed Express JWT
 * and will be replaced by Supabase Realtime in Phase 2. Kept temporarily so the
 * Express backend stays callable during the migration window.
 */
export const getChats = async () => (await api.get("/chats")).data.chats;
export const getChatMessages = async (chatId: number | string) => (await api.get(`/chats/${chatId}/messages`)).data.messages;
export const sendChatMessage = async (chatId: number | string, text: string) => (await api.post(`/chats/${chatId}/messages`, { text })).data.message;
export const getChatVersion = async (chatId: number | string) => (await api.get(`/chats/${chatId}/version`)).data.version;
export const setChatVersion = async (chatId: number | string, version: string) => (await api.post(`/chats/${chatId}/version`, { version })).data.version;

/**
 * TRUSTED GROUP CREATION — backend-only authorization.
 *
 * The requester identity is derived server-side from the verified Supabase JWT
 * (api.ts attaches it via the request interceptor); a creator id is NEVER sent
 * by the client. The backend validates participants against the canonical
 * SQLite graph (blocks/follows/approvals/privacy) before calling the
 * service-role Supabase RPC. The browser must never call a Supabase group RPC.
 */
export type CreateGroupResult = { chatId: string; created: boolean; memberCount: number };

export async function createGroup(input: {
  participantIds: string[];
  name?: string | null;
  idempotencyKey: string;
}): Promise<CreateGroupResult> {
  const response = await api.post("/groups", {
    participantIds: input.participantIds,
    ...(input.name ? { name: input.name } : {}),
    idempotencyKey: input.idempotencyKey,
  });
  return response.data as CreateGroupResult;
}

/**
 * POSTS & COMMENTS — persistent social API (Phase 3A).
 * All requests carry the Supabase bearer via the request interceptor; the
 * server resolves the numeric legacy identity from the verified token.
 */
export type ApiAuthor = {
  id: number;
  username: string;
  firstName?: string;
  lastName?: string;
  avatar?: string | null;
};
export type ApiComment = {
  id: number;
  postId: number;
  userId: number;
  text: string;
  createdAt?: string;
  user?: ApiAuthor;
};
export type ApiPost = {
  id: number;
  authorId: number;
  title: string;
  description?: string | null;
  location?: string | null;
  tags?: string[];
  postImage?: string | null;
  postImageUrl?: string | null;
  createdAt?: string;
  updatedAt?: string;
  author?: ApiAuthor;
  postComments?: ApiComment[];
};
export type FeedPage = { posts: ApiPost[]; limit: number; offset: number; total: number };

export type FeedScope = "all" | "following" | "mine";
export async function getFeed(limit = 10, offset = 0, scope: FeedScope = "all"): Promise<FeedPage> {
  const query = scope === "all" ? "" : `&scope=${scope}`;
  return (await api.get(`/posts?limit=${limit}&offset=${offset}${query}`)).data as FeedPage;
}
export async function getPost(postId: number): Promise<ApiPost> {
  return (await api.get(`/posts/${postId}`)).data.postInfo as ApiPost;
}
export async function createPost(input: { title: string; description?: string; location?: string; tags?: string[]; image?: File }): Promise<ApiPost> {
  const formData = new FormData();
  formData.append("title", input.title);
  if (input.description !== undefined) formData.append("description", input.description);
  if (input.location !== undefined) formData.append("location", input.location);
  if (input.tags !== undefined) formData.append("tags", JSON.stringify(input.tags));
  if (input.image !== undefined) formData.append("image", input.image);
  const response = await api.post(`/posts`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return response.data.postInfo as ApiPost;
}
export async function updatePost(postId: number, input: { title?: string; description?: string; location?: string; tags?: string[] }): Promise<ApiPost> {
  return (await api.patch(`/posts/${postId}`, input)).data.postInfo as ApiPost;
}
export async function deletePost(postId: number): Promise<void> {
  await api.delete(`/posts/${postId}`);
}
export async function getPostComments(postId: number): Promise<ApiComment[]> {
  return (await api.get(`/posts/${postId}/comments`)).data.comments as ApiComment[];
}
export async function addPostComment(postId: number, text: string): Promise<ApiComment> {
  return (await api.post(`/posts/${postId}/comments`, { text })).data.comment as ApiComment;
}
/** Owner-only on the server: the validator rejects deletes of other users' comments. */
export async function deletePostComment(postId: number, commentId: number): Promise<void> {
  await api.delete(`/posts/${postId}/comments/${commentId}`);
}

/**
 * SOCIAL GRAPH — follow, followers/following lists, status (Phase 3B).
 */

export const getAiModels = async (accessToken: string) => {
  const response = await api.get(`/ai/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return response.data;
};

export const aiGenerate = async (data: {
  prompt: string;
  messages?: Array<{ role: string; content: string }>;
  mode?: string;
  tone?: string;
  provider?: string;
  model?: string;
}, accessToken: string) => {
  const response = await api.post(`/ai/generate`, data, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return response.data;
};

export type AiProviderModel = { id: string; provider: string; configured: boolean; availability?: string; contextWindow: number; maxInputTokens?: number; maxOutputTokens?: number; capabilities?: Record<string, unknown> };
export type AiProviderInfo = { provider: string; label: string; configured: boolean; status?: string; capabilities?: Record<string, unknown>; models: AiProviderModel[] };
export type AiConversation = { id: number; userId?: string; title: string | null; mode: string; model: string | null; provider: string | null; createdAt?: string; updatedAt?: string };
export type AiConversationMessage = { id: number; role: "user" | "assistant"; content: string; tokenCount?: number | null; createdAt: string };
export type AiFallbackInfo = { used: boolean; originalProvider: string; originalModel?: string; actualProvider: string; actualModel: string };
export type AiStreamEvent = { delta?: string; done?: boolean; error?: string; code?: string; source?: string; model?: string; usage?: Record<string, number> | null; fallback?: AiFallbackInfo | null };
export type AiGenerateRequest = {
  prompt: string;
  messages?: Array<{ role: "user" | "assistant"; content: string }>;
  mode?: string;
  tone?: string;
  provider?: string;
  model?: string;
  conversationId?: number;
};

export async function getAiProviderModels(accessToken: string): Promise<AiProviderInfo[]> {
  return ((await getAiModels(accessToken)) as { providers?: AiProviderInfo[] }).providers ?? [];
}
export async function getAiConversations(accessToken: string): Promise<AiConversation[]> {
  return ((await api.get("/ai/conversations", { headers: { Authorization: `Bearer ${accessToken}` } })).data as { conversations?: AiConversation[] }).conversations ?? [];
}
export async function createAiConversation(
  accessToken: string,
  input: { mode: string; title?: string; provider?: string; model?: string },
): Promise<AiConversation> {
  return ((await api.post("/ai/conversations", input, { headers: { Authorization: `Bearer ${accessToken}` } })).data as { conversation: AiConversation }).conversation;
}
export async function getAiConversationMessages(accessToken: string, conversationId: number): Promise<{ conversation: AiConversation; messages: AiConversationMessage[] }> {
  return (await api.get(`/ai/conversations/${conversationId}`, { headers: { Authorization: `Bearer ${accessToken}` } })).data as { conversation: AiConversation; messages: AiConversationMessage[] };
}
export async function deleteAiConversation(accessToken: string, conversationId: number): Promise<void> {
  await api.delete(`/ai/conversations/${conversationId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
}
export type FollowStatus = "none" | "pending" | "following";
export type FollowListUser = { id: number; username: string; firstName?: string; lastName?: string };
export type FollowItem = { id: number; createdAt?: string; sender?: FollowListUser; receiver?: FollowListUser };
export type FollowerCounts = { followers: number; following: number };

export async function getFollowerCounts(legacyUserId: number): Promise<FollowerCounts> {
  const [followersRes, followingRes] = await Promise.all([
    api.get(`/follow/followers/${legacyUserId}`),
    api.get(`/follow/following/${legacyUserId}`),
  ]);
  return {
    followers: (followersRes.data.followers ?? []).length,
    following: (followingRes.data.following ?? []).length,
  };
}
export async function getFollowStatus(legacyUserId: number): Promise<FollowStatus> {
  return ((await api.get(`/follow/status/${legacyUserId}`)).data.status ?? "none") as FollowStatus;
}
export async function followUser(legacyUserId: number): Promise<string> {
  return (await api.post(`/follow/${legacyUserId}`)).data.status as string;
}
export async function unfollowUser(legacyUserId: number): Promise<void> {
  await api.delete(`/follow/${legacyUserId}`);
}

/**
 * FOLLOW REQUESTS — pending requests sent to the viewer by private accounts.
 * The recipient is resolved server-side from the verified Supabase token.
 */
export type FollowRequestItem = {
  id: number;
  sender?: FollowListUser & { avatar?: string | null };
};

export async function getFollowRequests(): Promise<FollowRequestItem[]> {
  return ((await api.get(`/follow/requests`)).data.requests ?? []) as FollowRequestItem[];
}
export async function acceptFollowRequest(requestId: number): Promise<void> {
  await api.patch(`/follow/requests/accept/${requestId}`);
}
export async function declineFollowRequest(requestId: number): Promise<void> {
  await api.patch(`/follow/requests/decline/${requestId}`);
}

/**
 * POST LIKES — persistent like/unlike (Phase 3B). POST toggles: the server
 * returns `reactionStatus` reflecting whether the user now likes the post.
 */
export type ApiPostReaction = { id: number; postId: number; userId: number };

export async function getPostLikes(postId: number): Promise<ApiPostReaction[]> {
  return (await api.get(`/posts/${postId}/likes`)).data.reactions as ApiPostReaction[];
}

export async function togglePostLike(postId: number): Promise<{ reactionStatus: boolean }> {
  return (await api.post(`/posts/${postId}/likes`)).data as { reactionStatus: boolean };
}

/**
 * SAVED POSTS — persistent save/unsave + saved list (Phase 3B).
 */
export type SavedPost = ApiPost & { savedAt?: string };
export type SavedPostsPage = { posts: SavedPost[]; limit: number; offset: number; total: number };

export async function savePost(postId: number): Promise<void> {
  await api.post(`/posts/${postId}/save`);
}
export async function unsavePost(postId: number): Promise<void> {
  await api.delete(`/posts/${postId}/save`);
}
export async function getSavedPosts(limit = 20, offset = 0): Promise<SavedPostsPage> {
  return (await api.get(`/posts/saved?limit=${limit}&offset=${offset}`)).data as SavedPostsPage;
}

// Signed media URLs are ephemeral (10-minute default, backend-capped at 1 hour).
// Callers refresh through this authenticated, authorization-checked endpoint.
export const MEDIA_SIGNED_URL_TTL_SECONDS = 10 * 60;
export async function signPostMedia(postId: number, expiresIn = MEDIA_SIGNED_URL_TTL_SECONDS): Promise<string> {
  const response = await api.get(`/posts/${postId}/media/sign`, { params: { expiresIn } });
  return response.data.url as string;
}

/**
 * BLOCKING — server-enforced mutual restrictions (Phase 3B).
 */
export type BlockedUserItem = { id: number; blockedId: number; user: { id: number; username: string } | null };

export async function getBlockedUsers(): Promise<BlockedUserItem[]> {
  return (await api.get(`/blocks`)).data.blocked as BlockedUserItem[];
}
export async function blockUser(userId: number): Promise<void> {
  await api.post(`/blocks/${userId}`);
}
export async function unblockUser(userId: number): Promise<void> {
  await api.delete(`/blocks/${userId}`);
}

/**
 * NOTIFICATIONS — persistent, recipient-owned (Phase 4).
 */
export type ApiNotification = {
  id: number;
  type: string;
  text?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  readAt?: string | null;
  createdAt?: string;
  actor?: { id: number; username: string } | null;
};
export type NotificationsPage = { notifications: ApiNotification[]; limit: number; offset: number; total: number };

export async function getNotifications(limit = 20, offset = 0): Promise<NotificationsPage> {
  return (await api.get(`/notifications?limit=${limit}&offset=${offset}`)).data as NotificationsPage;
}
export async function getUnreadNotificationCount(): Promise<number> {
  return (await api.get(`/notifications/unread`)).data.unread as number;
}
export async function markNotificationRead(id: number): Promise<void> {
  await api.patch(`/notifications/${id}/read`);
}
export async function markAllNotificationsRead(): Promise<void> {
  await api.patch(`/notifications/read-all`);
}
export async function deleteNotification(id: number): Promise<void> {
  await api.delete(`/notifications/${id}`);
}

/**
 * ACADEMY — persistent lesson progress (Phase 8).
 * Progress is scoped to the authenticated user and stored server-side.
 */
export type AcademyProgress = {
  lessonId: string;
  progress: number;
  completed: boolean;
  completedAt?: string | null;
};
export type AcademyProgressPage = { progress: AcademyProgress[] };

export async function getAcademyProgress(): Promise<AcademyProgressPage> {
  return (await api.get(`/academy/progress`)).data as AcademyProgressPage;
}
export async function getAcademyLessonProgress(lessonId: string): Promise<AcademyProgress | null> {
  return (await api.get(`/academy/progress/${encodeURIComponent(lessonId)}`)).data.progress as AcademyProgress | null;
}
export async function setAcademyLessonProgress(lessonId: string, progress: number): Promise<AcademyProgress> {
  return (await api.post(`/academy/progress/${encodeURIComponent(lessonId)}`, { progress })).data.progress as AcademyProgress;
}
export async function completeAcademyLesson(lessonId: string): Promise<{ completed: boolean }> {
  return (await api.post(`/academy/complete/${encodeURIComponent(lessonId)}`)).data as { completed: boolean };
}

/**
 * MEDIA — secure upload (Phase 4).
 * Uploads a single file via multipart form data. Returns the public URL
 * and metadata for the uploaded file.
 */
export type MediaUploadResult = {
  url: string;
  mediaType: "image" | "video" | "audio";
  size: number;
  filename: string;
};

export async function uploadMedia(
  file: File,
  onProgress?: (percent: number) => void
): Promise<MediaUploadResult> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await api.post<MediaUploadResult>("/media/upload", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    onUploadProgress: (event) => {
      if (onProgress && event.total) {
        onProgress(Math.round((event.loaded * 100) / event.total));
      }
    },
  });
  return response.data as MediaUploadResult;
}

/**
 * CALLS — WebRTC signaling (Phase 6).
 * TURN credentials and LiveKit tokens require call membership authorization.
 */
export type TurnCredentials = {
  iceServers: Array<{ urls: string; username: string; credential: string }>;
  ttlSeconds: number;
  expiresAt: string;
};

export type LiveKitToken = {
  url: string;
  room: string;
  token: string;
  expiresAt: string;
};

export async function getTurnServer(conversationId: string): Promise<TurnCredentials> {
  return (await api.post(`/calls/turn`, { conversationId })).data as TurnCredentials;
}

export async function getLiveKitToken(conversationId: string): Promise<LiveKitToken> {
  return (await api.post(`/calls/livekit-token`, { conversationId })).data as LiveKitToken;
}

/**
 * ACCOUNT SETTINGS — privacy, deletion, search (Phase 3B).
 */
export type AccountPrivacy = { isAccountPrivate: boolean };

export async function getAccountPrivacy(): Promise<AccountPrivacy> {
  return (await api.get(`/account/privacy`)).data as AccountPrivacy;
}

export async function setAccountPrivacy(isAccountPrivate: boolean): Promise<AccountPrivacy> {
  return (await api.patch(`/account/privacy`, { isAccountPrivate })).data as AccountPrivacy;
}

export async function deleteAccount(): Promise<{ message: string }> {
  return (await api.delete(`/account/`)).data as { message: string };
}

/**
 * CROSS-DEVICE SETTINGS — persistent user preferences.
 * Appearance and notification toggles roam across devices via the backend
 * instead of living only in browser localStorage.
 */
export type UserSettings = Record<string, unknown>;

export async function getUserSettings(): Promise<UserSettings> {
  return (await api.get(`/account/settings`)).data.preferences as UserSettings;
}

export async function updateUserSettings(preferences: UserSettings): Promise<UserSettings> {
  return (await api.patch(`/account/settings`, { preferences })).data.preferences as UserSettings;
}

export type UserSearchResult = { id: number; username: string; firstName?: string; lastName?: string; avatar?: string | null; bio?: string | null; isAccountPrivate?: boolean };
export type UserSearchPage = { users: UserSearchResult[]; total: number; limit: number; offset: number };

export async function searchUsers(text: string, limit = 20, offset = 0): Promise<UserSearchPage> {
  const data = (await api.get(`/account/search/${encodeURIComponent(text)}`, { params: { limit, offset } })).data as Partial<UserSearchPage>;
  return {
    users: data.users ?? [],
    total: data.total ?? (data.users?.length ?? 0),
    limit: data.limit ?? limit,
    offset: data.offset ?? offset,
  };
}

export async function getUserSearch(text: string): Promise<UserSearchResult[]> {
  return (await searchUsers(text)).users;
}

export type PostSearchPage = { posts: ApiPost[]; limit: number; offset: number; total: number };

export async function searchPosts(query: string, limit = 20, offset = 0): Promise<PostSearchPage> {
  return (await api.get(`/posts/search/${encodeURIComponent(query)}`, { params: { limit, offset } })).data as PostSearchPage;
}

/**
 * Resolve a Supabase profile UUID (from directory search) to the legacy id the
 * follow API needs. The server returns only minimum identity and the viewer's
 * follow status; unavailable targets reject with the same 404.
 */
export type FollowTarget = { legacyUserId: number; username: string | null; isAccountPrivate: boolean; status: FollowStatus };
export async function resolveFollowTarget(supabaseUuid: string): Promise<FollowTarget> {
  return (await api.get(`/follow/resolve/${encodeURIComponent(supabaseUuid)}`)).data as FollowTarget;
}

/**
 * PUBLIC PROFILE — GET /account/:username.
 * Returns the target profile with privacy redaction applied server-side,
 * relationship flags for the authenticated viewer, and follower counts.
 */
export type PublicProfileUser = {
  id: number;
  username: string;
  firstName?: string;
  lastName?: string;
  avatar?: string | null;
  bio?: string | null;
  /** Legacy rows may serialize the flag as 1 / "1"; the server redacts either way. */
  isAccountPrivate?: boolean | 1 | "1";
  posts?: ApiPost[];
  followers?: unknown[];
  followings?: unknown[];
};
export type PublicProfile = {
  user: PublicProfileUser;
  requestSent: boolean;
  followStatus: boolean;
  followsMe: boolean;
  counts: { followers: number; following: number };
};

export async function getPublicProfile(username: string): Promise<PublicProfile> {
  return (await api.get(`/account/${encodeURIComponent(username)}`)).data as PublicProfile;
}
