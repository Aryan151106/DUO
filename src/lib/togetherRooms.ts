import { useNow } from './useNow';
import { useScopeChange } from './useScopeChange';
import { useEffect, useRef, useState, useCallback } from 'react';
import {
  doc,
  setDoc,
  updateDoc,
  arrayUnion,
  arrayRemove,
  onSnapshot,
  serverTimestamp,
  collection,
  query,
  where,
  limit,
  getDocs,
} from 'firebase/firestore';

import { io, Socket } from 'socket.io-client';
import { db, auth } from './firebase';
import { useAuthStore } from './store';
import { duoBroadcast } from './supabase';
import { getSocketServerUrl } from './socketConfig';

export type RoomType = 'study' | 'movie';
export type RoomStatus = 'waiting' | 'active' | 'ended';

export interface StudyTimerState {
  mode: 'focus' | 'break';
  durationSeconds: number;
  startedAt: any | null;
  pausedRemainingSeconds: number | null;
}

export interface MovieRoomState {
  screenShareOwnerUid: string | null;
  title?: string;
}

export interface TogetherRoom {
  roomId: string;
  type: RoomType;
  status: RoomStatus;
  hostUid: string;
  memberUids: string[];
  coupleId: string;
  roomName?: string;
  serverUrl?: string;
  dailyRoomName?: string;
  dailyRoomUrl?: string;
  createdAt: any;
  endedAt: any | null;
  revision: number;
  study: StudyTimerState | null;
  movie: MovieRoomState | null;
}

export interface RoomParticipant {
  uid: string;
  displayName: string;
  role: 'host' | 'participant';
  joinedAt?: any;
  lastSeenAt?: any;
}

export interface RoomReaction {
  id: string;
  uid: string;
  emoji: string;
  timestamp: number;
}

export interface RoomMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt: number;
}

// Re-export Socket configuration helper
export { getSocketServerUrl } from './socketConfig';

// ─── LiveKit Cloud Token & Room Operations ────────────────────────

export async function requestLiveKitToken(roomId: string, coupleId: string): Promise<{
  token: string;
  serverUrl: string;
  roomName: string;
  identity: string;
  displayName: string;
  isHost: boolean;
}> {
  const socketUrl = getSocketServerUrl();
  if (!socketUrl) {
    throw new Error('LiveKit backend server URL is not configured. Please configure your server URL in Settings.');
  }

  if (!auth.currentUser) {
    throw new Error('You must be signed in to request a LiveKit media token.');
  }

  const idToken = await auth.currentUser.getIdToken();
  const res = await fetch(`${socketUrl}/api/livekit/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ roomId, coupleId }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Failed to obtain LiveKit media token (HTTP ${res.status}).`);
  }

  const data = await res.json();
  if (!data.token) {
    throw new Error('LiveKit server did not return a valid media token.');
  }

  return data;
}

