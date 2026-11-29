import { useCallback, useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { auth, FIREBASE_PROJECT_ID } from '../lib/firebase';
import {
  addChatMessage,
  deleteChatMessage,
  DomainError,
  restoreChatMessages,
  subscribeChatMessages,
} from '../lib/firestoreMessRepository';
import type { ChatMessage, ChatWsEvent, Member } from '../types/mess';
import { isTokenProjectMismatch } from '../utils/authToken';
import { mergeChatMessageIdempotent } from '../utils/messCalculations';

interface UseMessChatResult {
  messages: ChatMessage[];
  onlineMemberIds: string[];
  typingMembers: Array<{ memberId: string; name: string }>;
  loadingChat: boolean;
  chatError: string | null;
  unreadCount: number;
  clearUnread: () => void;
  sendMessage: (input: { body: string; imageUrl?: string; replyToMessageId?: string }) => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  restoreBackupMessages: (
    backupMessages: ChatMessage[],
  ) => Promise<{ restoredCount: number; skippedCount: number }>;
  sendTyping: (isTyping: boolean) => void;
}

function formatChatError(err: unknown, fallback: string): string {
  if (err instanceof DomainError) return err.message;
  if (err instanceof Error) {
    if (err.message.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        if (parsed?.error) {
          if (
            parsed.error.includes('permission-denied') ||
            parsed.error.toLowerCase().includes('insufficient permissions')
          ) {
            return 'Unable to access chat right now. Verify your account permissions and try again.';
          }
          return parsed.error;
        }
      } catch {
        // Fallback below
      }
    }
    return err.message || fallback;
  }
  return fallback;
}

