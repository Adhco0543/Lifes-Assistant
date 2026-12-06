
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { firebaseBackend } from '../lib/backend';
import { consumeAssistantPrompt } from '../lib/assistantPrompt';
import type { ChatMessage } from '../lib/backend';
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, SUPPORTED_ATTACHMENT_EXTENSIONS, formatFileSize, readFileAsDataUrl, prepareImageAttachment } from '../lib/chatAttachments';
import type { PendingAttachment } from '../lib/chatAttachments';
import { currentChatContext } from '../lib/chatContext';
import { sendChat } from '../lib/chatStream';
import { authenticatedFetch } from '../lib/authenticatedFetch';
import { apiPath } from '../lib/backend';
import type { ChatApiResponse, ChatAction } from '../lib/chatApiContracts';
import ChatActionReceipts from './ChatActionReceipts';
import MarkdownLite from './MarkdownLite';
import ConversationBrowser from './ConversationBrowser';
import CopyButton from './CopyButton';
import { useOnline } from './Connectivity';
import HoldToTalk from './HoldToTalk';
import { reportIntegrationFailure } from '../lib/integrationDiagnostics';

interface AdvancedChatProps {
  userId?: string;
  businessContext?: string;
  onClose?: () => void;
  fullScreen?: boolean;
}

const MAX_VISIBLE_CHAT_MESSAGES = 2000;

type RadarApiLoop = {
  title: string;
  summary?: string;
  status: 'open' | 'waiting';
  priority: 'low' | 'medium' | 'high';
  waitingOn?: string;
  nextAction?: string;
  linkedView?: string;
  dueDate?: string;
};

type RadarApiResponse = {
  openLoops?: RadarApiLoop[];
  resolveLoopIds?: string[];
};

type RetryableChatRequest = {
  requestId: string;
  userMessage: ChatMessage;
  attachments: PendingAttachment[];
  payload?: Record<string, unknown>;
};

function createChatRequestId(): string {
  const randomPart = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
  return 'chat-' + Date.now() + '-' + randomPart;
}

