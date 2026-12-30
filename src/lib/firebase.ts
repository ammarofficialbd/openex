import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  updateProfile,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  ConversationItem,
  LibraryBookmarkItem,
  MessageItem,
  SpaceItem,
  SpaceDocumentItem,
  UserPreferences,
} from '../types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{ providerId?: string | null; email?: string | null }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

export function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return sanitizeId(`${prefix}_${Date.now()}_${rand}`);
}

function toIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

// Auth wrappers
export async function signInWithGoogle() {
  const result = await signInWithPopup(auth, googleProvider);
  await ensureUserProfile(result.user);
  return result.user;
}

export async function signInEmail(email: string, password: string) {
  const result = await signInWithEmailAndPassword(auth, email, password);
  await ensureUserProfile(result.user);
  return result.user;
}

export async function registerEmail(name: string, email: string, password: string) {
  const result = await createUserWithEmailAndPassword(auth, email, password);
  if (name.trim()) {
    await updateProfile(result.user, { displayName: name.trim().slice(0, 100) });
  }
  await ensureUserProfile(result.user, name.trim());
  return result.user;
}

export async function logoutUser() {
  await signOut(auth);
}

export { onAuthStateChanged };
export type { User };

// User profile sync
export async function ensureUserProfile(
  user: User,
  overrideName?: string
): Promise<UserPreferences | null> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const displayName = (overrideName || user.displayName || user.email?.split('@')[0] || 'Explorer').slice(0, 100);
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email: (user.email || '').slice(0, 254),
        photoURL: (user.photoURL || '').slice(0, 1000),
        theme: 'light',
        defaultMode: 'quick',
        defaultModel: 'openex-core',
        plan: 'free',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        theme: 'light',
        defaultMode: 'quick',
        defaultModel: 'openex-core',
        plan: 'free',
      };
    }
    const data = snap.data();
    return {
      theme: (data.theme as UserPreferences['theme']) || 'light',
      defaultMode: (data.defaultMode as UserPreferences['defaultMode']) || 'quick',
      defaultModel: String(data.defaultModel || 'openex-core'),
      plan: data.plan === 'pro' ? 'pro' : 'free',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: Partial<{ displayName: string; theme: string; defaultMode: string; defaultModel: string }>
) {
  const path = `users/${uid}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) payload.displayName = updates.displayName.slice(0, 100);
    if (updates.theme !== undefined) payload.theme = updates.theme;
    if (updates.defaultMode !== undefined) payload.defaultMode = updates.defaultMode;
    if (updates.defaultModel !== undefined) payload.defaultModel = updates.defaultModel.slice(0, 64);
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// Conversations
export async function loadUserConversations(uid: string): Promise<ConversationItem[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Untitled exploration'),
        mode: (data.mode as ConversationItem['mode']) || 'quick',
        model: String(data.model || 'openex-core'),
        spaceId: String(data.spaceId || ''),
        pinned: Boolean(data.pinned),
        bookmarked: Boolean(data.bookmarked),
        messages: [],
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadConversationMessages(uid: string, convId: string): Promise<MessageItem[]> {
  const path = `users/${uid}/conversations/${convId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations', convId, 'messages'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        role: data.role === 'user' ? 'user' : 'assistant',
        content: String(data.content || ''),
        mode: (data.mode as MessageItem['mode']) || 'quick',
        model: String(data.model || 'openex-core'),
        sources: Array.isArray(data.sources) ? data.sources : [],
        followUps: Array.isArray(data.followUps) ? data.followUps : [],
        feedback: data.feedback === 'up' || data.feedback === 'down' ? data.feedback : 'none',
        createdAt: toIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertConversation(uid: string, conv: ConversationItem) {
  const convId = sanitizeId(conv.id);
  const path = `users/${uid}/conversations/${convId}`;
  try {
    const ref = doc(db, 'users', uid, 'conversations', convId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: convId,
        ownerId: uid,
        title: (conv.title || 'New exploration').slice(0, 200),
        mode: conv.mode,
        model: conv.model.slice(0, 64),
        spaceId: (conv.spaceId || '').slice(0, 128),
        pinned: Boolean(conv.pinned),
        bookmarked: Boolean(conv.bookmarked),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: (conv.title || 'New exploration').slice(0, 200),
        pinned: Boolean(conv.pinned),
        bookmarked: Boolean(conv.bookmarked),
        spaceId: (conv.spaceId || '').slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserConversation(uid: string, convId: string) {
  const id = sanitizeId(convId);
  const path = `users/${uid}/conversations/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'conversations', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveMessageToCloud(uid: string, convId: string, msg: MessageItem) {
  const cId = sanitizeId(convId);
  const mId = sanitizeId(msg.id);
  const path = `users/${uid}/conversations/${cId}/messages/${mId}`;
  try {
    const ref = doc(db, 'users', uid, 'conversations', cId, 'messages', mId);
    const cleanSources = (msg.sources || []).slice(0, 20).map((s) => ({
      id: String(s.id || '').slice(0, 64),
      title: String(s.title || '').slice(0, 200),
      url: String(s.url || '').slice(0, 600),
      domain: String(s.domain || '').slice(0, 120),
    }));
    const cleanFollowUps = (msg.followUps || []).slice(0, 8).map((f) => String(f).slice(0, 240));
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: mId,
        ownerId: uid,
        role: msg.role,
        content: (msg.content || '').slice(0, 59000),
        mode: msg.mode,
        model: msg.model.slice(0, 64),
        sources: cleanSources,
        followUps: cleanFollowUps,
        feedback: msg.feedback || 'none',
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        content: (msg.content || '').slice(0, 59000),
        sources: cleanSources,
        followUps: cleanFollowUps,
        feedback: msg.feedback || 'none',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Spaces
export async function loadUserSpaces(uid: string): Promise<SpaceItem[]> {
  const path = `users/${uid}/spaces`;
  try {
    const q = query(
      collection(db, 'users', uid, 'spaces'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    const spaces: SpaceItem[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      let documents: SpaceDocumentItem[] = [];
      try {
        const docsSnap = await getDocs(
          query(
            collection(db, 'users', uid, 'spaces', d.id, 'documents'),
            where('ownerId', '==', uid),
            limit(30)
          )
        );
        documents = docsSnap.docs.map((dd) => {
          const item = dd.data();
          return {
            id: dd.id,
            name: String(item.name || 'Document'),
            mimeType: String(item.mimeType || 'text/plain'),
            sizeBytes: Number(item.sizeBytes || 0),
            excerpt: String(item.excerpt || ''),
            createdAt: toIso(item.createdAt),
          };
        });
      } catch {
        documents = [];
      }
      spaces.push({
        id: d.id,
        name: String(data.name || 'Untitled Space'),
        description: String(data.description || ''),
        instructions: String(data.instructions || ''),
        shared: Boolean(data.shared),
        documents,
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
      });
    }
    return spaces;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserSpace(uid: string, space: SpaceItem) {
  const id = sanitizeId(space.id);
  const path = `users/${uid}/spaces/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'spaces', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        ownerId: uid,
        name: space.name.slice(0, 120),
        description: space.description.slice(0, 500),
        instructions: space.instructions.slice(0, 4000),
        shared: Boolean(space.shared),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: space.name.slice(0, 120),
        description: space.description.slice(0, 500),
        instructions: space.instructions.slice(0, 4000),
        shared: Boolean(space.shared),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserSpace(uid: string, spaceId: string) {
  const id = sanitizeId(spaceId);
  const path = `users/${uid}/spaces/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'spaces', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addSpaceDocumentToCloud(
  uid: string,
  spaceId: string,
  docItem: SpaceDocumentItem
) {
  const sId = sanitizeId(spaceId);
  const dId = sanitizeId(docItem.id);
  const path = `users/${uid}/spaces/${sId}/documents/${dId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'spaces', sId, 'documents', dId), {
      id: dId,
      ownerId: uid,
      name: docItem.name.slice(0, 160),
      mimeType: docItem.mimeType.slice(0, 100),
      sizeBytes: Math.min(Math.max(0, docItem.sizeBytes), 20000000),
      excerpt: docItem.excerpt.slice(0, 19500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSpaceDocumentFromCloud(uid: string, spaceId: string, docId: string) {
  const path = `users/${uid}/spaces/${sanitizeId(spaceId)}/documents/${sanitizeId(docId)}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'spaces', sanitizeId(spaceId), 'documents', sanitizeId(docId)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Library bookmarks
export async function loadUserLibrary(uid: string): Promise<LibraryBookmarkItem[]> {
  const path = `users/${uid}/library`;
  try {
    const q = query(
      collection(db, 'users', uid, 'library'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        kind: data.kind === 'article' ? 'article' : 'conversation',
        refId: String(data.refId || ''),
        title: String(data.title || ''),
        summary: String(data.summary || ''),
        category: String(data.category || 'Saved'),
        createdAt: toIso(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveLibraryBookmark(uid: string, item: LibraryBookmarkItem) {
  const id = sanitizeId(item.id);
  const path = `users/${uid}/library/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'library', id), {
      id,
      ownerId: uid,
      kind: item.kind,
      refId: item.refId.slice(0, 128),
      title: item.title.slice(0, 220),
      summary: item.summary.slice(0, 800),
      category: item.category.slice(0, 60),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeLibraryBookmark(uid: string, bookmarkId: string) {
  const id = sanitizeId(bookmarkId);
  const path = `users/${uid}/library/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'library', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