export async function createTogetherRoom(
  type: RoomType,
  initialTitle?: string
): Promise<{ roomId: string; roomName: string; serverUrl: string; token: string }> {
  const isDemo = useAuthStore.getState().isDemoMode || !auth.currentUser;
  const couple = useAuthStore.getState().couple;

  if (isDemo || !couple?.id || couple.id.startsWith('demo')) {
    const demoRoomId = `demo-${type}-${Date.now()}`;
    if (duoBroadcast) {
      duoBroadcast.postMessage({
        type: 'TOGETHER_ROOM_CREATED',
        payload: { roomId: demoRoomId, type },
      });
    }

    return {
      roomId: demoRoomId,
      roomName: demoRoomId,
      serverUrl: 'wss://av-space-cgq1lsbg.livekit.cloud',
      token: 'demo-local-token',
    };
  }

  const socketUrl = getSocketServerUrl();
  if (!socketUrl) {
    throw new Error('LiveKit server URL is not configured. Please set your server URL in Settings to start a room.');
  }

  if (!auth.currentUser) {
    throw new Error('You must be signed in to create a together room.');
  }

  const authState = useAuthStore.getState();
  const coupleId = couple?.id || 'couple-duo';
  const partnerId = authState.partnerUser?.id || null;
  const displayName = authState.currentUser?.displayName || auth.currentUser.displayName || 'Partner';
  const deterministicRoomId = `${type}-${coupleId}`.toLowerCase();

  // 1. Check if an active room of this type already exists for this couple
  try {
    const existingQ = query(
      collection(db, 'togetherRooms'),
      where('coupleId', '==', coupleId),
      limit(10)
    );
    const existingSnap = await getDocs(existingQ);
    const existingRoom = existingSnap.docs
      .map((d) => ({ roomId: d.id, ...d.data() } as TogetherRoom))
      .find((r) => r.type === type && (r.status === 'waiting' || r.status === 'active'));

    if (existingRoom) {
      console.log('[TogetherRooms] Active room already exists for couple, joining instead of creating duplicate:', existingRoom.roomId);
      const joined = await joinTogetherRoom(existingRoom.roomId);
      return {
        roomId: joined.roomId,
        roomName: joined.roomName,
        serverUrl: joined.serverUrl,
        token: joined.token,
      };
    }
  } catch (checkErr) {
    console.warn('[TogetherRooms] Existing room check notice:', checkErr);
  }

  // 2. Request LiveKit token & create authoritative room
  const idToken = await auth.currentUser.getIdToken();
  let data: any = null;
  try {
    const res = await fetch(`${socketUrl}/api/livekit/create-room`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        type,
        initialTitle,
        coupleId,
        displayName,
        roomId: deterministicRoomId,
      }),
    });

    if (res.ok) {
      data = await res.json();
    } else {
      const errBody = await res.json().catch(() => ({}));
      console.warn(`[TogetherRooms] LiveKit server create-room responded with HTTP ${res.status}:`, errBody.error || 'using direct WebRTC/P2P sync');
    }
  } catch (netErr: any) {
    console.warn('[TogetherRooms] LiveKit server create-room network notice:', netErr?.message || netErr);
  }

  const roomId = data?.roomId || deterministicRoomId;
  const roomName = data?.roomName || deterministicRoomId;
  const serverUrl = data?.serverUrl || 'wss://av-space-cgq1lsbg.livekit.cloud';
  const token = data?.token || '';

  // 3. Ensure durable Firestore room document exists under authorized client credentials
  try {
    const roomRef = doc(db, 'togetherRooms', roomId);
    await setDoc(roomRef, {
      roomId,
      type,
      status: 'waiting',
      hostUid: auth.currentUser.uid,
      hostName: displayName,
      memberUids: [auth.currentUser.uid, ...(partnerId ? [partnerId] : [])],
      coupleId,
      roomName,
      serverUrl,
      createdAt: serverTimestamp(),
      createdMs: Date.now(),
      endedAt: null,
      revision: 1,
      study: type === 'study' ? {
        mode: 'focus',
        durationSeconds: 25 * 60,
        startedAt: null,
        pausedRemainingSeconds: 25 * 60,
      } : null,
      movie: type === 'movie' ? {
        screenShareOwnerUid: null,
        title: initialTitle || 'Movie Night 🍿',
      } : null,
    }, { merge: true });
  } catch (fsErr) {
    console.warn('[TogetherRooms] Client setDoc togetherRooms notice:', fsErr);
  }

  return {
    roomId,
    roomName,
    serverUrl,
    token,
  };
}

