import type { ConversationItem, LibraryBookmarkItem, MessageItem, SpaceItem, SpaceDocumentItem, UserPreferences } from '../types';

export type User = { uid: string; email: string; displayName: string; photoURL: string | null };
type AuthListener = (user: User | null) => void;
const listeners = new Set<AuthListener>();
let initialSession: Promise<User | null> | undefined;

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, { method, signal: AbortSignal.timeout(15000), credentials: 'same-origin', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Database request failed (${response.status}).`);
  return data as T;
}

export function onAuthStateChanged(listener: AuthListener) {
  listeners.add(listener);
  initialSession ||= api<User | null>('/api/auth/session').finally(() => { initialSession = undefined; });
  initialSession.then(user => { if (listeners.has(listener)) listener(user); }).catch(() => { if (listeners.has(listener)) listener(null); });
  return () => { listeners.delete(listener); };
}

const notify = (user: User | null) => { for (const listener of listeners) listener(user); };
export async function signInEmail(email: string, password: string) {
  const user = await api<User>('/api/auth/login', 'POST', { email, password });
  notify(user);
  return user;
}
export async function registerEmail(name: string, email: string, password: string) {
  const user = await api<User>('/api/auth/register', 'POST', { name, email, password });
  notify(user);
  return user;
}
export async function logoutUser() {
  await api('/api/auth/logout', 'POST');
  await api('/api/auth/session');
  notify(null);
}
export const generateId = (prefix: string) => `${prefix}_${Date.now()}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
export const ensureUserProfile = (_user: User) => api<UserPreferences>('/api/data/preferences');
export const updateUserPreferences = (_uid: string, updates: Partial<UserPreferences>) => api('/api/data/preferences', 'PUT', updates);

const path = (kind: string, id = '', parent = '') => `/api/data/${kind}${id ? `/${encodeURIComponent(id)}` : ''}${parent ? `?parent=${encodeURIComponent(parent)}` : ''}`;
const list = <T>(kind: string, parent = '') => api<T[]>(path(kind, '', parent));
const save = <T extends { id: string }>(kind: string, item: T, parent = '') => api(path(kind, item.id, parent), 'PUT', item);
const remove = (kind: string, id: string, parent = '') => api(path(kind, id, parent), 'DELETE');

export const loadUserConversations = (_uid: string) => list<ConversationItem>('conversations');
export const loadConversationMessages = async (_uid: string, convId: string) => (await list<MessageItem>('messages', convId)).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
export const upsertConversation = (_uid: string, conv: ConversationItem) => save('conversations', { ...conv, messages: [] });
export const deleteUserConversation = (_uid: string, convId: string) => remove('conversations', convId);
export const saveMessage = (_uid: string, convId: string, msg: MessageItem) => save('messages', msg, convId);
export async function loadUserSpaces(_uid: string) {
  const spaces = await list<SpaceItem>('spaces');
  return Promise.all(spaces.map(async space => ({ ...space, documents: await list<SpaceDocumentItem>('documents', space.id) })));
}
export const saveUserSpace = (_uid: string, space: SpaceItem) => save('spaces', { ...space, documents: [] });
export const deleteUserSpace = (_uid: string, spaceId: string) => remove('spaces', spaceId);
export const addSpaceDocument = (_uid: string, spaceId: string, doc: SpaceDocumentItem) => save('documents', doc, spaceId);
export const deleteSpaceDocument = (_uid: string, spaceId: string, docId: string) => remove('documents', docId, spaceId);
export const loadUserLibrary = (_uid: string) => list<LibraryBookmarkItem>('library');
export const saveLibraryBookmark = (_uid: string, item: LibraryBookmarkItem) => save('library', item);
export const removeLibraryBookmark = (_uid: string, bookmarkId: string) => remove('library', bookmarkId);