function normalizeLoopKey(title: string, waitingOn?: string): string {
  return (title + '|' + (waitingOn || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

function localNoonFromDateKey(dateKey?: string): number | null {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const [year, month, day] = dateKey.split('-').map(Number);
  const value = new Date(year, month - 1, day, 12, 0, 0, 0).getTime();
  return Number.isFinite(value) ? value : null;
}

function continuityDevice(): 'desktop' | 'tablet' | 'phone' | 'unknown' {
  if (typeof window === 'undefined') return 'unknown';
  if (window.innerWidth <= 640) return 'phone';
  if (window.innerWidth <= 1024) return 'tablet';
  return 'desktop';
}

const DEFAULT_ASSISTANT_NAME = 'Bella';

const normalizeAssistantName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : '';
  return !name || name === "Life's Assistant" ? DEFAULT_ASSISTANT_NAME : name;
};

export const AdvancedConversationalChat: React.FC<AdvancedChatProps> = ({
  userId = 'default-user',
  businessContext,
  onClose,
  fullScreen = false,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [streamStatus, setStreamStatus] = useState('');
  const [stopping, setStopping] = useState(false);
  const activeRequest = useRef('');
  const continueRequest = useRef(false);
  const [failedRequest, setFailedRequest] = useState<RetryableChatRequest | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);
  const [currentConversationId, setCurrentConversationId] = useState('');
  const [chatbotName, setChatbotName] = useState(DEFAULT_ASSISTANT_NAME);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(DEFAULT_ASSISTANT_NAME);
  const [isListening, setIsListening] = useState(false);
  const [responseStyle, setResponseStyle] = useState<'concise' | 'balanced' | 'detailed'>('balanced');
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [pendingAction, setPendingAction] = useState<ChatApiResponse | null>(null);
  // Receipts for tool actions, keyed by the assistant message they belong to.
  // Kept in memory; the durable copy is in the Action Ledger (users/{uid}/events).
  const [messageActions, setMessageActions] = useState<Record<string, ChatAction[]>>({});
  const updateMessageAction = useCallback((messageId: string, callId: string, patch: Partial<ChatAction>) => {
    setMessageActions((current) => ({
      ...current,
      [messageId]: (current[messageId] || []).map((item) => (item.callId === callId ? { ...item, ...patch } : item)),
    }));
  }, []);
  const [queuedLaunch, setQueuedLaunch] = useState(false);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadingConversationId, setLoadingConversationId] = useState('');
  const [conversationLoadError, setConversationLoadError] = useState('');
  const conversationLoadSequence = useRef(0);
  const sendLockRef = useRef(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const online = useOnline();
  const revision = useRef<{ kind: "edit" | "regenerate"; messageId: string } | null>(null);
  const [editingMessage, setEditingMessage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    let active = true;

    const loadPreferences = async () => {
      const savedName = localStorage.getItem('chatbot_name:' + userId);
      if (savedName) {
        const resolvedName = normalizeAssistantName(savedName);
        setChatbotName(resolvedName);
        setNameInput(resolvedName);
        if (resolvedName !== savedName) {
          localStorage.setItem('chatbot_name:' + userId, resolvedName);
        }
      }

      try {
        const [cloudPrefs, lifeProfile] = await Promise.all([
          firebaseBackend.getLatestDraft('assistant-preferences'),
          firebaseBackend.getUserProfile(userId),
        ]);
        if (!active) return;

        if (typeof cloudPrefs?.assistantName === 'string' && cloudPrefs.assistantName.trim()) {
          const resolvedName = normalizeAssistantName(cloudPrefs.assistantName);
          setChatbotName(resolvedName);
          setNameInput(resolvedName);
        }

        if (cloudPrefs?.tone === 'concise' || cloudPrefs?.tone === 'balanced' || cloudPrefs?.tone === 'detailed') {
          setResponseStyle(cloudPrefs.tone);
        }

        const interview = lifeProfile?.getting_to_know_you as Record<string, unknown> | undefined;
        if (
          cloudPrefs?.tone !== 'concise' &&
          cloudPrefs?.tone !== 'balanced' &&
          cloudPrefs?.tone !== 'detailed' &&
          interview &&
          (interview.responseStyle === 'concise' ||
            interview.responseStyle === 'balanced' ||
            interview.responseStyle === 'detailed')
        ) {
          setResponseStyle(interview.responseStyle);
        }

        if (typeof cloudPrefs?.memoryEnabled === 'boolean') {
          setMemoryEnabled(cloudPrefs.memoryEnabled);
        }
      } catch {
        // Local preferences remain available if cloud preferences cannot load.
      }
    };

    loadPreferences();
    return () => {
      active = false;
    };
  }, [userId]);


  const loadConversation = useCallback(async (conversationId: string, conversationTitle?: string) => {
    if (sendLockRef.current) { setHistoryStatus("Stop or finish the current reply before changing conversations."); return; }
    followLatest.current = true; setShowJump(false);
    const requestNumber = ++conversationLoadSequence.current;
    setLoadingConversationId(conversationId);
    setConversationLoadError('');
    try {
      if (!firebaseBackend.isAvailable() || !firebaseBackend.getCurrentUser()) {
        throw new Error('Sign in to access saved conversations.');
      }

      const msgs = await firebaseBackend.getMessages(conversationId, MAX_VISIBLE_CHAT_MESSAGES);
      if (requestNumber !== conversationLoadSequence.current) return;
      setMessages(msgs);
      setCurrentConversationId(conversationId);
      localStorage.setItem('life-chat-current:' + userId, conversationId);

      void firebaseBackend.saveContinuityState({
        view: 'chat',
        label: 'Conversation',
        context: conversationTitle || 'Saved conversation',
        contextId: conversationId,
        device: continuityDevice(),
      }).catch(() => {
        reportIntegrationFailure('firebase', 'save');
      });
      setHistoryStatus(msgs.length
        ? 'Conversation restored from your account.'
        : 'This conversation has no saved messages yet.');
      setPendingAction(null);
      setHistoryOpen(false);
    } catch (error) {
      if (requestNumber !== conversationLoadSequence.current) return;
      reportIntegrationFailure('firebase', 'load');
      const message = error instanceof Error ? error.message : 'Unknown error';
      setConversationLoadError('Could not open that conversation: ' + message);
      setHistoryStatus('Could not open saved messages. Your current chat was not changed.');
      setHistoryOpen(true);
    } finally {
      if (requestNumber === conversationLoadSequence.current) {
        setLoadingConversationId('');
      }
    }
  }, [userId]);

  useEffect(() => {
    let cancelled = false;

    const initializeChat = async () => {
      try {
        console.log('[Chat] Initializing chat for userId:', userId);
        await firebaseBackend.initialize();

        const currentUser = firebaseBackend.getCurrentUser();

        if (firebaseBackend.isAvailable() && currentUser) {
          const existingConvs = await firebaseBackend.getConversations(100);
          if (cancelled) return;

          if (existingConvs.length > 0) {
            const cloudContinuity = await firebaseBackend.getContinuityState().catch(() => null);
            const cloudConversationId =
              cloudContinuity?.view === 'chat' ? cloudContinuity.contextId : undefined;
            const rememberedId = localStorage.getItem('life-chat-current:' + userId);
            const selected =
              existingConvs.find((conv) => conv.id === cloudConversationId) ||
              existingConvs.find((conv) => conv.id === rememberedId) ||
              existingConvs[0];
            await loadConversation(selected.id, selected.title);
          } else {
            const newConvId = await firebaseBackend.createConversation('New Chat', businessContext);
            if (!cancelled) {
              setCurrentConversationId(newConvId);
              localStorage.setItem('life-chat-current:' + userId, newConvId);
              setHistoryStatus('New conversation ready. Messages will be saved to your account.');
            }
          }
        } else {
          const welcomeMsg: ChatMessage = {
            id: 'welcome',
            userId: userId || 'local-user',
            conversationId: 'local',
            role: 'assistant',
            content:
              "👋 Hi! I'm Bella. I can help with everyday planning, work, writing, tasks, reminders, memory, projects, estimates, and turning ideas into finished actions.",
            timestamp: Date.now(),
          };

          setMessages([welcomeMsg]);
          setHistoryStatus('Not signed in. This chat is not being saved to the cloud.');
        }
      } catch {
        reportIntegrationFailure('firebase', 'load');
        setHistoryStatus('Could not connect to saved chat history. Messages may not be preserved.');

        const welcomeMsg: ChatMessage = {
          id: 'welcome',
          userId: userId || 'local-user',
          conversationId: 'local',
          role: 'assistant',
          content:
            "👋 Hi! I'm Bella. I can help organize life and work, remember useful context, draft things, plan projects, and turn conversations into actions.",
          timestamp: Date.now(),
        };

        setMessages([welcomeMsg]);
      } finally {
        if (!cancelled) {
          setIsInitialized(true);
          setTimeout(() => inputRef.current?.focus(), 100);
        }
      }
    };

    initializeChat();

    return () => {
      cancelled = true;
    };
  }, [userId, businessContext, loadConversation]);

  useEffect(() => {
    if (followLatest.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, isLoading]);
  useEffect(() => {
    if (!inputRef.current) return;
    inputRef.current.style.height = "auto";
    inputRef.current.style.height = Math.min(180, inputRef.current.scrollHeight) + "px";
  }, [input]);
  useEffect(() => {
    try { const saved = sessionStorage.getItem("life-chat-draft:" + userId); if (saved) setInput(saved); } catch { /* Device storage is optional. */ }
  }, [userId]);
  useEffect(() => {
    try { sessionStorage.setItem("life-chat-draft:" + userId, input); } catch { /* The live composer still keeps the draft. */ }
  }, [input, userId]);

  useEffect(() => {
    if (!isInitialized) return;

    const prompt = consumeAssistantPrompt(userId);
    if (!prompt) return;

    setInput(prompt);
    setQueuedLaunch(true);
    window.setTimeout(() => inputRef.current?.focus(), 80);
  }, [isInitialized, userId]);

  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) return;

    recognitionRef.current = new SpeechRecognition();
    recognitionRef.current.continuous = false;
    recognitionRef.current.interimResults = true;
    recognitionRef.current.lang = 'en-US';

    recognitionRef.current.onstart = () => setIsListening(true);
    recognitionRef.current.onend = () => setIsListening(false);

    recognitionRef.current.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          setInput((prev) => `${prev}${transcript} `);
        }
      }
    };

    recognitionRef.current.onerror = (event: any) => {
      console.error('Speech recognition error:', event.error);
      setIsListening(false);
    };
  }, []);

  const handleToggleMic = () => {
    if (!recognitionRef.current) {
      alert('Voice input is not supported in this browser.');
      return;
    }

    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      setInput('');
      recognitionRef.current.start();
    }
  };

  const createNewConversation = useCallback(async () => {
    if (sendLockRef.current) { setHistoryStatus("Stop or finish the current reply before starting a new conversation."); return; }
    followLatest.current = true; setShowJump(false);
    try {
      if (!firebaseBackend.isAvailable()) {
        setMessages([]);
        setCurrentConversationId('local');
        setInput('');
        return;
      }

      const title = `Chat ${new Date().toLocaleDateString()}`;
      const newConvId = await firebaseBackend.createConversation(title, businessContext);
      ++conversationLoadSequence.current;
      setLoadingConversationId('');
      setHistoryOpen(false);
      setConversationLoadError('');
      setCurrentConversationId(newConvId);
      localStorage.setItem('life-chat-current:' + userId, newConvId);
      setHistoryStatus('New conversation ready. Messages will be saved to your account.');
      setMessages([]);
      setInput('');
      setAttachments([]);
      setAttachmentError('');
      setPendingAction(null);
    } catch {
      reportIntegrationFailure('firebase', 'save');
    }
  }, [businessContext, userId]);

  useEffect(() => {
    const handleNewConversation = () => {
      createNewConversation();
    };

    window.addEventListener('new-conversation', handleNewConversation);
    return () => window.removeEventListener('new-conversation', handleNewConversation);
  }, [createNewConversation]);

  const captureLifeRadar = useCallback(async (message: string) => {
    try {
      const token = firebaseBackend.getCurrentUser()?.uid;
      if (!token) return;

      const existing = await firebaseBackend.getOpenLoops(50);
      const activeConversationLoops = existing
        .filter(
          (loop) =>
            loop.status !== 'resolved' &&
            loop.source === 'conversation'
        )
        .slice(0, 20);

      if (firebaseBackend.getCurrentUser()?.uid !== token) return;
      const response = await authenticatedFetch(apiPath('/life-radar'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message,
          conversationId: currentConversationId || undefined,
          businessContext,
          localDate: localDateKey(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
          activeLoops: activeConversationLoops.map((loop) => ({
            id: loop.id,
            title: loop.title,
            summary: loop.summary,
            waitingOn: loop.waitingOn,
          })),
        }),
      });

      if (!response.ok) return;

      const data = (await response.json()) as RadarApiResponse;
      if (firebaseBackend.getCurrentUser()?.uid !== token) return;
      const detected = Array.isArray(data.openLoops) ? data.openLoops : [];
      const resolvedIds = new Set(
        Array.isArray(data.resolveLoopIds) ? data.resolveLoopIds : []
      );

      for (const loop of activeConversationLoops) {
        if (firebaseBackend.getCurrentUser()?.uid !== token) return;
        if (resolvedIds.has(loop.id)) {
          await firebaseBackend.resolveOpenLoop(loop.id);
        }
      }

      const knownKeys = new Set(
        existing
          .filter(
            (loop) =>
              loop.status !== 'resolved' && !resolvedIds.has(loop.id)
          )
          .map((loop) => normalizeLoopKey(loop.title, loop.waitingOn))
      );

      let createdCount = 0;

      for (const loop of detected) {
        if (firebaseBackend.getCurrentUser()?.uid !== token) return;
        const key = normalizeLoopKey(loop.title, loop.waitingOn);
        if (!key || knownKeys.has(key)) continue;

        await firebaseBackend.createOpenLoop({
          title: loop.title,
          summary: loop.summary,
          status: loop.status,
          priority: loop.priority,
          waitingOn: loop.waitingOn,
          nextAction: loop.nextAction,
          dueAt: localNoonFromDateKey(loop.dueDate),
          source: 'conversation',
          sourceId: currentConversationId || undefined,
          sourceExcerpt: message.slice(0, 280),
          linkedView: loop.linkedView || 'tasks',
          snoozedUntil: null,
        });

        knownKeys.add(key);
        createdCount += 1;
      }

      if (createdCount || resolvedIds.size) {
        await firebaseBackend.trackEvent('life_radar.captured', {
          createdCount,
          resolvedCount: resolvedIds.size,
          conversationId: currentConversationId || null,
        });
      }
    } catch {
      reportIntegrationFailure('radar', 'request');
    }
  }, [businessContext, currentConversationId]);

  const handleToolHandoff = async (data: ChatApiResponse) => {
    const payload = (data.data || {}) as Record<string, unknown>;

    if (data.type === 'quote') {
      try {
        await firebaseBackend.saveDraft('handoff-quote', payload);
      } catch {
        localStorage.setItem('quote_draft:' + userId, JSON.stringify(payload));
      }
      window.dispatchEvent(new CustomEvent('open-quote-builder'));
    }

    if (data.type === 'email') {
      try {
        await firebaseBackend.saveDraft('handoff-email', payload);
      } catch {
        localStorage.setItem('email_draft:' + userId, JSON.stringify(payload));
      }
      window.dispatchEvent(new CustomEvent('open-email'));
    }

    if (data.type === 'task') {
      try {
        await firebaseBackend.saveDraft('handoff-task', payload);
      } catch {
        localStorage.setItem('task_draft:' + userId, JSON.stringify(payload));
      }
      window.dispatchEvent(new CustomEvent('open-tasks'));
    }
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;

    setAttachmentError('');

    const room = Math.max(0, MAX_ATTACHMENTS - attachments.length);
    if (!room) {
      setAttachmentError('You can attach up to ' + MAX_ATTACHMENTS + ' files per message.');
      return;
    }

    const chosen = files.slice(0, room);
    const unsupported = chosen.find(
      (file) => !file.type.startsWith('image/') && !SUPPORTED_ATTACHMENT_EXTENSIONS.test(file.name)
    );
    if (unsupported) {
      setAttachmentError(unsupported.name + ' is not a supported chat attachment.');
      return;
    }

    try {
      const next = await Promise.all(
        chosen.map(async (file, index) => {
          const id = Date.now() + '-' + index + '-' + file.name;

          if (file.type.startsWith('image/')) {
            return prepareImageAttachment(file, id);
          }

          return {
            id,
            name: file.name,
            type: file.type || 'application/octet-stream',
            size: file.size,
            dataUrl: await readFileAsDataUrl(file),
          } satisfies PendingAttachment;
        })
      );

      const existingBytes = attachments.reduce((sum, item) => sum + item.size, 0);
      const addedBytes = next.reduce((sum, item) => sum + item.size, 0);

      if (existingBytes + addedBytes > MAX_ATTACHMENT_BYTES) {
        setAttachmentError('Keep the combined attachments under 2.4 MB for now.');
        return;
      }

      setAttachments((current) => current.concat(next).slice(0, MAX_ATTACHMENTS));
    } catch (error) {
      setAttachmentError(
        error instanceof Error
          ? error.message
          : 'One of those files could not be read. Try it again.'
      );
    }
  };

  const handleFileSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    await addFiles(files);
  };

  const removeAttachment = (id: string) => {
    setAttachments((current) => current.filter((item) => item.id !== id));
    setAttachmentError('');
  };

  const handleSendMessage = useCallback(async (retryRequest?: RetryableChatRequest) => {
    if (!navigator.onLine) { setHistoryStatus("You’re offline. Your text stays in the box. Reconnect and choose Send."); return; }
    if (sendLockRef.current || (!retryRequest && !input.trim() && !attachments.length)) return;
    followLatest.current = true; setShowJump(false);
    const requestedRevision = retryRequest?.payload?.revisionOf || revision.current;
    revision.current = null; setEditingMessage(false);
    sendLockRef.current = true;
    setIsLoading(true);
    setFailedRequest(null);

    const requestId = retryRequest?.requestId || createChatRequestId();
    activeRequest.current = requestId;
    setStopping(false);
    setStreamStatus('Thinking…');
    let requestPayload: Record<string, unknown> | undefined = retryRequest?.payload;
    const outgoingAttachments = retryRequest?.attachments || (requestedRevision ? [] : attachments);
    const typedMessage = retryRequest?.userMessage.content.trim() || input.trim();
    const userMessage =
      typedMessage ||
      'Attached ' + outgoingAttachments.map((item) => item.name).join(', ') + '.';
    if (!retryRequest) {
      setInput('');
      setAttachments([]);
      setAttachmentError('');
    }

    const userMsg: ChatMessage = retryRequest?.userMessage || {
      id: 'user-' + requestId,
      userId: firebaseBackend.getCurrentUser()?.uid || userId || 'local-user',
      conversationId: currentConversationId || 'local',
      role: 'user',
      content: userMessage,
      timestamp: Date.now(),
      attachments: outgoingAttachments.map(({ name, type, size }) => ({ name, type, size })),
    };

    if (!retryRequest && !requestedRevision) setMessages((prev) => [...prev, userMsg]);
    if (!retryRequest && requestedRevision && (requestedRevision as { kind: string }).kind === "edit") {
      setMessages(previous => previous.map(message => message.id === (requestedRevision as { messageId: string }).messageId ? { ...message, content: userMessage, edited: true } : message));
    }

    if (!requestedRevision && firebaseBackend.isAvailable() && currentConversationId && currentConversationId !== 'local') {
      try {
        await firebaseBackend.saveMessage(userMsg);
        if (!retryRequest) await firebaseBackend.trackEvent('message_sent', { length: userMessage.length });
      } catch {
        reportIntegrationFailure('firebase', 'save');
        setHistoryStatus('Could not save your message to the cloud. Check your connection.');
      }
    }


    const canRetry = true;
    try {
      const token = firebaseBackend.getCurrentUser()?.uid;
      if (!token) throw new Error('Authentication required');

      const chatContext = memoryEnabled ? currentChatContext(messages) : { selected: [], omitted: 0 };
      // Preserve local calendar dates for messages in the currently open conversation.
      // Without dates, a "yesterday" question can confuse today's and yesterday's messages.
      const datedChatHistory = chatContext.selected.map((item, index) => {
        const eligible = messages.filter((message) => message.role === 'user' || message.role === 'assistant');
        const original = eligible[eligible.length - chatContext.selected.length + index];
        return { role: item.role, content: original
          ? '[' + localDateKey(new Date(original.timestamp)) + '] ' + item.content
          : item.content };
      });

      if (firebaseBackend.getCurrentUser()?.uid !== userId) return;
      requestPayload ??= {
          requestId,
          message: userMessage,
          businessContext,
          chatbotName,
          responseStyle,
          memoryEnabled,
          attachments: outgoingAttachments.map(({ name, type, size, dataUrl }) => ({
            name,
            type,
            size,
            dataUrl,
          })),
          history: datedChatHistory,
          omittedCurrentMessages: chatContext.omitted,
          localDate: localDateKey(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
          enableTools: true,
          ...(requestedRevision ? { revisionOf: requestedRevision } : {}),
          continueResponse: continueRequest.current,
          conversationId: currentConversationId || undefined,
      };
      continueRequest.current = false;
      let partial = '';
      const data = await sendChat(requestPayload, {
        delta(text) {
          if (firebaseBackend.getCurrentUser()?.uid !== userId) return;
          partial += text;
          setStreamStatus('Writing…');
          const content = partial;
          setMessages(previous => {
            const id = 'assistant-' + requestId;
            const found = previous.some(message => message.id === id);
            return found ? previous.map(message => message.id === id ? { ...message, content } : message)
              : [...previous, { id, userId: 'ai-assistant', conversationId: currentConversationId || 'local', role: 'assistant', content, timestamp: Date.now() }];
          });
        },
        status(message) { if (firebaseBackend.getCurrentUser()?.uid === userId) setStreamStatus(message); },
        actions(actions) {
          if (!actions.length || firebaseBackend.getCurrentUser()?.uid !== userId) return;
          const id = 'assistant-' + requestId;
          setMessageActions(previous => ({ ...previous, [id]: actions }));
          setMessages(previous => previous.some(message => message.id === id) ? previous : [...previous, {
            id, userId: 'ai-assistant', conversationId: currentConversationId || 'local', role: 'assistant',
            content: actions.map(action => action.summary).join('\n'), timestamp: Date.now(), actions,
          }]);
          window.dispatchEvent(new CustomEvent('life-workspace-changed', { detail: { type: 'assistant-action' } }));
        },
      });
      if (firebaseBackend.getCurrentUser()?.uid !== userId) return;
      if (!data.cancelled && !retryRequest && !requestedRevision) void captureLifeRadar(userMessage);

      const response =
        data.message || "I received your message, but I couldn't generate a response.";

      if (data.githubReviewStatus) {
        setHistoryStatus(data.githubReviewStatus);
      }

      const assistantMsg: ChatMessage = {
        id: 'assistant-' + requestId,
        userId: 'ai-assistant',
        conversationId: currentConversationId || 'local',
        role: 'assistant',
        content: response,
        timestamp: Date.now(),
        sources: data.sources,
        incomplete: data.incomplete,
        cancelled: data.cancelled,
        actions: data.actions,
        revisionOf: data.revisionOf,
      };

      setMessages((prev) => [...prev.filter((message) => message.id !== 'error-' + requestId && message.id !== assistantMsg.id), assistantMsg]);

      if (data.actions?.length) {
        setMessageActions((current) => ({ ...current, [assistantMsg.id]: data.actions || [] }));
        if (data.actions.some((item) => item.status === 'done')) {
          // Let Tasks, Radar, People, etc. refresh what Bella just changed.
          window.dispatchEvent(new CustomEvent('life-workspace-changed', { detail: { type: 'assistant-action' } }));
        }
      }

      if (firebaseBackend.isAvailable() && currentConversationId && currentConversationId !== 'local') {
        try {
          await firebaseBackend.saveMessage(assistantMsg);
        } catch {
          reportIntegrationFailure('firebase', 'save');
          setHistoryStatus('The reply appeared, but could not be saved to your account.');
        }
      }

      if (data.type && data.type !== 'chat') {
        setPendingAction(data);
      } else {
        setPendingAction(null);
      }
      setFailedRequest(null);
    } catch (error) {
      reportIntegrationFailure('chat', 'request');

      const errorMsg: ChatMessage = {
        id: 'error-' + requestId,
        userId: 'system',
        conversationId: currentConversationId || 'local',
        role: 'assistant',
        content: error instanceof Error && error.message.startsWith('Chat service:')
          ? error.message.slice('Chat service:'.length).trim().slice(0, 500)
          : 'I could not complete your request. Please try again.',
        timestamp: Date.now(),
      };

      setMessages((prev) => [...prev.filter((message) => message.id !== errorMsg.id), errorMsg]);
      if (canRetry) setFailedRequest({ requestId, userMessage: userMsg, attachments: outgoingAttachments, payload: requestPayload });
      if (!canRetry) setHistoryStatus('This request may still be processing. Check your conversation before trying it again.');
    } finally {
      setIsLoading(false);
      setStreamStatus('');
      setStopping(false);
      activeRequest.current = '';
      sendLockRef.current = false;
      inputRef.current?.focus();
    }
  }, [input, attachments, currentConversationId, businessContext, chatbotName, responseStyle, memoryEnabled, messages, userId, captureLifeRadar]);

  const stopReply = async () => {
    if (!activeRequest.current || stopping) return;
    setStopping(true); setStreamStatus('Stopping…');
    try {
      const response = await authenticatedFetch(apiPath('/chat/cancel'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: activeRequest.current }) });
      if (!response.ok) throw new Error('Stop failed');
    } catch { setStopping(false); setStreamStatus('Could not confirm Stop. Please retry.'); }
  };

  useEffect(() => {
    if (!queuedLaunch || !input.trim() || isLoading) return;

    setQueuedLaunch(false);
    handleSendMessage();
  }, [queuedLaunch, input, isLoading, handleSendMessage]);

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const desktopKeyboard = window.matchMedia("(min-width: 768px) and (hover: hover) and (pointer: fine)").matches;
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && desktopKeyboard) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleSaveName = async () => {
    const trimmedName = nameInput.trim() || DEFAULT_ASSISTANT_NAME;
    setChatbotName(trimmedName);
    localStorage.setItem('chatbot_name:' + userId, trimmedName);

    try {
      const existing = await firebaseBackend.getLatestDraft('assistant-preferences');
      await firebaseBackend.saveDraft('assistant-preferences', {
        ...(existing || {}),
        assistantName: trimmedName,
        tone: responseStyle,
        memoryEnabled,
        updatedAt: Date.now(),
      });
    } catch {
      // The visible name still updates locally if cloud preference sync fails.
    }

    setIsEditingName(false);
  };

  if (!isInitialized) {
    return (
      <div className={`advanced-chat ${fullScreen ? 'fullscreen' : 'floating'}`}>
        <div className="chat-header">
          <div className="header-left">
            <h2>Life&apos;s Assistant</h2>
            <p>Loading...</p>
          </div>
          {fullScreen && onClose && (
            <button className="dashboard-back-btn" onClick={onClose}>
              <span aria-hidden="true">←</span>
              <span>Dashboard</span>
            </button>
          )}
        </div>

        <div className="chat-main loading-center">
          <p>Initializing chat...</p>
        </div>

        <style jsx>{styles}</style>
      </div>
    );
  }

  return (
    <div className={`advanced-chat ${fullScreen ? 'fullscreen' : 'floating'}`}>
      <div className="chat-header">
        <div className="header-left">
          <div className="bot-name-row">
            {isEditingName ? (
              <div className="name-editor">
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  autoFocus
                  maxLength={30}
                />
                <button onClick={handleSaveName}>Save</button>
              </div>
            ) : (
              <>
                <h2>{chatbotName}</h2>
                <button
                  onClick={() => setIsEditingName(true)}
                  className="edit-name-btn"
                  title="Edit assistant name"
                >
                  ✎
                </button>
              </>
            )}
          </div>

          <p>Ask anything. Draft, plan, organize, and get work moving.</p>
        </div>

        <div className="chat-header-actions">
          <button
            type="button"
            className="history-toggle-btn"
            aria-expanded={historyOpen}
            disabled={isLoading}
            onClick={() => {
              setHistoryOpen((open) => !open);
              setConversationLoadError('');
            }}
          >
            {historyOpen ? 'Close history' : 'History'}
          </button>
          {fullScreen && onClose ? (
            <button type="button" className="dashboard-back-btn" onClick={onClose}>
              <span aria-hidden="true">←</span>
              <span>Dashboard</span>
            </button>
          ) : (
            onClose && (
              <button className="close-btn" onClick={onClose}>
                ✕
              </button>
            )
          )}
        </div>
      </div>

      {historyStatus && (
        <div className="chat-history-status" role="status">{historyStatus}</div>
      )}

      {historyOpen && <ConversationBrowser currentId={currentConversationId} busy={isLoading || Boolean(loadingConversationId)}
        onOpen={(id, title) => void loadConversation(id, title)} onNew={() => void createNewConversation()}
        onRemoved={id => { if (id === currentConversationId) void createNewConversation(); }} />}
      {conversationLoadError && <p role="alert" className="history-error">{conversationLoadError}</p>}

      <div className="chat-main" style={historyOpen ? { display: 'none' } : undefined}>
        <div className="messages-wrapper" ref={scrollRef} onScroll={() => {
          const element = scrollRef.current;
          if (!element) return;
          const near = element.scrollHeight - element.scrollTop - element.clientHeight < 100;
          followLatest.current = near; setShowJump(!near);
        }}>
          <div className="messages-container">
            {messages.length === 0 ? (
              <div className="empty-state">
                <h3>Welcome 👋</h3>
                <p>Ask anything, attach a file, or take a photo to identify, cook, clean, troubleshoot, or plan.</p>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className={`message message-${msg.role}`}>
                  <div className="message-bubble">
                    {msg.revisionOf && <small>{msg.revisionOf.kind === "edit" ? "Reply to your edited message" : "Regenerated reply"} · previous actions were not repeated</small>}
                    {msg.role === 'assistant' ? (
                      <MarkdownLite text={msg.content} />
                    ) : (
                      msg.content.split('\n').map((line, idx) => (
                        <div key={idx}>{line}</div>
                      ))
                    )}
                    {msg.sources?.length ? <nav aria-label="Reply sources" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
                      {msg.sources.map((source, index) => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" style={{ color: '#d9c9ff', fontSize: '.8rem', textDecoration: 'underline' }}>{index + 1}. {source.title}</a>)}
                    </nav> : null}
                    {msg.edited && <small>Edited</small>}
                    {!isLoading && (msg.incomplete || msg.cancelled) && <button type="button" onClick={() => {
                      revision.current = null; setEditingMessage(false); continueRequest.current = true; setInput('Continue this incomplete answer from where it stopped. Do not repeat completed actions:\n' + msg.content.slice(-1200)); setQueuedLaunch(true);
                    }}>Continue</button>}
                    {msg.attachments?.length ? (
                      <div className="message-attachments">
                        {msg.attachments.map((attachment, index) => (
                          <span className="message-attachment" key={attachment.name + '-' + index}>
                            📎 {attachment.name}
                            <small>{formatFileSize(attachment.size)}</small>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {(messageActions[msg.id] || msg.actions)?.length ? (
                      <ChatActionReceipts
                        actions={messageActions[msg.id] || msg.actions || []}
                        onUpdate={(callId, patch) => updateMessageAction(msg.id, callId, patch)}
                      />
                    ) : null}
                    <div className="message-controls">
                      <CopyButton text={msg.content} label="Copy message" />
                      {msg.role === "assistant" && msg.userId !== "system" && <button type="button" disabled={isLoading || Boolean(input.trim()) || attachments.length > 0} title="Generate another written reply without repeating actions. Finish your draft first." onClick={() => {
                        revision.current = { kind: "regenerate", messageId: msg.id };
                        setInput("Generate another written answer to the saved question."); setQueuedLaunch(true);
                      }}>Regenerate</button>}
                      {msg.role === "user" && messages.filter(message => message.role === "user").at(-1)?.id === msg.id &&
                        <button type="button" disabled={isLoading} onClick={() => {
                          if (input.trim() && !window.confirm("Replace your unsent text with your last message?")) return;
                          revision.current = { kind: "edit", messageId: msg.id }; setEditingMessage(true); setInput(msg.content); inputRef.current?.focus();
                        }}>Edit and resend</button>}
                    </div>
                  </div>
                </div>
              ))
            )}

            {isLoading && (
              <div className="message message-assistant">
                <div className="message-bubble typing">
                  <span role="status" aria-live="polite">{streamStatus || 'Thinking…'}</span>
                  <button type="button" onClick={() => void stopReply()} disabled={stopping} style={{ marginLeft: 12, color: '#f4f4f4', border: '1px solid #777', borderRadius: 8, padding: '6px 12px' }}>{stopping ? 'Stopping…' : 'Stop'}</button>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {showJump && !historyOpen && <button type="button" className="jump-latest" onClick={() => {
          followLatest.current = true; setShowJump(false);
          scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "auto" });
        }}>Jump to latest ↓</button>}
        {editingMessage && <p role="status">Editing your last message. Resending generates a new reply only; previous actions are not repeated. <button type="button" onClick={() => { revision.current = null; setEditingMessage(false); setInput(""); }}>Cancel edit</button></p>}
        {pendingAction && pendingAction.type && pendingAction.type !== 'chat' && (
          <div className="action-card">
            <div className="action-mark">
              {pendingAction.type === 'quote' ? '▤' : pendingAction.type === 'email' ? '↗' : '✓'}
            </div>
            <div className="action-copy">
              <strong>
                {pendingAction.type === 'quote'
                  ? 'Open this as a quote'
                  : pendingAction.type === 'email'
                    ? 'Open this as an email draft'
                    : 'Save this as a task'}
              </strong>
              <small>
                The conversation stays here until you choose to move the draft into the workspace.
              </small>
            </div>
            <div className="action-buttons">
              <button
                type="button"
                className="action-dismiss"
                onClick={() => setPendingAction(null)}
              >
                Not now
              </button>
              <button
                type="button"
                className="action-open"
                onClick={() => {
                  handleToolHandoff(pendingAction);
                  setPendingAction(null);
                }}
              >
                Open
              </button>
            </div>
          </div>
        )}

        <div className="input-area">
          {failedRequest && (
            <div className="chat-retry" role="status" aria-live="polite">
              <span>Your message is still here. The same request will be reused to prevent duplicate actions.</span>
              <button type="button" onClick={() => void handleSendMessage(failedRequest)} disabled={isLoading}>
                Retry message
              </button>
            </div>
          )}
          <HoldToTalk onUseTranscript={(text) => {
            setInput(text);
            inputRef.current?.focus();
          }} />
          {attachments.length > 0 && (
            <div className="pending-attachments">
              {attachments.map((attachment) => (
                <div className="pending-attachment" key={attachment.id}>
                  <span>
                    <strong>{attachment.name}</strong>
                    <small>{formatFileSize(attachment.size)}</small>
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(attachment.id)}
                    title={'Remove ' + attachment.name}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {attachmentError && <p className="attachment-error">{attachmentError}</p>}

          {attachments.some((attachment) => attachment.type.startsWith('image/')) && (
            <div className="photo-actions" aria-label="Photo help shortcuts">
              <button type="button" onClick={() => setInput('What is this? Identify what you can see and tell me what it is used for.')}>
                Identify
              </button>
              <button type="button" onClick={() => setInput('Help me with cooking using what is in this photo. Tell me what you can identify, what I can make, and any food-safety concerns.')}>
                Cooking
              </button>
              <button type="button" onClick={() => setInput('Help me clean what is in this photo. Identify the surface or mess if possible, tell me what is safe to use, and warn me about anything I should not mix.')}>
                Cleaning
              </button>
              <button type="button" onClick={() => setInput('Look at this photo and help me figure out what is going on and what I should do next. If something could be dangerous, tell me before giving steps.')}>
                Help / Fix
              </button>
            </div>
          )}

          <div className="input-wrapper">
            <input
              ref={fileInputRef}
              className="file-input"
              type="file"
              multiple
              accept=".pdf,.txt,.md,.json,.html,.htm,.xml,.rtf,.odt,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.tsv,.iif,.png,.jpg,.jpeg,.webp,.gif,.js,.jsx,.ts,.tsx,.py,.java,.c,.cc,.cpp,.h,.hpp,.cs,.go,.rs,.rb,.php,.swift,.kt,.kts,.sh,.sql,.yaml,.yml"
              onChange={handleFileSelection}
            />
            <input
              ref={cameraInputRef}
              className="file-input"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileSelection}
            />
            <button
              className="attach-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Attach files"
              type="button"
              disabled={isLoading}
            >
              📎
            </button>
            <button
              className="camera-btn"
              onClick={() => cameraInputRef.current?.click()}
              title="Take a photo"
              aria-label="Take a photo"
              type="button"
              disabled={isLoading}
            >
              📷
            </button>

            <button
              className={`mic-btn ${isListening ? 'listening' : ''}`}
              onClick={handleToggleMic}
              title={isListening ? 'Stop listening' : 'Start voice input'}
              type="button"
            >
              {isListening ? '🔴' : '🎤'}
            </button>

            <textarea
              id="message-input"
              name="message-input"
              ref={inputRef}
              rows={1}
              aria-label="Message assistant"
              placeholder={'Message ' + chatbotName}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyPress}
              disabled={isLoading}
              maxLength={60000}
            />

            <button
              className="send-btn"
              aria-label="Send message"
              onClick={() => void handleSendMessage()}
              disabled={(!input.trim() && !attachments.length) || isLoading || !online}
              type="button"
            >
              ➤
            </button>
          </div>

          <p className="sync-status">
            {firebaseBackend.isAvailable() ? '✓ Syncing across devices' : '📱 Local mode'}
          </p>
        </div>
      </div>

      <style jsx>{styles}</style>
    </div>
  );
};

const styles = `
  .advanced-chat {
    display: flex;
    flex-direction: column;
    background: #212121;
    color: #fff;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
    border-radius: 0;
    box-shadow: none;
    overflow: hidden;
    z-index: 1000;
  }

  .advanced-chat.floating {
    position: fixed;
    right: 24px;
    bottom: 100px;
    width: 500px;
    max-width: calc(100vw - 32px);
    height: 650px;
    max-height: 80vh;
    max-height: calc(var(--app-viewport-height, 100dvh) - 120px);
  }

  .advanced-chat.fullscreen {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border-radius: 0;
  }

  .chat-header {
    background: #212121;
    padding: 0.8rem 1.1rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .header-left h2 {
    margin: 0;
    font-size: 1.1rem;
  }

  .header-left p {
    margin: 0.25rem 0 0;
    opacity: 0.85;
    font-size: 0.85rem;
  }

  .bot-name-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .edit-name-btn,
  .close-btn {
    background: rgba(255, 255, 255, 0.15);
    border: none;
    color: white;
    border-radius: 0.4rem;
    padding: 0.3rem 0.5rem;
    cursor: pointer;
  }

  .dashboard-back-btn {
    min-height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    border: 1px solid #3a3a3a;
    border-radius: 10px;
    padding: 0 11px;
    background: #2b2b2b;
    color: #e7e7e7;
    font-size: .72rem;
    font-weight: 650;
    cursor: pointer;
    flex-shrink: 0;
  }

  .dashboard-back-btn:hover {
    background: #343434;
    border-color: #474747;
  }

  .name-editor {
    display: flex;
    gap: 0.35rem;
    align-items: center;
  }

  .name-editor input {
    padding: 0.3rem 0.5rem;
    border-radius: 0.4rem;
    border: 1px solid rgba(255,255,255,0.3);
    background: rgba(255,255,255,0.1);
    color: white;
  }

  .name-editor button {
    padding: 0.3rem 0.5rem;
    border-radius: 0.4rem;
    border: none;
    cursor: pointer;
  }

  .chat-history-status {
    padding: 6px 14px;
    border-bottom: 1px solid #303030;
    color: #a5a5a5;
    font-size: .68rem;
    line-height: 1.3;
  }

  .chat-header-actions { display: flex; gap: 8px; align-items: center; flex-shrink: 0; }
  .history-toggle-btn {
    min-height: 36px;
    border: 1px solid #515151;
    border-radius: 9px;
    padding: 0 11px;
    color: #f5f5f5;
    background: #343434;
    font-size: .75rem;
    font-weight: 650;
    cursor: pointer;
  }
  .history-toggle-btn:hover { background: #444; }
  .history-browser {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 18px;
    background: #202020;
  }
  .history-browser-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
  }
  .history-browser-heading strong { font-size: 1rem; }
  .history-browser-heading p { margin: 5px 0 0; color: #999; font-size: .76rem; }
  .new-chat-btn {
    border: 1px solid #525252;
    border-radius: 9px;
    padding: 10px 12px;
    background: #343434;
    color: #fff;
    cursor: pointer;
    white-space: nowrap;
  }
  .history-list { display: flex; flex-direction: column; gap: 8px; }
  .history-item {
    width: 100%;
    min-height: 66px;
    padding: 12px 14px;
    border: 1px solid #393939;
    border-radius: 12px;
    background: #2a2a2a;
    color: #eee;
    text-align: left;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
  }
  .history-item:hover { background: #333; border-color: #555; }
  .history-item.active { border-color: #777; }
  .history-item:disabled { cursor: wait; opacity: .75; }
  .history-item-main { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .history-item-main strong { overflow-wrap: anywhere; font-size: .85rem; }
  .history-item-main small { color: #aaa; font-size: .7rem; }
  .history-item-open { flex-shrink: 0; font-size: .75rem; color: #ddd; }
  .history-error { color: #ffc1b9; background: #422a2a; border-radius: 8px; padding: 10px; }
  .history-empty { color: #aaa; font-size: .8rem; }

  .chat-main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .loading-center {
    align-items: center;
    justify-content: center;
  }

  .messages-wrapper {
    overflow-anchor: none;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 1.25rem 1rem 2rem;
    background: #212121;
  }

  .messages-container {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .empty-state {
    text-align: center;
    color: rgba(255,255,255,0.75);
    margin-top: 16vh;
  }

  .message {
    display: flex;
  }

  .message-user {
    justify-content: flex-end;
  }

  .message-assistant {
    justify-content: flex-start;
  }

  .message-bubble {
    max-width: 760px;
    padding: 0.75rem 1rem;
    border-radius: 0.75rem;
    word-wrap: break-word;
    line-height: 1.4;
    font-size: 0.9rem;
  }

  .message-user .message-bubble {
    background: #303030;
    color: white;
    border-radius: 18px;
  }

  .message-assistant .message-bubble {
    background: transparent;
    color: #e0e0e0;
    border: none;
    border-radius: 0;
  }

  .message-attachments {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 9px;
  }

  .message-attachment {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 6px 8px;
    border-radius: 9px;
    background: #252525;
    border: 1px solid #424242;
    font-size: .7rem;
    overflow-wrap: anywhere;
  }

  .message-attachment small {
    color: #8b8b8b;
    white-space: nowrap;
  }

  .typing {
    display: flex;
    gap: 0.3rem;
  }

  .typing-dot {
    width: 7px;
    height: 7px;
    background: white;
    border-radius: 50%;
    opacity: 0.7;
    animation: pulse 1s infinite ease-in-out;
  }

  .typing-dot:nth-child(2) {
    animation-delay: 0.15s;
  }

  .typing-dot:nth-child(3) {
    animation-delay: 0.3s;
  }

  @keyframes pulse {
    0%, 100% { transform: translateY(0); opacity: 0.4; }
    50% { transform: translateY(-3px); opacity: 1; }
  }

  .action-card {
    margin: 0 22px 10px;
    display: grid;
    grid-template-columns: 38px minmax(0, 1fr) auto;
    gap: 11px;
    align-items: center;
    padding: 11px 12px;
    border: 1px solid #3a3a3a;
    border-radius: 13px;
    background: #282828;
  }

  .action-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    background: #343434;
    color: #ddd;
  }

  .action-copy strong,
  .action-copy small {
    display: block;
  }

  .action-copy strong {
    font-size: .76rem;
  }

  .action-copy small {
    margin-top: 3px;
    color: #747474;
    font-size: .63rem;
    line-height: 1.4;
  }

  .action-buttons {
    display: flex;
    gap: 6px;
  }

  .action-buttons button {
    min-height: 34px;
    padding: 0 10px;
    border-radius: 9px;
    font-size: .66rem;
    font-weight: 650;
    cursor: pointer;
  }

  .action-dismiss {
    border: 1px solid #414141;
    background: transparent;
    color: #999;
  }

  .action-open {
    border: 0;
    background: #ededed;
    color: #111;
  }

  .input-area {
    padding: 1rem;
    border-top: 1px solid rgba(255,255,255,0.08);
    background: #212121;
  }
  .chat-retry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid #66583d;
    border-radius: 10px;
    color: #e5d7b8;
    font-size: .72rem;
  }
  .chat-retry button {
    flex: 0 0 auto;
    min-height: 36px;
    border: 1px solid #81704b;
    border-radius: 8px;
    padding: 0 12px;
    background: #332f25;
    color: #f3e7cb;
    cursor: pointer;
  }

  .pending-attachments {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
    margin-bottom: 8px;
  }

  .pending-attachment {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    padding: 7px 8px 7px 10px;
    border: 1px solid #444;
    border-radius: 11px;
    background: #292929;
  }

  .pending-attachment span,
  .pending-attachment strong,
  .pending-attachment small {
    min-width: 0;
  }

  .pending-attachment strong,
  .pending-attachment small {
    display: block;
  }

  .pending-attachment strong {
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: .68rem;
  }

  .pending-attachment small {
    margin-top: 2px;
    color: #888;
    font-size: .58rem;
  }

  .pending-attachment button {
    border: 0;
    background: transparent;
    color: #aaa;
    cursor: pointer;
    font-size: 1rem;
  }

  .attachment-error {
    margin: 0 0 8px;
    color: #d69a9a;
    font-size: .68rem;
  }

  .photo-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0 0 8px;
  }

  .photo-actions button {
    min-height: 30px;
    padding: 0 9px;
    border: 1px solid #444;
    border-radius: 999px;
    background: #292929;
    color: #cfcfcf;
    cursor: pointer;
    font-size: .64rem;
  }

  .photo-actions button:hover {
    background: #343434;
  }

  .input-wrapper {
    display: flex;
    min-width: 0;
    gap: 0.5rem;
    background: #2f2f2f;
    border: 1px solid #4a4a4a;
    border-radius: 24px;
    padding: 0.4rem;
  }
  .input-wrapper:focus-within {
    border-color: #d9c9ff;
    box-shadow: 0 0 0 1px #d9c9ff;
  }

  .file-input {
    display: none;
  }

  .input-wrapper textarea {
    resize: none;
    max-height: 180px;
    min-height: 44px;
    line-height: 1.45;
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    color: white;
    font-size: 0.9rem;
    padding: 0.5rem 0.75rem;
    outline: none;
  }

  .attach-btn,
  .camera-btn,
  .mic-btn,
  .send-btn {
    border: none;
    color: white;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    cursor: pointer;
    flex-shrink: 0;
  }

  .attach-btn,
  .camera-btn,
  .mic-btn {
    background: rgba(255,255,255,0.1);
  }

  .attach-btn:disabled,
  .camera-btn:disabled {
    opacity: .5;
    cursor: default;
  }

  .mic-btn.listening {
    background: rgba(239, 68, 68, 0.8);
  }

  .send-btn {
    background: #f4f4f4;
    color: #111;
  }

  .send-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .sync-status {
    margin: 0.5rem 0 0;
    font-size: 0.75rem;
    color: rgba(255,255,255,0.6);
    text-align: center;
  }

  @media (max-width: 768px) {
    .advanced-chat.floating {
      width: calc(100vw - 16px);
      height: calc(100vh - 140px);
      height: calc(100dvh - 140px);
      height: calc(var(--app-viewport-height, 100dvh) - 140px);
      right: 8px;
      bottom: 60px;
    }

    .message-bubble {
      max-width: 90%;
    }

    .chat-header {
      gap: 10px;
      padding: .72rem .8rem;
    }

    .header-left {
      min-width: 0;
    }

    .header-left p {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .dashboard-back-btn {
      padding: 0 9px;
    }
  }
`;

export default AdvancedConversationalChat;