export async function joinTogetherRoom(
  roomId: string
): Promise<{ roomId: string; roomName: string; serverUrl: string; token: string; type: RoomType }> {
  const isDemo = useAuthStore.getState().isDemoMode || !auth.currentUser;

  if (isDemo || roomId.startsWith('demo')) {
    return {
      roomId,
      roomName: roomId,
      serverUrl: 'wss://av-space-cgq1lsbg.livekit.cloud',
      token: 'demo-local-token',
      type: roomId.includes('movie') ? 'movie' : 'study',
    };
  }

  const socketUrl = getSocketServerUrl();
  if (!socketUrl) {
    throw new Error('LiveKit server URL is not configured. Please set your server URL in Settings.');
  }

  if (!auth.currentUser) {
    throw new Error('You must be signed in to join a together room.');
  }

  const authState = useAuthStore.getState();
  const couple = authState.couple;
  const coupleId = couple?.id || 'couple-duo';
  const displayName = authState.currentUser?.displayName || auth.currentUser.displayName || 'Partner';
  const idToken = await auth.currentUser.getIdToken();

  let data: any = null;
  try {
    const res = await fetch(`${socketUrl}/api/livekit/join-room`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        roomId,
        coupleId,
        displayName,
      }),
    });

    if (res.ok) {
      data = await res.json();
    } else {
      console.warn(`[TogetherRooms] LiveKit server join-room responded with HTTP ${res.status}`);
    }
  } catch (netErr: any) {
    console.warn('[TogetherRooms] LiveKit server join-room network notice:', netErr?.message || netErr);
  }

  // Update Firestore room status to active and register participant
  try {
    await updateDoc(doc(db, 'togetherRooms', roomId), {
      status: 'active',
      memberUids: arrayUnion(auth.currentUser.uid),
      lastActiveAt: serverTimestamp(),
    });
  } catch (fsErr) {
    console.warn('[TogetherRooms] Client updateDoc togetherRooms notice:', fsErr);
  }

  return {
    roomId: data?.roomId || roomId,
    roomName: data?.roomName || roomId,
    serverUrl: data?.serverUrl || 'wss://av-space-cgq1lsbg.livekit.cloud',
    token: data?.token || '',
    type: data?.type || 'study',
  };
}

export async function leaveTogetherRoom(roomId: string): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  const isDemo = useAuthStore.getState().isDemoMode || !currentUid;
  if (isDemo || !roomId || roomId.startsWith('demo') || !currentUid) return;

  try {
    await updateDoc(doc(db, 'togetherRooms', roomId), {
      memberUids: arrayRemove(currentUid),
      lastActiveAt: serverTimestamp(),
    });
  } catch (fsErr) {
    console.warn('[TogetherRooms] Client leaveTogetherRoom notice:', fsErr);
  }
}

export async function endTogetherRoom(roomId: string): Promise<void> {
  const isDemo = useAuthStore.getState().isDemoMode || !auth.currentUser;

  if (isDemo || roomId.startsWith('demo')) {
    if (duoBroadcast) {
      duoBroadcast.postMessage({
        type: 'TOGETHER_ROOM_ENDED',
        payload: { roomId },
      });
    }
    return;
  }

  // 1. Direct authoritative client update ensures immediate local & partner listener updates
  try {
    await updateDoc(doc(db, 'togetherRooms', roomId), {
      status: 'ended',
      endedAt: serverTimestamp(),
      endedBy: auth.currentUser?.uid || null,
    });
  } catch (err) {
    console.warn('[TogetherRooms] endTogetherRoom Firestore update error:', err);
  }

  // 2. Notify backend server to tear down LiveKit room session
  const socketUrl = getSocketServerUrl();
  if (socketUrl && auth.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      await fetch(`${socketUrl}/api/livekit/end-room`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ roomId }),
      });
    } catch (serverErr) {
      console.warn('[TogetherRooms] Server end-room notice:', serverErr);
    }
  }
}


// ─── Phase 1 & 5: Durable Firestore Room Document Hook ───────────────

export function useTogetherRoomDoc(roomId: string | null): {
  room: TogetherRoom | null;
  loading: boolean;
} {
  const [room, setRoom] = useState<TogetherRoom | null>(null);
  const [loading, setLoading] = useState(!(!roomId || roomId.startsWith('demo')));

  if (useScopeChange(roomId)) {
    setRoom(null);
    setLoading(!(!roomId || roomId.startsWith('demo')));
  }

  useEffect(() => {
    if (!roomId || roomId.startsWith('demo')) return;

    const unsub = onSnapshot(
      doc(db, 'togetherRooms', roomId),
      (snap) => {
        if (snap.exists()) {
          setRoom({ roomId: snap.id, ...snap.data() } as TogetherRoom);
        } else {
          setRoom(null);
        }
        setLoading(false);
      },
      (error) => {
        console.warn('[TogetherRooms] Room doc listener error:', error);
        setLoading(false);
      }
    );

    return () => unsub();
  }, [roomId]);

  return { room, loading };
}

// ─── Active Together Room for Current Couple Space ────────────────────

