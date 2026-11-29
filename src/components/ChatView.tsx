import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  Camera,
  CheckCheck,
  Cloud,
  MessageCircle,
  Reply,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { getWorkspaceAccessToken } from '../lib/firebase';
import { getAutoLocalBackupEnabled, saveBackupToPhoneVault } from '../lib/localChatBackup';
import type { ChatMessage, Member, MessState } from '../types/mess';
import type { FullAppBackupPayload } from '../utils/fullAppBackup';
import { resizeImageFileToDataUrl } from '../utils/imageResize';
import {
  canDeleteChatMessage,
  formatChatDateDivider,
  formatChatTime,
  validateChatMessageInput,
} from '../utils/messCalculations';
import { Avatar } from './Avatar';
import { ChatBackupModal } from './ChatBackupModal';

interface ChatViewProps {
  messId: string;
  messState: MessState;
  houseName: string;
  inviteCode?: string;
  accountEmail?: string;
  members: Member[];
  activeMember: Member;
  messages: ChatMessage[];
  onlineMemberIds: string[];
  typingMembers: Array<{ memberId: string; name: string }>;
  loading: boolean;
  error: string | null;
  onSendMessage: (input: { body: string; imageUrl?: string; replyToMessageId?: string }) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onRestoreMessages: (
    messages: ChatMessage[],
  ) => Promise<{ restoredCount: number; skippedCount: number }>;
  onMergeFullAppBackup: (payload: FullAppBackupPayload) => Promise<string>;
  onTypingChange: (isTyping: boolean) => void;
}