export function useMessChat(
  messId: string | undefined,
  uid: string | undefined,
  activeMember: Member | undefined,
  members: Member[] | undefined,
  isChatTabOpen: boolean,
): UseMessChatResult {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [onlineMemberIds, setOnlineMemberIds] = useState<string[]>([]);
  const [typingMap, setTypingMap] = useState<Record<string, { name: string; expiresAt: number }>>({});
  const [loadingChat, setLoadingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const isChatTabOpenRef = useRef(isChatTabOpen);
  const activeMemberRef = useRef(activeMember);
  const membersRef = useRef(members ?? []);
  const messagesRef = useRef<ChatMessage[]>([]);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const initialSnapshotDoneRef = useRef(false);

  useEffect(() => {
    isChatTabOpenRef.current = isChatTabOpen;
    if (isChatTabOpen) {
      setUnreadCount(0);
    }
  }, [isChatTabOpen]);

  useEffect(() => {
    activeMemberRef.current = activeMember;
  }, [activeMember]);

  useEffect(() => {
    membersRef.current = members ?? [];
  }, [members]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const clearUnread = useCallback(() => {
    setUnreadCount(0);
  }, []);

  // Real-time Firestore group chat subscription
  useEffect(() => {
    if (!messId || !uid) {
      setMessages([]);
      setChatError(null);
      setLoadingChat(false);
      setUnreadCount(0);
      knownIdsRef.current = new Set();
      initialSnapshotDoneRef.current = false;
      return;
    }

    setLoadingChat(true);
    setChatError(null);
    knownIdsRef.current = new Set();
    initialSnapshotDoneRef.current = false;

    const unsubscribe = subscribeChatMessages(
      messId,
      uid,
      (nextMessages) => {
        setMessages(nextMessages);
        setLoadingChat(false);
        setChatError(null);

        if (!initialSnapshotDoneRef.current) {
          knownIdsRef.current = new Set(nextMessages.map((m) => m.id));
          initialSnapshotDoneRef.current = true;
          return;
        }

        const myMemberId = activeMemberRef.current?.id;
        let incomingUnread = 0;
        const newlySeenSenders = new Set<string>();

        for (const msg of nextMessages) {
          if (!knownIdsRef.current.has(msg.id)) {
            knownIdsRef.current.add(msg.id);
            newlySeenSenders.add(msg.senderMemberId);
            if (!isChatTabOpenRef.current && msg.senderMemberId !== myMemberId) {
              incomingUnread += 1;
            }
          }
        }

        if (incomingUnread > 0) {
          setUnreadCount((count) => count + incomingUnread);
        }

        if (newlySeenSenders.size > 0) {
          setTypingMap((prev) => {
            let changed = false;
            const copy = { ...prev };
            for (const senderId of newlySeenSenders) {
              if (copy[senderId]) {
                delete copy[senderId];
                changed = true;
              }
            }
            return changed ? copy : prev;
          });
        }
      },
      (err) => {
        setLoadingChat(false);
        setChatError(formatChatError(err, 'Unable to load mess chat.'));
      },
    );

    return () => {
      unsubscribe();
    };
  }, [messId, uid]);

  // Ephemeral WebSocket for live presence & typing indicators
  const activeMemberId = activeMember?.id;
  const activeMemberName = activeMember?.name ?? 'Housemate';

  useEffect(() => {
    if (!messId || !uid || !activeMemberId) {
      setOnlineMemberIds([]);
      setTypingMap({});
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    const connectWebSocket = async () => {
      if (cancelled) return;
      const user = auth.currentUser;
      if (!user) return;

      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        if (isTokenProjectMismatch(token, FIREBASE_PROJECT_ID)) {
          await signOut(auth).catch(() => undefined);
          return;
        }

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}/ws/chat?messId=${encodeURIComponent(
          messId,
        )}&memberId=${encodeURIComponent(activeMemberId)}&name=${encodeURIComponent(
          activeMemberName,
        )}&token=${encodeURIComponent(token)}`;

        const socket = new WebSocket(wsUrl);
        wsRef.current = socket;

        socket.onopen = () => {
          reconnectAttempt = 0;
        };

        socket.onmessage = (event) => {
          try {
            const payload = JSON.parse(String(event.data)) as ChatWsEvent;
            if (payload.type === 'chat:presence') {
              setOnlineMemberIds(payload.onlineMemberIds);
            } else if (payload.type === 'chat:typing') {
              setTypingMap((prev) => {
                const next = { ...prev };
                if (payload.isTyping && payload.memberId !== activeMemberRef.current?.id) {
                  next[payload.memberId] = {
                    name: payload.name,
                    expiresAt: Date.now() + 4000,
                  };
                } else {
                  delete next[payload.memberId];
                }
                return next;
              });
            }
          } catch {
            // Ignore malformed WS payloads
          }
        };

        socket.onclose = (event) => {
          if (wsRef.current === socket) {
            wsRef.current = null;
          }
          if (event.code === 4401 && event.reason === 'Project mismatch') {
            void signOut(auth).catch(() => undefined);
            return;
          }
          if (!cancelled) {
            const delayMs = Math.min(12_000, 1500 * Math.pow(1.6, reconnectAttempt));
            reconnectAttempt += 1;
            reconnectTimer = window.setTimeout(() => {
              void connectWebSocket();
            }, delayMs);
          }
        };
      } catch {
        if (!cancelled) {
          reconnectTimer = window.setTimeout(() => {
            void connectWebSocket();
          }, 4000);
        }
      }
    };

    void connectWebSocket();

    const typingSweep = window.setInterval(() => {
      const now = Date.now();
      setTypingMap((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [id, info] of Object.entries(prev)) {
          if (info.expiresAt > now) {
            next[id] = info;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1500);

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(typingSweep);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [messId, uid, activeMemberId, activeMemberName]);

  const sendTyping = useCallback((isTyping: boolean) => {
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'chat:typing', isTyping }));
    }
  }, []);

  const sendMessage = useCallback(
    async (input: { body: string; imageUrl?: string; replyToMessageId?: string }) => {
      if (!messId || !uid || !activeMemberRef.current) {
        throw new Error('Select a mess first.');
      }
      setChatError(null);
      try {
        const created = await addChatMessage(messId, uid, activeMemberRef.current.id, input);
        knownIdsRef.current.add(created.id);
        setMessages((prev) => mergeChatMessageIdempotent(prev, created));
        sendTyping(false);
      } catch (err) {
        const msg = formatChatError(err, 'Failed to send message.');
        setChatError(msg);
        throw new Error(msg);
      }
    },
    [messId, uid, sendTyping],
  );

  const deleteMessage = useCallback(
    async (messageId: string) => {
      if (!messId || !activeMemberRef.current) return;
      const target = messagesRef.current.find((m) => m.id === messageId);
      if (!target) return;
      setChatError(null);
      try {
        await deleteChatMessage(messId, activeMemberRef.current, target);
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      } catch (err) {
        setChatError(formatChatError(err, 'Failed to delete message.'));
      }
    },
    [messId],
  );

  const restoreBackupMessages = useCallback(
    async (backupMessages: ChatMessage[]) => {
      if (!messId || !uid || !activeMemberRef.current) {
        throw new Error('Select a mess first.');
      }
      setChatError(null);
      try {
        const validMemberIds = new Set(membersRef.current.map((m) => m.id));
        const res = await restoreChatMessages(
          messId,
          uid,
          activeMemberRef.current,
          messagesRef.current,
          validMemberIds,
          backupMessages,
        );
        return res;
      } catch (err) {
        const msg = formatChatError(err, 'Failed to restore chat backup.');
        setChatError(msg);
        throw new Error(msg);
      }
    },
    [messId, uid],
  );

  const typingMembers = Object.entries(typingMap).map(([memberId, info]) => ({
    memberId,
    name: info.name,
  }));

  return {
    messages,
    onlineMemberIds,
    typingMembers,
    loadingChat,
    chatError,
    unreadCount,
    clearUnread,
    sendMessage,
    deleteMessage,
    restoreBackupMessages,
    sendTyping,
  };
}