export function useActiveTogetherRoom(coupleId: string | null, type: RoomType): TogetherRoom | null {
  const [activeRoom, setActiveRoom] = useState<TogetherRoom | null>(null);

  if (useScopeChange(JSON.stringify([coupleId, type]))) {
    setActiveRoom(null);
  }

  useEffect(() => {
    if (!coupleId || coupleId.startsWith('demo')) return;

    // Query on single indexed field 'coupleId' to guarantee no missing composite index error
    const q = query(
      collection(db, 'togetherRooms'),
      where('coupleId', '==', coupleId),
      limit(10)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const found = snap.docs
          .map((d) => ({ roomId: d.id, ...d.data() } as TogetherRoom))
          .find((r) => {
            if (r.type !== type) return false;
            if (r.status !== 'waiting' && r.status !== 'active') return false;
            const createdMs = typeof (r as any).createdMs === 'number'
              ? (r as any).createdMs
              : typeof r.createdAt === 'number'
              ? r.createdAt
              : (r.createdAt as any)?.toMillis
              ? (r.createdAt as any).toMillis()
              : (r.createdAt as any)?.seconds
              ? (r.createdAt as any).seconds * 1000
              : 0;
            const isStale = createdMs > 0 && (now - createdMs > 6 * 60 * 60 * 1000);
            return !isStale;
          });
        setActiveRoom(found || null);
      },
      (err) => {
        console.warn('[TogetherRooms] useActiveTogetherRoom query notice:', err);
      }
    );

    return () => unsub();
  }, [coupleId, type]);

  return activeRoom;
}

export function useAnyActiveTogetherRoom(coupleId: string | null): TogetherRoom | null {
  const [activeRoom, setActiveRoom] = useState<TogetherRoom | null>(null);

  if (useScopeChange(coupleId)) {
    setActiveRoom(null);
  }

  useEffect(() => {
    if (!coupleId || coupleId.startsWith('demo')) return;

    const q = query(
      collection(db, 'togetherRooms'),
      where('coupleId', '==', coupleId),
      limit(10)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const now = Date.now();
        const found = snap.docs
          .map((d) => ({ roomId: d.id, ...d.data() } as TogetherRoom))
          .find((r) => {
            if (r.status !== 'waiting' && r.status !== 'active') return false;
            const createdMs = typeof (r as any).createdMs === 'number'
              ? (r as any).createdMs
              : typeof r.createdAt === 'number'
              ? r.createdAt
              : (r.createdAt as any)?.toMillis
              ? (r.createdAt as any).toMillis()
              : (r.createdAt as any)?.seconds
              ? (r.createdAt as any).seconds * 1000
              : 0;
            const isStale = createdMs > 0 && (now - createdMs > 6 * 60 * 60 * 1000);
            return !isStale;
          });
        setActiveRoom(found || null);
      },
      (err) => {
        console.warn('[TogetherRooms] useAnyActiveTogetherRoom notice:', err);
      }
    );

    return () => unsub();
  }, [coupleId]);

  return activeRoom;
}

// ─── Phase 3, 4, 6, 7: Socket.IO Live Room Coordination Hook ──────────