export function ChatView({
  messId,
  messState,
  houseName,
  inviteCode,
  accountEmail,
  members,
  activeMember,
  messages,
  onlineMemberIds,
  typingMembers,
  loading,
  error,
  onSendMessage,
  onDeleteMessage,
  onRestoreMessages,
  onMergeFullAppBackup,
  onTypingChange,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(() =>
    getAutoLocalBackupEnabled({
      messId,
      accountEmail,
      isGoogleSignedIn: Boolean(getWorkspaceAccessToken()),
    }),
  );

  const composerFormRef = useRef<HTMLFormElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const [viewportHeight, setViewportHeight] = useState<number | null>(() =>
    typeof window !== 'undefined' ? window.visualViewport?.height ?? window.innerHeight : null,
  );

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const messageMap = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const onlineSet = useMemo(() => new Set(onlineMemberIds), [onlineMemberIds]);
  const activeMembers = useMemo(() => members.filter((m) => m.active), [members]);

  useEffect(() => {
    const scrollFeedToBottom = () => {
      const el = feedRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    };
    scrollFeedToBottom();
  }, [messages.length, typingMembers.length]);

  useEffect(() => {
    setAutoBackupEnabled(
      getAutoLocalBackupEnabled({
        messId,
        accountEmail,
        isGoogleSignedIn: Boolean(getWorkspaceAccessToken()),
      }),
    );
  }, [messId, accountEmail, showBackupModal]);

  useEffect(() => {
    if (!autoBackupEnabled || messages.length === 0 || !messId) return;
    const timer = window.setTimeout(() => {
      void saveBackupToPhoneVault({
        messId,
        houseName,
        inviteCode,
        accountEmail,
        members,
        messages,
      }).catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [autoBackupEnabled, messId, houseName, inviteCode, accountEmail, members, messages]);

  useEffect(() => {
    const vv = window.visualViewport;
    const syncHeight = () => {
      setViewportHeight(vv?.height ?? window.innerHeight);
      if (feedRef.current) {
        feedRef.current.scrollTop = feedRef.current.scrollHeight;
      }
    };
    syncHeight();
    vv?.addEventListener('resize', syncHeight);
    window.addEventListener('resize', syncHeight);
    return () => {
      vv?.removeEventListener('resize', syncHeight);
      window.removeEventListener('resize', syncHeight);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current !== null) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      onTypingChange(false);
    };
  }, [onTypingChange]);

  const handleDraftChange = (value: string) => {
    setDraft(value);
    setLocalError(null);
    const hasText = value.trim().length > 0;
    onTypingChange(hasText);
    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    if (hasText) {
      typingTimeoutRef.current = window.setTimeout(() => {
        onTypingChange(false);
      }, 2500);
    }
  };

  const handlePhotoSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    try {
      const compressed = await resizeImageFileToDataUrl(file, {
        maxDimension: 900,
        maxDataUrlLength: 550_000,
        quality: 0.82,
      });
      setImageUrl(compressed);
      inputRef.current?.focus();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to attach image.');
    }
  };

  const submitMessage = async () => {
    if (sending) return;
    const check = validateChatMessageInput({ body: draft, imageUrl });
    if (!check.valid) {
      setLocalError(check.error ?? 'Write a message or attach a photo.');
      return;
    }

    setSending(true);
    setLocalError(null);
    try {
      await onSendMessage({
        body: draft.trim(),
        imageUrl,
        replyToMessageId: replyTarget?.id,
      });
      setDraft('');
      setImageUrl(undefined);
      setReplyTarget(null);
      onTypingChange(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const onlineCount = Math.max(1, onlineMemberIds.length);
  const typingSummary =
    typingMembers.length === 1
      ? `${typingMembers[0].name} is typing...`
      : typingMembers.length > 1
        ? `${typingMembers.length} housemates typing...`
        : null;

  return (
    <div className="space-y-3" data-testid="mess-chat-view">
      {/* Messenger / WhatsApp Group Header */}
      <section
        aria-label="Mess group chat header"
        className="glass-level-1 rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative w-10 h-10 rounded-full bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center shrink-0 text-[#34D399]">
            <MessageCircle className="w-5 h-5" aria-hidden="true" />
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#34D399] border-2 border-[#0e1526]"
            />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-white truncate">
              {houseName} Chat
            </h2>
            <p className="text-[11px] truncate text-[#34D399]">
              {typingSummary ? (
                typingSummary
              ) : (
                <span className="text-slate-400">
                  <span className="text-[#34D399] font-medium">{onlineCount} online</span>
                  {' · '}
                  {activeMembers.length} members
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Online housemate avatar stack */}
          <div className="hidden xs:flex sm:flex items-center -space-x-1.5" aria-label="Housemates">
            {activeMembers.slice(0, 3).map((member) => {
              const isOnline = member.id === activeMember.id || onlineSet.has(member.id);
              return (
                <div key={member.id} className="relative" title={`${member.name}${isOnline ? ' (Online)' : ''}`}>
                  <Avatar name={member.name} src={member.avatarUrl} size="sm" />
                  {isOnline && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-[#34D399] border-2 border-[#0e1526]"
                    />
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowBackupModal(true)}
            aria-label="App and chat backup and restore"
            title="Backup & restore app and chat"
            data-testid="open-chat-backup-btn"
            className="min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-400/35 text-[#34D399] hover:bg-emerald-500/25 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Backup</span>
          </button>
        </div>
      </section>

      {/* Message Feed */}
      <section
        aria-label="Mess chat messages"
        className="glass-level-1 rounded-2xl flex flex-col overflow-hidden"
      >
        <div
          ref={feedRef}
          data-testid="chat-message-list"
          style={
            viewportHeight !== null
              ? {
                  height: `${Math.max(150, Math.min(520, viewportHeight - 235))}px`,
                }
              : undefined
          }
          className="h-[calc(100dvh-16rem)] min-h-[150px] max-h-[520px] overflow-y-auto px-3.5 py-3.5 space-y-2.5"
        >
          {loading && messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-400">
              Loading conversation...
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2">
              <div className="w-11 h-11 rounded-full bg-emerald-500/12 border border-emerald-400/25 flex items-center justify-center text-[#34D399]">
                <MessageCircle className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-white">Start your mess chat</p>
              <p className="text-xs text-slate-400 max-w-[260px]">
                Coordinate daily bazar, meal updates, and house announcements with everyone in {houseName}.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const dateLabel = formatChatDateDivider(msg.createdAt);
              const prevDateLabel = prev ? formatChatDateDivider(prev.createdAt) : null;
              const showDateDivider = dateLabel !== prevDateLabel;

              const isMe = msg.senderMemberId === activeMember.id;
              const sender = memberMap.get(msg.senderMemberId);
              const senderName = sender?.name ?? 'Housemate';
              const repliedMsg = msg.replyToMessageId ? messageMap.get(msg.replyToMessageId) : undefined;
              const repliedSender = repliedMsg ? memberMap.get(repliedMsg.senderMemberId)?.name ?? 'Housemate' : null;
              const canDelete = canDeleteChatMessage(activeMember, msg);

              const sameSenderAsPrev =
                !showDateDivider &&
                prev?.senderMemberId === msg.senderMemberId &&
                Math.abs(new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime()) < 180_000;

              return (
                <div key={msg.id} className="space-y-2">
                  {showDateDivider && (
                    <div className="flex justify-center py-1">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-[0.06em] bg-[#0D131F]/85 border border-white/[0.08] text-slate-400">
                        {dateLabel}
                      </span>
                    </div>
                  )}

                  <div
                    data-testid={`chat-message-${msg.id}`}
                    className={`flex items-end gap-2 group ${isMe ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isMe && (
                      <div className="w-8 shrink-0">
                        {!sameSenderAsPrev && (
                          <Avatar name={senderName} src={sender?.avatarUrl} size="sm" />
                        )}
                      </div>
                    )}

                    <div className={`max-w-[78%] flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                      {!isMe && !sameSenderAsPrev && (
                        <span className="text-[11px] font-semibold text-[#34D399] px-1 mb-0.5">
                          {senderName}
                        </span>
                      )}

                      <div
                        className={`rounded-2xl px-3 py-2 space-y-1.5 shadow-sm ${
                          isMe
                            ? 'bg-emerald-600/30 border border-emerald-400/35 text-white rounded-br-sm'
                            : 'bg-[#17233B]/90 border border-white/[0.08] text-slate-100 rounded-bl-sm'
                        }`}
                      >
                        {repliedMsg && (
                          <div className="rounded-lg bg-black/25 border-l-2 border-[#34D399] px-2.5 py-1 text-[11px] text-slate-300 max-w-full">
                            <p className="font-semibold text-[#34D399] truncate">{repliedSender}</p>
                            <p className="truncate opacity-85">
                              {repliedMsg.body || 'Photo'}
                            </p>
                          </div>
                        )}

                        {msg.imageUrl && (
                          <button
                            type="button"
                            onClick={() => setLightboxSrc(msg.imageUrl!)}
                            aria-label={`View photo from ${senderName}`}
                            className="block rounded-xl overflow-hidden border border-white/[0.1] cursor-pointer"
                          >
                            <img
                              src={msg.imageUrl}
                              alt={`Shared by ${senderName}`}
                              className="max-h-52 w-auto object-cover"
                            />
                          </button>
                        )}

                        {msg.body && (
                          <p className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                            {msg.body}
                          </p>
                        )}

                        <div
                          className={`flex items-center gap-1.5 text-[10px] tabular-nums-strict ${
                            isMe ? 'justify-end text-emerald-200/80' : 'justify-end text-slate-400'
                          }`}
                        >
                          <span>{formatChatTime(msg.createdAt)}</span>
                          {isMe && <CheckCheck className="w-3 h-3 text-[#34D399]" aria-hidden="true" />}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 px-1 mt-0.5 opacity-85 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTarget(msg);
                            inputRef.current?.focus();
                          }}
                          aria-label={`Reply to ${senderName}`}
                          className="text-[10px] font-medium text-slate-400 hover:text-[#34D399] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Reply className="w-3 h-3" aria-hidden="true" />
                          Reply
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => void onDeleteMessage(msg.id)}
                            aria-label="Delete message"
                            className="text-[10px] font-medium text-slate-400 hover:text-[#FB7185] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Reply / Photo Preview + Errors */}
        {(replyTarget || imageUrl || localError || error) && (
          <div className="border-t border-white/[0.08] bg-[#0D131F]/80 px-3 py-2 space-y-2">
            {replyTarget && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] border-l-2 border-[#34D399] px-2.5 py-1.5 text-xs">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#34D399] truncate">
                    Replying to {memberMap.get(replyTarget.senderMemberId)?.name ?? 'Housemate'}
                  </p>
                  <p className="text-[11px] text-slate-300 truncate">
                    {replyTarget.body || 'Photo attachment'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {imageUrl && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] p-2">
                <img
                  src={imageUrl}
                  alt="Attachment preview"
                  className="h-14 w-14 rounded-lg object-cover border border-white/[0.1]"
                />
                <span className="text-xs text-slate-300 flex-1 truncate">Photo ready to send</span>
                <button
                  type="button"
                  onClick={() => setImageUrl(undefined)}
                  aria-label="Remove attached photo"
                  className="w-7 h-7 rounded-full flex items-center justify-center bg-white/[0.06] text-slate-300 hover:text-[#FB7185] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {(localError || error) && (
              <p role="alert" className="text-xs text-[#FB7185] px-1">
                {localError ?? error}
              </p>
            )}
          </div>
        )}

        {/* Bottom WhatsApp/Messenger-Style Composer */}
        <form
          ref={composerFormRef}
          onSubmit={handleFormSubmit}
          className="border-t border-white/[0.08] bg-[#0B111E]/90 p-2.5 flex items-center gap-2"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handlePhotoSelect(e)}
            aria-label="Attach photo to message"
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach photo"
            title="Attach photo"
            className="w-10 h-10 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/[0.1] text-slate-300 hover:text-[#34D399] hover:border-emerald-400/35 transition-colors shrink-0 cursor-pointer"
          >
            <Camera className="w-4 h-4" aria-hidden="true" />
          </button>

          <input
            ref={inputRef}
            type="text"
            enterKeyHint="send"
            autoComplete="off"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            onFocus={() => {
              window.setTimeout(() => {
                composerFormRef.current?.scrollIntoView({ block: 'nearest' });
                if (feedRef.current) {
                  feedRef.current.scrollTop = feedRef.current.scrollHeight;
                }
              }, 140);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Message housemates..."
            aria-label="Message housemates"
            data-testid="chat-message-input"
            className="flex-1 min-w-0 min-h-[42px] rounded-full px-4 py-2 text-base sm:text-sm bg-[#121B2E] border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
          />

          <button
            type="submit"
            disabled={sending || (!draft.trim() && !imageUrl)}
            onPointerDown={(e) => {
              if (!sending && (draft.trim() || imageUrl)) {
                // Keep phone virtual keyboard open cleanly across consecutive sends
                e.preventDefault();
              }
            }}
            aria-label="Send message"
            data-testid="chat-send-btn"
            className="w-10 h-10 rounded-full flex items-center justify-center btn-primary-emerald shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </section>

      {/* Fullscreen Photo Lightbox */}
      {lightboxSrc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chat image preview"
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxSrc(null)}
        >
          <div
            className="relative max-w-md w-full glass-level-2 rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxSrc(null)}
              aria-label="Close photo preview"
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/60 border border-white/20 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
            <img src={lightboxSrc} alt="Full chat photo" className="w-full max-h-[75vh] object-contain bg-[#090D16]" />
          </div>
        </div>
      )}

      {showBackupModal && (
        <ChatBackupModal
          messId={messId}
          messState={messState}
          houseName={houseName}
          inviteCode={inviteCode}
          accountEmail={accountEmail}
          members={members}
          messages={messages}
          onClose={() => setShowBackupModal(false)}
          onRestoreMessages={onRestoreMessages}
          onMergeFullAppBackup={onMergeFullAppBackup}
          onAutoBackupChange={setAutoBackupEnabled}
        />
      )}
    </div>
  );
}