export function useTogetherRoomSocket(
  roomId: string | null,
  initialRoom?: TogetherRoom | null
) {
  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);

  // Live state overrides from Socket.IO events
  const [studyState, setStudyState] = useState<StudyTimerState | null>(
    initialRoom?.study || null
  );
  const [shareOwnerUid, setShareOwnerUid] = useState<string | null>(
    initialRoom?.movie?.screenShareOwnerUid || null
  );
  const [partnerPresent, setPartnerPresent] = useState(false);
  const [recentReactions, setRecentReactions] = useState<RoomReaction[]>([]);
  const [messages, setMessages] = useState<RoomMessage[]>([]);

  // Accept a new room snapshot only when its revision advances.
  const changedRoom = useScopeChange(roomId);
  const [revision, setRevision] = useState(initialRoom?.revision);
  if (changedRoom || (initialRoom && (revision == null || initialRoom.revision > revision))) {
    setRevision(initialRoom?.revision);
    setStudyState(initialRoom?.study ?? null);
    setShareOwnerUid(initialRoom?.movie?.screenShareOwnerUid ?? null);
    if (changedRoom) {
      setRecentReactions([]);
      setMessages([]);
      setPartnerPresent(false);
    }
  }

  // Connect to Socket.IO Server
  useEffect(() => {
    if (!roomId) return;

    let isMounted = true;
    const serverUrl = getSocketServerUrl();
    if (!serverUrl) {
      console.info('[SocketIO] No socket server URL configured; relying on Firestore state.');
      return;
    }

    const currentUid = auth.currentUser?.uid || useAuthStore.getState().currentUser.id || 'guest';

    const socketInstance = io(serverUrl, {
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000,
      auth: async (callback) => {
        try {
          let token = '';
          if (auth.currentUser) {
            token = await auth.currentUser.getIdToken();
          } else {
            token = `demo-token-${currentUid}`;
          }
          callback({ token });
        } catch (e) {
          console.warn('[SocketIO] Error getting auth token:', e);
          callback({ token: `demo-token-${currentUid}` });
        }
      },
    });

    socketRef.current = socketInstance;

    socketInstance.on('connect', () => {
      if (!isMounted) return;
      setIsConnected(true);
      setIsReconnecting(false);

      // Emit room:join with acknowledgment
      socketInstance.emit('room:join', { roomId }, (res: any) => {
        if (!isMounted) return;
        if (res?.success && res.liveState) {
          if (res.liveState.study) {
            setStudyState(res.liveState.study);
          }
          if (res.liveState.movie) {
            setShareOwnerUid(res.liveState.movie.screenShareOwnerUid);
          }
        }
      });
    });

    socketInstance.on('reconnect_attempt', () => {
      if (isMounted) setIsReconnecting(true);
    });

    socketInstance.on('disconnect', (reason) => {
      if (!isMounted) return;
      setIsConnected(false);
      if (reason === 'io server disconnect') {
        socketInstance.connect();
      }
    });

    socketInstance.on('connect_error', (err) => {
      if (!isMounted) return;
      setIsConnected(false);
      console.warn('[SocketIO] Connection notice:', err.message);
    });

    // ─── Room Events ──────────────────────────────────────────────
    socketInstance.on('room:participant-joined', (data) => {
      if (!isMounted) return;
      if (data.uid !== currentUid) {
        setPartnerPresent(true);
      }
    });

    socketInstance.on('room:participant-left', (data) => {
      if (!isMounted) return;
      if (data.uid !== currentUid) {
        setPartnerPresent(false);
      }
    });

    socketInstance.on('study:timer-state', (data) => {
      if (!isMounted) return;
      if (data?.study) {
        setStudyState(data.study);
      }
    });

    socketInstance.on('movie:share-state', (data) => {
      if (!isMounted) return;
      setShareOwnerUid(data?.screenShareOwnerUid || null);
    });

    socketInstance.on('room:reaction', (reaction: RoomReaction) => {
      if (!isMounted) return;
      setRecentReactions((prev) => [...prev.slice(-10), reaction]);
    });

    socketInstance.on('room:message', (msg: RoomMessage) => {
      if (!isMounted) return;
      setMessages((prev) => [...prev.slice(-50), msg]);
    });

    socketInstance.connect();

    return () => {
      isMounted = false;
      socketInstance.emit('room:leave', { roomId });
      socketInstance.disconnect();
      socketRef.current = null;
    };
  }, [roomId]);

  // ─── Local Countdown Calculation (Phase 6) ────────────────────────
  const clock = useNow();
  const isTimerRunning = Boolean(studyState?.startedAt);
  const started = studyState?.startedAt;
  const startMs = typeof started === 'number' ? started : started?.toMillis?.() ?? started?.seconds * 1000;
  const duration = studyState?.durationSeconds ?? 1500;
  const secondsRemaining = isTimerRunning && Number.isFinite(startMs)
    ? Math.max(0, duration - Math.max(0, Math.floor((clock.getTime() - startMs) / 1000)))
    : studyState?.pausedRemainingSeconds ?? duration;

  // ─── Room Control Methods ─────────────────────────────────────────

  const sendTimerCommand = useCallback(
    (action: 'start' | 'pause' | 'resume' | 'reset' | 'switch-mode', mode?: 'focus' | 'break', durationSeconds?: number) => {
      if (!roomId) return;
      if (socketRef.current?.connected) {
        socketRef.current.emit(
          'study:timer-command',
          { roomId, action, mode, durationSeconds },
          (res: any) => {
            if (res?.study) {
              setStudyState(res.study);
            }
          }
        );
      } else {
        // Fallback: update local state & broadcast channel if socket is offline
        const nowMs = Date.now();
        const curDur = durationSeconds || (mode === 'break' ? 5 * 60 : 25 * 60);
        let fallbackStudy: StudyTimerState;

        if (action === 'start' || action === 'resume') {
          fallbackStudy = {
            mode: mode || studyState?.mode || 'focus',
            durationSeconds: curDur,
            startedAt: nowMs,
            pausedRemainingSeconds: null,
          };
        } else if (action === 'pause') {
          fallbackStudy = {
            mode: mode || studyState?.mode || 'focus',
            durationSeconds: curDur,
            startedAt: null,
            pausedRemainingSeconds: secondsRemaining,
          };
        } else {
          fallbackStudy = {
            mode: mode || studyState?.mode || 'focus',
            durationSeconds: curDur,
            startedAt: null,
            pausedRemainingSeconds: curDur,
          };
        }

        setStudyState(fallbackStudy);

        if (duoBroadcast) {
          duoBroadcast.postMessage({
            type: 'STUDY_TIMER_STATE',
            payload: { study: fallbackStudy, roomId },
          });
        }
      }
    },
    [roomId, secondsRemaining, studyState?.mode]
  );

  const claimScreenShare = useCallback(async (): Promise<boolean> => {
    if (!roomId) return false;
    const uid = auth.currentUser?.uid || useAuthStore.getState().currentUser.id;

    if (socketRef.current?.connected) {
      return new Promise((resolve) => {
        socketRef.current?.emit('movie:share-claim', { roomId }, (res: any) => {
          if (res?.success) {
            setShareOwnerUid(uid);
            resolve(true);
          } else {
            resolve(false);
          }
        });
      });
    } else {
      // Local / demo fallback
      setShareOwnerUid(uid);
      return true;
    }
  }, [roomId]);

  const releaseScreenShare = useCallback(async (): Promise<void> => {
    if (!roomId) return;
    if (socketRef.current?.connected) {
      socketRef.current.emit('movie:share-release', { roomId });
    }
    setShareOwnerUid(null);
  }, [roomId]);

  const sendReaction = useCallback(
    (emoji: string) => {
      if (!roomId || !emoji) return;
      const uid = auth.currentUser?.uid || useAuthStore.getState().currentUser.id;
      const reaction: RoomReaction = {
        id: `rx-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        uid,
        emoji,
        timestamp: Date.now(),
      };

      setRecentReactions((prev) => [...prev.slice(-10), reaction]);

      if (socketRef.current?.connected) {
        socketRef.current.emit('room:reaction', { roomId, emoji });
      } else if (duoBroadcast) {
        duoBroadcast.postMessage({
          type: 'ROOM_REACTION',
          payload: { roomId, reaction },
        });
      }
    },
    [roomId]
  );

  const sendRoomMessage = useCallback(
    (text: string) => {
      if (!roomId || !text.trim()) return;
      const user = useAuthStore.getState().currentUser;
      const msg: RoomMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        senderId: user.id,
        senderName: user.displayName || 'Me',
        text: text.trim(),
        createdAt: Date.now(),
      };

      setMessages((prev) => [...prev.slice(-50), msg]);

      if (socketRef.current?.connected) {
        socketRef.current.emit('room:message', {
          roomId,
          text: text.trim(),
          senderName: user.displayName,
        });
      }
    },
    [roomId]
  );

  return {
    isConnected,
    isReconnecting,
    studyState,
    shareOwnerUid,
    partnerPresent,
    secondsRemaining,
    isTimerRunning,
    recentReactions,
    messages,
    sendTimerCommand,
    claimScreenShare,
    releaseScreenShare,
    sendReaction,
    sendRoomMessage,
  };
}
