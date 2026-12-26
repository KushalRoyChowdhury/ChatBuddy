import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useInView, motion } from 'framer-motion';
import Header from './components/Header';
import ChatLog from './components/ChatLog';
import MessageInput from './components/MessageInput';
import Modals from './components/Modals';
import PaywallModal from './components/PaywallModal';
import Sidebar from './components/Sidebar';
import useMediaQuery from './hooks/useMediaQuery';
import Login from './components/Login';
import { buildReplyContent, parseReplyContent } from './replyContext';
import * as chatTree from './chatTree';
import * as api from './api';
import { readChatCache, writeChatCache } from './chatCache';

const TEMP_MEMORY_LIMIT_CHARS = 1500 * 4;
// branch caps per turn (mirror of backend config.LIMITS.BRANCH)
const BRANCH_LIMITS = {
  EDIT_FREE: 4,
  EDIT_UNLOCKED: 9,
  REGEN_FREE: 4,
  REGEN_UNLOCKED: 29,
};
const BACKEND_URL = `${process.env.REACT_APP_BACKEND_URL}`;

// one turn can store several think rows (search loop) — merge them into a single thought blob
const mergeThinkRows = (thinks) => {
  const merged = [];
  const index = new Map();
  for (const t of thinks) {
    const id = t.forMessage || t.id;
    const content = t.content || '';
    if (!index.has(id)) {
      index.set(id, merged.length);
      merged.push({ id, content });
    } else {
      const entry = merged[index.get(id)];
      entry.content = entry.content ? entry.content + '\n\n' + content : content;
    }
  }
  return merged;
};

const getTextToRender = (msg) => {
  let textToRender = msg.content;
  if (msg.role === 'assistant') {
    try {
      const parsedData = JSON.parse(msg.content);
      if (typeof parsedData.response === 'string') {
        textToRender = parsedData.response;
      }
    } catch (e) { }
  }
  return textToRender;
};

const deepLinkChatId = () => {
  const m = window.location.pathname.match(/^\/c\/([A-Za-z0-9-_]{16,})$/);
  return m ? m[1] : null;
};

// cached sidebar list (history.json mirror) so the panel isn't empty while the backend answers
const HISTORY_CACHE_KEY = 'chatbuddy_history_cache';
const readHistoryCache = () => {
  try {
    const raw = localStorage.getItem(HISTORY_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
};

export default function App() {
  useEffect(() => { fetch(`${BACKEND_URL}/health`, { method: 'GET' }) }, []);

  const isDesktop = useMediaQuery('(min-width: 1024px)');

  // --- State Management ---
  const [chatSessions, setChatSessions] = useState(readHistoryCache);
  const [activeChatId, setActiveChatId] = useState(() => sessionStorage.getItem('activeChatId') || crypto.randomUUID());
  const [messages, setMessages] = useState([]);
  // branch tree: full append-only row list + active page per turn + page meta
  const allRowsRef = useRef([]);
  const [, setActivePagesState] = useState({});
  const activePagesRef = useRef({});
  const [pageMeta, setPageMeta] = useState({});
  const [hasStarred, setHasStarred] = useState(false);
  const [githubRepos, setGithubRepos] = useState([]);
  const [paywall, setPaywall] = useState(null);
  const [input, setInput] = useState('');
  const [model, setModel] = useState(() => sessionStorage.getItem('selectedModel') || 'gemma-3-27b-it');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [customEndpointUrl, setCustomEndpointUrl] = useState('');
  const [customBasicModel, setCustomBasicModel] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [tinyfishKey, setTinyfishKey] = useState('');
  const [developerMode, setDeveloperMode] = useState(false);
  const [contextWindowIndex, setContextWindowIndex] = useState(() => 0);
  const [memories, setMemories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [editingMsg, setEditingMsg] = useState(null);
  const [replyContext, setReplyContext] = useState(null);
  const [showRespondingIndicator, setShowRespondingIndicator] = useState(false);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isViewingBottom, setIsViewingBottom] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(isDesktop);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userProfile, setUserProfile] = useState(null);
  const [showMergeConflict, setShowMergeConflict] = useState(false);
  const [thinkingProcesses, setThinkingProcesses] = useState({});
  const [messageImageMap, setMessageImageMap] = useState([]);
  const [pendingUploads, setPendingUploads] = useState([]);
  const [userNickname, setUserNickname] = useState('');

  // UI-related state
  const [showOptions, setShowOptions] = useState(false);
  const [showMemories, setShowMemories] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showImportExportOptions, setShowImportExportOptions] = useState(false);
  const [showExportOptions, setShowExportOptions] = useState(false);
  const [showImportConfirm, setShowImportConfirm] = useState(false);
  const [fileToImport, setFileToImport] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [modelUsed, setModelUsed] = useState('');
  const [showAddFiles, setShowAddFiles] = useState(false);
  const [fileImgs, setFileImgs] = useState([]);
  const [fileDocs, setFileDocs] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileDocInputRef = useRef(null);
  const [tapBottom, setTapBottom] = useState();
  const [fileName, setFileName] = useState(false);
  const [showNotAvailablePopup, setShowNotAvailablePopup] = useState(false);
  const [showPersonalization, setShowPersonalization] = useState(false);
  const [isCheckingLogin, setIsCheckingLogin] = useState(true);
  const [glassMode, setGlassMode] = useState(() => localStorage.getItem('glassMode') === '1');

  // Refs
  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const memoryFileInputRef = useRef(null);
  const fileImgInputRef = useRef(null);
  const abortControllerRef = useRef(null);
  const loadedChatRef = useRef(null);
  const inFlightChatRef = useRef(null);
  const chatLoadSeqRef = useRef(0);
  const userLoadedRef = useRef(false);
  const fileUrlsRef = useRef(new Map());

  // --- User settings persistence (debounced save to /saveUser) ---
  useEffect(() => {
    if (!isAuthenticated || !userLoadedRef.current) return;
    const timer = setTimeout(() => {
      api.saveUser({
        nickname: userNickname,
        cInstruction: systemPrompt,
        key: apiKey,
        baseUrl: customEndpointUrl,
        model: customBasicModel,
        webSearch,
        tinyfishKey,
        developerMode,
      }).catch((err) => console.error('saveUser failed:', err));
    }, 800);
    return () => clearTimeout(timer);
  }, [isAuthenticated, userNickname, systemPrompt, apiKey, customEndpointUrl, customBasicModel, webSearch, tinyfishKey, developerMode]);

  useEffect(() => { localStorage.setItem('glassMode', glassMode ? '1' : '0'); }, [glassMode]);
  useEffect(() => { if (activeChatId) sessionStorage.setItem('activeChatId', activeChatId); }, [activeChatId]);
  useEffect(() => { sessionStorage.setItem('selectedModel', model); }, [model]);
  useEffect(() => { setIsSidebarOpen(isDesktop); }, [isDesktop]);

  // hydrate attached files for a set of visible messages
  const hydrateFiles = async (chatId, visibleMessages) => {
    const hasAny = visibleMessages.some(m => Array.isArray(m.hasFile) && m.hasFile.length > 0);
    if (!hasAny) { setMessageImageMap([]); return; }
    try {
      const manifest = await api.loadChatManifest(chatId);
      const byId = new Map(manifest.map(f => [f.uploadId, f]));
      const items = [];
      for (const msg of visibleMessages) {
        if (!Array.isArray(msg.hasFile)) continue;
        for (const uploadId of msg.hasFile) {
          const meta = byId.get(uploadId) || {};
          let url = fileUrlsRef.current.get(uploadId);
          if (!url) {
            try {
              const blob = await api.fetchFile(chatId, uploadId);
              url = URL.createObjectURL(blob);
              fileUrlsRef.current.set(uploadId, url);
            } catch (e) { url = null; }
          }
          items.push({
            id: msg.id,
            uploadId,
            url,
            mimeType: meta.mimeType || '',
            fileName: meta.fileName || 'File',
          });
        }
      }
      if (loadedChatRef.current === chatId) setMessageImageMap(items);
    } catch (error) {
      console.error('hydrateFiles failed:', error);
    }
  };

  // walk the active path and paint it (rows stay append-only in allRowsRef)
  const refreshView = useCallback((chatIdArg) => {
    const viewChatId = chatIdArg || activeChatId;
    const rows = allRowsRef.current;
    const ap = activePagesRef.current || {};
    const { path, tree } = chatTree.activePath(rows, ap);
    const visible = path.filter(m => m.role !== 'think');
    const thinks = path.filter(m => m.role === 'think');
    setMessages(visible);
    setThinkingProcesses(prev => ({
      ...prev,
      [viewChatId]: mergeThinkRows(thinks),
    }));
    const meta = {};
    for (const [turnId, pages] of tree.turnPages.entries()) {
      // prompt groups: regens share their prompt's group, each edit is its own
      const groups = [];
      const byGroup = new Map();
      for (const p of pages) {
        const u = p.rows.find(r => r.role === 'user');
        const pg = chatTree.pgroupOf(u);
        if (!byGroup.has(pg)) {
          const g = { pgroup: pg, pages: [] };
          byGroup.set(pg, g);
          groups.push(g);
        }
        byGroup.get(pg).pages.push(p.page);
      }
      meta[turnId] = {
        count: pages.length,
        active: Number(ap[turnId]) || 1,
        groups,
      };
    }
    setPageMeta(meta);
    hydrateFiles(viewChatId, visible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChatId]);

  // paint a chat payload (from cache or server) into the view
  const applyChatData = useCallback((chatId, chat) => {
    const norm = chatTree.normalizeChat(chat || {});
    allRowsRef.current = Array.isArray(norm.messages) ? norm.messages : [];
    const ap = (norm.activePages && typeof norm.activePages === 'object') ? norm.activePages : {};
    activePagesRef.current = ap;
    setActivePagesState(ap);
    refreshView(chatId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshView]);

  // --- Load a chat lazily when active chat changes ---
  const loadChatIntoView = useCallback(async (chatId) => {
    if (!chatId) return;
    if (inFlightChatRef.current === chatId) return; // already fetching this one
    inFlightChatRef.current = chatId;
    loadedChatRef.current = chatId;
    const seq = ++chatLoadSeqRef.current; // only the newest load controls the spinner

    // 1) paint the local cache copy instantly when fresh (cache is NOT source of truth)
    const cached = readChatCache(chatId);
    if (cached) {
      setIsChatLoading(false);
      applyChatData(chatId, cached);
    } else {
      // no cached copy → blank + spinner while the server answers
      setIsChatLoading(true);
      setMessages([]);
      setMessageImageMap([]);
    }

    // 2) always fetch the authoritative copy from the server
    let data = null;
    let failed = false;
    try {
      data = await api.loadChat(chatId);
    } catch (error) {
      failed = true;
      console.error('loadChat failed:', error);
    } finally {
      if (inFlightChatRef.current === chatId) inFlightChatRef.current = null;
      if (chatLoadSeqRef.current === seq) setIsChatLoading(false);
    }

    if (loadedChatRef.current !== chatId) return; // user switched away
    if (data) {
      writeChatCache(chatId, data); // refresh the 48h cache copy
      applyChatData(chatId, data);
    } else if (failed && !cached) {
      setMessages([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyChatData]);

  const refreshMemories = useCallback(async () => {
    try {
      const { memories: list } = await api.loadMemory();
      setMemories((list || []).map(m => m.content));
    } catch (e) { /* ignore */ }
  }, []);

  useEffect(() => {
    if (!activeChatId) return;
    const session = chatSessions.find(s => s.chatID === activeChatId);
    // only load if it exists on the server list (or we deep-linked into it)
    if (session && session.exists === true) {
      loadChatIntoView(activeChatId);
    } else if (session) {
      // locally-created new chat (no server copy yet)
      setIsChatLoading(false);
      setMessageImageMap([]);
      setMessages(session.chat || []);
    } else if (!session && deepLinkChatId() === activeChatId) {
      loadChatIntoView(activeChatId);
    } else {
      setIsChatLoading(false);
      setMessageImageMap([]);
      setMessages([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChatId]);

  useEffect(() => { setReplyContext(null); }, [activeChatId]);

  // --- Initial auth + data bootstrap ---
  const bootRef = useRef(null);
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;

    const bootstrap = async () => {
      try {
        setIsCheckingLogin(true);
        const status = await api.authStatus();
        setIsAuthenticated(status.isAuthenticated);
        setIsCheckingLogin(false);
        if (!status.isAuthenticated) return;

        try {
          const profile = await api.authUser();
          setUserProfile(profile);
        } catch (e) { /* profile is optional */ }

        const [{ chats }, user, memory] = await Promise.all([
          api.loadChats(),
          api.loadUser(),
          api.loadMemory(),
        ]);

        setChatSessions((chats || []).map(c => ({
          chatID: c.chatID,
          title: c.title,
          lastUpdated: c.lastUpdated,
          exists: true,
        })));

        setUserNickname(user.nickname || '');
        setSystemPrompt(user.cInstruction || '');
        setApiKey(user.key || '');
        setCustomEndpointUrl(user.baseUrl || '');
        setCustomBasicModel(user.model || '');
        setWebSearch(user.webSearch === true);
        setTinyfishKey(user.tinyfishKey || '');
        setDeveloperMode(user.developerMode === true);
        setHasStarred(user.hasStarred === true);
        setGithubRepos(Array.isArray(user.githubRepos) ? user.githubRepos : []);
        setMemories((memory.memories || []).map(m => m.content));
        userLoadedRef.current = true;

        const linked = deepLinkChatId();
        const storedActive = sessionStorage.getItem('activeChatId');
        let target = null;
        if (linked) target = linked;
        else if (storedActive && (chats || []).some(c => c.chatID === storedActive)) target = storedActive;
        // fresh session (no deep link, no stored active chat) stays on the new blank chat

        if (target) {
          setActiveChatId(target);
          // cache-first paint + server refresh via the shared loader
          loadChatIntoView(target);
        }
      } catch (error) {
        console.error('Error during initial data load:', error);
        setIsCheckingLogin(false);
      }
    };
    bootstrap();
  }, []);

  // keep the sidebar cache in sync with every rename / delete / new chat
  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(chatSessions));
    } catch (e) { /* quota / private mode */ }
  }, [chatSessions]);

  // --- Event Handlers & Logic ---
  const handleResetApp = async () => {
    try { await api.logout(); } catch (e) { /* ignore */ }
    sessionStorage.removeItem('activeChatId');
    localStorage.removeItem(HISTORY_CACHE_KEY);
    setShowResetConfirm(false);
    window.location.reload();
  };

  const handleOverwriteLocal = () => setShowMergeConflict(false);
  const handleOverwriteRemote = () => setShowMergeConflict(false);

  const deleteMemory = async (memToDelete) => {
    setMemories(prev => prev.filter(mem => mem !== memToDelete));
    try { await api.deleteMem(memToDelete); } catch (e) { console.error('deleteMem failed:', e); }
  };

  const handleModelToggle = () => {
    setModel(prev => prev === 'gemini-2.5-flash-lite' ? 'gemma-3-27b-it' : 'gemini-2.5-flash-lite');
  };

  const handleLogin = () => {
    sessionStorage.removeItem('activeChatId');
    localStorage.removeItem(HISTORY_CACHE_KEY);
    window.location.href = `${BACKEND_URL}/auth/google`;
  };

  const handleLogout = async () => {
    try { await api.logout(); } catch (e) { /* ignore */ }
    sessionStorage.removeItem('activeChatId');
    localStorage.removeItem(HISTORY_CACHE_KEY);
    setChatSessions([]);
    setIsAuthenticated(false);
  };

  const handleOptionsClick = () => { setIsMenuOpen(false); setShowOptions(true); };
  const handleMemoriesClick = () => { setIsMenuOpen(false); refreshMemories(); setShowMemories(true); };
  const handleSettingsClick = () => { setIsMenuOpen(false); setShowSettings(true); };

  // --- Chat Import/Export ---
  const exportChatAsTxt = () => {
    const header = `Chat Exported on ${new Date().toLocaleString()}\nCustom Instruction: ${systemPrompt || 'None'}\n------------------------------------------\n\n`;
    const chatContent = messages.map(msg => {
      const prefix = msg.role === 'user'
        ? `[User - ${msg.model === 'gemini-2.5-flash-lite' ? 'Reasoning' : 'Chat'}]`
        : `[AI - ${msg.model === 'gemini-2.5-flash-lite' ? 'Reasoning' : 'Chat'}]`;
      let content = msg.content;
      if (msg.role === 'assistant') {
        try {
          const parsedData = JSON.parse(msg.content);
          if (parsedData && typeof parsedData.response === 'string') content = parsedData.response;
        } catch (e) { content = msg.content; }
      }
      return `${prefix}:\n${content}`;
    }).join('\n\n');
    const blob = new Blob([header + chatContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chat-export-${Date.now()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setShowExportOptions(false);
    setIsMenuOpen(false);
  };

  const exportChatAsJson = () => {
    const exportData = { chatHistory: messages };
    const jsonString = JSON.stringify(exportData, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chat-session-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setShowExportOptions(false);
    setIsMenuOpen(false);
  };

  const handleImportClick = () => { fileInputRef.current.click(); setIsMenuOpen(false); };

  const handleFileSelected = (event) => {
    const file = event.target.files[0];
    if (file && file.type === 'application/json') {
      const reader = new FileReader();
      reader.onload = (e) => { setFileToImport(e.target.result); setShowImportConfirm(true); };
      reader.readAsText(file);
    } else {
      alert('Import failed: Please select a valid .json file.');
    }
    event.target.value = null;
  };

  const confirmImport = async () => {
    if (!fileToImport) return;
    try {
      const importedData = JSON.parse(fileToImport);
      if (!importedData.chatHistory || !Array.isArray(importedData.chatHistory)) {
        throw new Error("Invalid file format: 'chatHistory' is missing or not an array.");
      }
      const newChatId = crypto.randomUUID();
      const title = importedData.chatHistory[0]?.content?.split(' ').slice(0, 5).join(' ') || 'Imported Chat';
      const res = await api.importChat(newChatId, title, importedData.chatHistory);
      setChatSessions(prev => [{ chatID: res.chatId, title: res.title, exists: true }, ...prev]);
      setActiveChatId(res.chatId);
      setShowImportConfirm(false);
      setFileToImport(null);
    } catch (error) {
      console.error('Import Error:', error);
      alert(`File integrity invalid. Import failed.\n\nDetails: ${error.message}`);
      setShowImportConfirm(false);
      setFileToImport(null);
    }
  };

  // --- Memory Export ---
  const exportMemoriesAsJson = () => {
    if (memories.length === 0) { alert('There are no memories to export.'); return; }
    const jsonString = JSON.stringify(memories, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chatbuddy-memories-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleStop = () => { if (abortControllerRef.current) abortControllerRef.current.abort(); };

  // --- Send message (new / edit / regenerate) ---
  // manual assistant edit: append a new page on the same turn, no model call
  const saveAssistantEdit = async (msg, text) => {
    const chatId = activeChatId;
    // x/y quota: assistant edits count toward the same edit cap as prompt edits
    const counts = chatTree.pageCounts(allRowsRef.current, msg.turnId, null);
    const lim = hasStarred ? BRANCH_LIMITS.EDIT_UNLOCKED : BRANCH_LIMITS.EDIT_FREE;
    if (counts.edits >= lim) {
      setEditingMsg(null);
      setPaywall({ kind: 'edit', limit: lim, unlocked: hasStarred });
      return;
    }
    setEditingMsg(null);
    setInput('');
    setReplyContext(null);
    try {
      const res = await api.editAssistantResponse(chatId, {
        turnId: msg.turnId, page: msg.page, content: text,
      });
      if (res && res.limit) {
        setPaywall({ kind: 'edit', limit: res.limit.limit, unlocked: res.limit.unlocked });
        return;
      }
      if (!res || !res.userMessage || !res.assistantMessage) return;
      allRowsRef.current = [...allRowsRef.current, res.userMessage, res.assistantMessage];
      activePagesRef.current = { ...(activePagesRef.current || {}), ...(res.activePages || {}), [res.turnId]: res.page };
      setActivePagesState(activePagesRef.current);
      refreshView(chatId);
    } catch (error) {
      console.error('editAssistantResponse failed:', error);
    }
  };

  const sendMessage = async (overrides) => {
    const _input = overrides?.input ?? input;
    if (!_input.trim() || loading) return;
    if (editingMsg && editingMsg.role === 'assistant' && !overrides?.pageKind) {
      await saveAssistantEdit(editingMsg, _input);
      return;
    }

    const _content = (!overrides?.input && replyContext?.text)
      ? buildReplyContent(replyContext.text, _input)
      : _input;

    const currentChatId = overrides?.chatId ?? activeChatId;
    const rows = allRowsRef.current;
    const isBranch = overrides?.pageKind === 'edit' || overrides?.pageKind === 'regen' || !!editingMsg;

    let turnId = overrides?.turnId || null;
    let pageKind = 'new';
    let parentPage = null;
    let pgroup = null;

    if (isBranch) {
      if (!turnId && editingMsg) turnId = editingMsg.turnId;
      // the page we branch from: edited prompt's page, or the regenerated reply's page
      const srcPage = (editingMsg && editingMsg.page) || Number(overrides?.page) || null;
      const userRow = rows.find(r => r.role === 'user' && r.turnId === turnId && (!srcPage || r.page === srcPage))
        || rows.find(r => r.role === 'user' && r.turnId === turnId);
      if (!userRow) { setEditingMsg(null); return; }
      pageKind = overrides?.pageKind || 'edit';
      parentPage = userRow.parent || null;
      // regens join the prompt's group; edits start a new group (= own page)
      pgroup = pageKind === 'regen' ? chatTree.pgroupOf(userRow) : null;
      // limit pre-check (backend enforces too); regen cap is per prompt group
      const counts = chatTree.pageCounts(rows, turnId, pgroup);
      const lim = pageKind === 'edit'
        ? (hasStarred ? BRANCH_LIMITS.EDIT_UNLOCKED : BRANCH_LIMITS.EDIT_FREE)
        : (hasStarred ? BRANCH_LIMITS.REGEN_UNLOCKED : BRANCH_LIMITS.REGEN_FREE);
      const used = pageKind === 'edit' ? counts.edits : counts.regens;
      if (used >= lim) {
        setEditingMsg(null);
        setPaywall({ kind: pageKind, limit: lim, unlocked: hasStarred });
        return;
      }
    } else {
      turnId = crypto.randomUUID();
      const ap = activePagesRef.current || {};
      const { path } = chatTree.activePath(rows, ap);
      const last = [...path].reverse().find(r => r && r.turnId && r.page);
      parentPage = last ? chatTree.pageKey(last.turnId, last.page) : null;
    }

    const page = chatTree.nextPage(rows, turnId);
    const promptId = chatTree.userIdFor(turnId, page);
    if (editingMsg) setEditingMsg(null);

    if (loading && abortControllerRef.current) abortControllerRef.current.abort();
    abortControllerRef.current = new AbortController();
    const signal = abortControllerRef.current.signal;

    const modelIndex = model === 'gemini-2.5-flash-lite' ? 1 : 0;
    setModelUsed(modelIndex === 0 ? 'chat' : 'reasoning');

    const files = pendingUploads.filter(u => u.chatId === currentChatId).map(u => u.uploadId);

    const userMessage = {
      id: promptId,
      turnId,
      page,
      parent: parentPage,
      kind: pageKind,
      pgroup: pgroup || page,
      role: 'user',
      content: _content,
      model: model,
      hasFile: files.length > 0 ? files : null,
    };

    // attach local previews to message map
    setMessageImageMap(prev => {
      const keep = prev.filter(item => item.id !== promptId);
      const added = fileImgs.concat(fileDocs).map(f => ({
        id: promptId,
        url: URL.createObjectURL(f.file),
        mimeType: f.file.type,
        fileName: f.file.name,
      }));
      return [...keep, ...added];
    });

    const assistantPlaceholderId = 'pending-' + crypto.randomUUID();
    // append user row + (empty) assistant row, switch active page, repaint whole path
    allRowsRef.current = [...rows, userMessage, { id: assistantPlaceholderId, turnId, page, role: 'assistant', content: '', model }];
    activePagesRef.current = { ...(activePagesRef.current || {}), [turnId]: page };
    setActivePagesState(activePagesRef.current);
    refreshView();

    setInput('');
    setReplyContext(null);
    setFileImgs([]);
    setFileDocs([]);
    setPendingUploads(prev => prev.filter(u => u.chatId !== currentChatId));
    setLoading(true);
    setShowRespondingIndicator(true);
    setFileName(false);

    let currentResponse = '';
    let currentThought = '';
    let limitHit = null;
    let finalAssistantId = assistantPlaceholderId;

    const updateAssistant = (content) => {
      const idx = allRowsRef.current.findIndex(r => r.id === finalAssistantId);
      if (idx !== -1) {
        const next = allRowsRef.current.slice();
        next[idx] = { ...next[idx], content };
        allRowsRef.current = next;
      }
      setMessages(prev => prev.map(m => m.id === finalAssistantId ? { ...m, content } : m));
    };

    try {
      await api.streamChat(currentChatId, {
        message: _content,
        promptId,
        turnId,
        pageKind,
        pgroup,
        activePages: activePagesRef.current,
        files,
        model: customBasicModel || model,
        modelIndex,
        developerMode,
        zoneInfo: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }, {
        token: (text) => {
          setShowRespondingIndicator(false);
          currentResponse += text;
          updateAssistant(currentResponse);
        },
        thought: (text) => {
          setShowRespondingIndicator(false);
          currentThought += text;
          setThinkingProcesses(prev => {
            const list = prev[currentChatId] || [];
            const has = list.some(t => t.id === finalAssistantId);
            const nextList = has
              ? list.map(t => t.id === finalAssistantId ? { ...t, content: currentThought } : t)
              : [...list, { id: finalAssistantId, content: currentThought }];
            return { ...prev, [currentChatId]: nextList };
          });
        },
        helper: (content) => {
          let parsed;
          try { parsed = typeof content === 'string' ? JSON.parse(content) : content; } catch (e) { return; }
          if (!parsed) return;
          if (parsed.action === 'remember' || parsed.action === 'forget' || parsed.action === 'update') {
            refreshMemories();
          }
          if (parsed.title) {
            setChatSessions(prev => prev.map(s => s.chatID === currentChatId ? { ...s, title: parsed.title } : s));
          }
          if (parsed.action === 'temp' && parsed.target && parsed.target[0]) {
            // temp memory is backend-owned; mirror locally for the current session
            setThinkingProcesses(prev => prev);
          }
        },
        done: (info) => {
          if (!info) return;
          const finalId = info.assistantId || finalAssistantId;
          const content = info.content || JSON.stringify({ action: 'none', target: '', response: currentResponse || '' });
          const thinkRows = currentThought
            ? [{ id: 'th-' + finalId, turnId, page, role: 'think', content: currentThought, forMessage: finalId }]
            : [];
          const assistantRow = {
            id: finalId, turnId, page, role: 'assistant', content,
            model: info.model || model, memoryStatus: info.memoryStatus || null,
          };
          // replace the optimistic placeholder with the real assistant row
          const withoutPlaceholder = allRowsRef.current.filter(r => r.id !== finalAssistantId);
          allRowsRef.current = [...withoutPlaceholder, ...thinkRows, assistantRow];
          activePagesRef.current = { ...activePagesRef.current, ...(info.activePages || {}), [turnId]: page };
          setActivePagesState(activePagesRef.current);
          refreshView();
          const title = info.title || 'New Chat';
          setChatSessions(prev => {
            const exists = prev.some(s => s.chatID === currentChatId);
            const updated = prev.map(s => s.chatID === currentChatId ? { ...s, title, exists: true, chat: undefined } : s);
            // keep sidebar + cache congruent with the freshly persisted title
            const list = exists ? updated : [{ chatID: currentChatId, title, exists: true }, ...updated];
            return list;
          });
        },
        limit: (info) => {
          limitHit = { ...(info || {}), kind: (info && info.kind) || pageKind };
          // backend refused before persisting — drop the optimistic user + placeholder rows
          allRowsRef.current = allRowsRef.current.filter(r => r.id !== promptId && r.id !== finalAssistantId);
          refreshView();
        },
        error: (errMsg) => { throw new Error(typeof errMsg === 'string' ? errMsg : 'Stream error'); },
      }, signal);
    } catch (error) {
      const text = error.name === 'AbortError'
        ? (currentResponse || '') + '\n\n_User cancelled the response._'
        : `❌ ${error.message === 'Failed to fetch' ? 'Network Error. Please check your internet connection.' : error.message}`;
      // keep the turn on screen with the error bubble so the user sees what happened
      const idx = allRowsRef.current.findIndex(r => r.id === finalAssistantId);
      if (idx !== -1) {
        const next = allRowsRef.current.slice();
        next[idx] = { ...next[idx], content: JSON.stringify({ action: 'none', target: '', response: text }) };
        allRowsRef.current = next;
      }
      refreshView();
    } finally {
      if (limitHit) {
        setPaywall({
          kind: limitHit.kind || pageKind,
          limit: limitHit.limit,
          unlocked: limitHit.unlocked !== undefined ? limitHit.unlocked : hasStarred,
        });
      }
      setLoading(false);
      setShowRespondingIndicator(false);
      abortControllerRef.current = null;
    }
  };

  // --- Greetings ---
  let userName = '';
  const [greetings, setGreetings] = useState();
  useEffect(() => {
    // '<><NONE><>' is the "no nickname" sentinel (same one the backend honours)
    const rawNickname = (userNickname || '').trim();
    const isNoName = rawNickname === '<><NONE><>';
    userName = isNoName ? '' : (rawNickname || userProfile?.name?.split(' ')[0] || 'legend');
    if (userName) userName = userName.charAt(0).toUpperCase() + userName.slice(1);
    const listGreetings = ['Start a Conversation', userName ? `Yo! Welcome back, ${userName}.` : 'Yo! Welcome back.'];
    setGreetings(listGreetings[Math.floor(Math.random() * listGreetings.length)]);
  }, [userProfile, userNickname]);

  const [noChatGreet, setNoChatGreet] = useState();
  useEffect(() => { setNoChatGreet(greetings); }, [greetings]);

  const scrollToBottom = () => {
    if (loading || tapBottom) chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };
  useEffect(() => {
    scrollToBottom();
    const timer = setTimeout(() => { setTapBottom(false); }, 100);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tapBottom]);

  const memoryUsagePercent = (memories.join('\n').length / (2000 * 4)) * 100;
  const MEMORY_LIMIT_CHARS = 2000 * 4;

  const isMobileDevice = () => /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  const regenerateResponse = (msg) => {
    if (loading) return;
    const rows = allRowsRef.current;
    let turnId = msg.turnId;
    if (!turnId) {
      const idx = rows.findIndex(m => m.id === msg.id);
      if (idx !== -1) {
        const preceding = [...rows.slice(0, idx)].reverse().find(m => m.role === 'user');
        turnId = preceding && preceding.turnId;
      }
    }
    if (!turnId) return;
    // the prompt being regenerated (same turn can hold several prompts via edits)
    const userRow = rows.find(r => r.role === 'user' && r.turnId === turnId && r.page === msg.page)
      || rows.find(r => r.role === 'user' && r.turnId === turnId);
    if (!userRow) return;
    setModel(userRow.model || model);
    // append a new page to the same turn — nothing is nuked
    sendMessage({ input: userRow.content, turnId, pageKind: 'regen', page: userRow.page, chatId: activeChatId });
  };

  // branch switcher: flip active page for a turn, persist, repaint
  const switchPage = useCallback(async (turnId, page) => {
    const ap = { ...(activePagesRef.current || {}), [turnId]: page };
    activePagesRef.current = ap;
    setActivePagesState(ap);
    refreshView();
    try { await api.setActivePage(activeChatId, { [turnId]: page }); } catch (e) { /* local switch still holds */ }
  }, [activeChatId, refreshView]);

  const startEditMessage = (msg) => {
    if (loading) return;
    setEditingMsg(msg);
    setReplyContext(null);
    if (msg.role === 'assistant') {
      // manual assistant edit: edit plain response text, saved as a branch page
      let text = msg.content || '';
      try {
        const p = JSON.parse(text);
        if (p && typeof p.response === 'string') text = p.response;
      } catch (e) { /* not JSON — edit raw */ }
      setInput(text);
      return;
    }
    const parsed = parseReplyContent(msg.content);
    if (parsed) { setReplyContext({ text: parsed.quoted }); setInput(parsed.prompt); }
    else { setInput(msg.content); }
  };

  const cancelEdit = () => { setEditingMsg(null); setReplyContext(null); setInput(''); };

  const handleKeyPress = (e) => {
    if (e.key === 'Escape' && editingMsg) { e.preventDefault(); cancelEdit(); return; }
    if (e.key === 'Escape' && replyContext) { e.preventDefault(); setReplyContext(null); return; }
    if (e.key === 'Enter') {
      if (!isMobileDevice() && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    }
  };

  const resizeImageIfNeeded = async (file) => {
    if (!file.type.startsWith('image/')) return file;
    const img = await new Promise((resolve, reject) => {
      const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = URL.createObjectURL(file);
    });
    const MAX_W = 1280, MAX_H = 720;
    if (img.width <= MAX_W && img.height <= MAX_H) return file;
    const ratio = Math.min(MAX_W / img.width, MAX_H / img.height, 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * ratio);
    canvas.height = Math.round(img.height * ratio);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, file.type || 'image/jpeg', 0.9));
    return blob ? new File([blob], file.name, { type: blob.type }) : file;
  };

  const uploadImg = async (filesWithId) => {
    setUploading(true);
    filesWithId.forEach(({ file }) => { if (!file.type.includes('image')) setFileName(file.name); });
    try {
      const processed = await Promise.all(filesWithId.map(async ({ file }) => ({ file: await resizeImageIfNeeded(file) })));
      const res = await api.uploadFiles(activeChatId, processed.map(p => p.file));
      const results = res.files || [];
      const newUploads = results.map((result, index) => ({
        chatId: activeChatId,
        uploadId: result.uploadId,
        name: result.fileName,
        mimeType: result.mimeType,
        tempId: filesWithId[index]?.id,
      }));
      setPendingUploads(prev => [...prev, ...newUploads]);
      setFileImgs(prev => prev.map(item => filesWithId.some(f => f.id === item.id) ? { ...item, isUploading: false } : item));
      setFileDocs(prev => prev.map(item => filesWithId.some(f => f.id === item.id) ? { ...item, isUploading: false } : item));
    } catch (error) {
      console.error('Upload error: ', error);
      alert(`Failed to upload file:\n${error.message}`);
      setFileImgs(prev => prev.filter(item => !filesWithId.some(f => f.id === item.id)));
      setFileDocs(prev => prev.filter(item => !filesWithId.some(f => f.id === item.id)));
    } finally {
      setUploading(false);
    }
  };

  const handleDocFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    e.target.value = null;
    const validDocTypes = ['text/plain', 'text/markdown'];
    setShowAddFiles(false);
    const validFiles = files.filter(file => validDocTypes.includes(file.type));
    if (validFiles.length !== files.length) {
      alert('Some files were invalid. Please select valid documents (TXT, MD).');
      if (validFiles.length === 0) return;
    }
    if (fileDocs.length + validFiles.length > 10) { alert('You can upload a maximum of 10 files.'); return; }
    const newFiles = validFiles.map(file => ({ id: crypto.randomUUID(), file, isUploading: true }));
    setFileDocs(prev => [...prev, ...newFiles]);
    uploadImg(newFiles);
  };

  const handleImgUpload = () => fileImgInputRef.current?.click();
  const handleImgFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    e.target.value = null;
    const validFiles = files.filter(file => file.type.startsWith('image/'));
    if (validFiles.length !== files.length) {
      alert('Some files were invalid. Please select valid image files (JPG, PNG, etc.).');
      if (validFiles.length === 0) return;
    }
    if (fileImgs.length + validFiles.length > 10) { alert('You can upload a maximum of 10 images.'); return; }
    const newFiles = validFiles.map(file => ({ id: crypto.randomUUID(), file, isUploading: true }));
    setFileImgs(prev => [...prev, ...newFiles]);
    setShowAddFiles(false);
    uploadImg(newFiles);
  };

  const handlePaste = async (e) => {
    const items = e.clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image') !== -1) {
        e.preventDefault();
        const file = items[i].getAsFile();
        if (file) await handlePastedOrDroppedImage(file);
      }
    }
  };

  const handleDragOver = (e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(true); };
  const handleDragLeave = (e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(false); };
  const handleDrop = async (e) => {
    e.preventDefault(); e.stopPropagation(); setIsDragging(false);
    const files = e.dataTransfer.files;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('image/')) { await handlePastedOrDroppedImage(file); break; }
    }
  };

  const handlePastedOrDroppedImage = async (file) => {
    if (fileImgs.length >= 10) { alert('Maximum 10 images allowed.'); return; }
    if (!file.type.startsWith('image/')) { alert('Please select a valid image file (JPG, PNG, etc.).'); return; }
    const newFile = { id: crypto.randomUUID(), file, isUploading: true };
    setFileImgs(prev => [...prev, newFile]);
    setShowAddFiles(false);
    uploadImg([newFile]);
  };

  // --- Chat list mutations ---
  const handleRenameChat = useCallback(async (chatId, newTitle) => {
    const prevTitle = chatSessions.find(s => s.chatID === chatId)?.title;
    setChatSessions(prev => prev.map(s => s.chatID === chatId ? { ...s, title: newTitle } : s));
    try {
      const res = await Promise.race([
        api.renameChat(chatId, newTitle),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Rename timeout')), 10000)),
      ]);
      if (res && res.title) {
        setChatSessions(prev => prev.map(s => s.chatID === chatId ? { ...s, title: res.title } : s));
      }
    } catch (e) {
      console.error('rename failed:', e);
      if (prevTitle !== undefined) {
        setChatSessions(prev => prev.map(s => s.chatID === chatId ? { ...s, title: prevTitle } : s));
      }
    }
  }, [chatSessions]);

  const handleDeleteChat = useCallback(async (chatId) => {
    setChatSessions(prev => prev.filter(s => s.chatID !== chatId));
    if (activeChatId === chatId) {
      setActiveChatId(crypto.randomUUID());
    }
    try { await api.deleteChat(chatId); } catch (e) { console.error('deleteChat failed:', e); }
  }, [activeChatId]);

  const createNewChat = useCallback(() => {
    if (loading) { setShowNotAvailablePopup(true); return; }
    const newChatId = crypto.randomUUID();
    setChatSessions(prev => [{ chatID: newChatId, title: 'New Chat', chat: [] }, ...prev]);
    allRowsRef.current = [];
    activePagesRef.current = {};
    setActivePagesState({});
    setPageMeta({});
    setMessages([]);
    setMessageImageMap([]);
    chatLoadSeqRef.current++;
    setIsChatLoading(false);
    setActiveChatId(newChatId);
    if (!isDesktop) setIsSidebarOpen(false);
  }, [loading, isDesktop]);

  const lastBubble = () => {
    if (messages.length > 0) return messages[messages.length - 1].id;
    return null;
  };

  // --- Render ---
  if (isCheckingLogin) return <div></div>;
  if (!isAuthenticated) return <Login handleLogin={handleLogin} />;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5 }}
      className="min-h-dvh font-medium max-w-[100vw] select-none bg-gray-50 dark:bg-[rgb(25,25,25)] flex font-sans">
      <Sidebar
        chatSessions={chatSessions}
        activeChatId={activeChatId}
        setActiveChatId={setActiveChatId}
        setChatSessions={setChatSessions}
        isSidebarOpen={isSidebarOpen}
        setIsSidebarOpen={setIsSidebarOpen}
        isDesktop={isDesktop}
        handleSettingsClick={handleSettingsClick}
        handleImportClick={handleImportClick}
        setShowExportOptions={setShowExportOptions}
        loading={loading}
        setShowNotAvailablePopup={setShowNotAvailablePopup}
        glassMode={glassMode}
        onRenameChat={handleRenameChat}
        onDeleteChat={handleDeleteChat}
        onNewChat={createNewChat}
      />
      <main className={`flex-1 w-full flex flex-col transition-all bg-white dark:bg-[rgb(25,25,25)] duration-300 ${isSidebarOpen && 'lg:ml-[20rem]'}`}>
        <Header
          model={model}
          handleModelToggle={handleModelToggle}
          isMenuOpen={isMenuOpen}
          setIsMenuOpen={setIsMenuOpen}
          toggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          glassMode={glassMode}
          isSidebarOpen={isSidebarOpen}
        />
        <input type="file" ref={fileInputRef} onChange={handleFileSelected} accept="application/json" className="hidden" />
        <input type="file" ref={memoryFileInputRef} onChange={() => { }} accept="application/json" className="hidden" />

        <Modals
          userProfile={userProfile}
          showImportExportOptions={showImportExportOptions}
          setShowImportExportOptions={setShowImportExportOptions}
          handleImportClick={handleImportClick}
          setShowExportOptions={setShowExportOptions}
          showExportOptions={showExportOptions}
          exportChatAsTxt={exportChatAsTxt}
          exportChatAsJson={exportChatAsJson}
          showImportConfirm={showImportConfirm}
          setShowImportConfirm={setShowImportConfirm}
          confirmImport={confirmImport}
          setFileToImport={setFileToImport}
          exportMemoriesAsJson={exportMemoriesAsJson}
          showMemories={showMemories}
          setShowMemories={setShowMemories}
          memories={memories}
          memoryUsagePercent={memoryUsagePercent}
          MEMORY_LIMIT_CHARS={MEMORY_LIMIT_CHARS}
          deleteMemory={deleteMemory}
          showOptions={showOptions}
          setShowOptions={setShowOptions}
          apiKey={apiKey}
          setApiKey={setApiKey}
          customEndpointUrl={customEndpointUrl}
          setCustomEndpointUrl={setCustomEndpointUrl}
          customBasicModel={customBasicModel}
          setCustomBasicModel={setCustomBasicModel}
          webSearch={webSearch}
          setWebSearch={setWebSearch}
          tinyfishKey={tinyfishKey}
          setTinyfishKey={setTinyfishKey}
          developerMode={developerMode}
          setDeveloperMode={setDeveloperMode}
          contextWindowIndex={contextWindowIndex}
          setContextWindowIndex={setContextWindowIndex}
          setShowResetConfirm={setShowResetConfirm}
          showResetConfirm={showResetConfirm}
          handleResetApp={handleResetApp}
          showSettings={showSettings}
          setShowSettings={setShowSettings}
          showAbout={showAbout}
          setShowAbout={setShowAbout}
          handleOptionsClick={handleOptionsClick}
          handleMemoriesClick={handleMemoriesClick}
          exportAppData={() => alert('App data export has moved — chats are now split on Google Drive.')}
          showNotAvailablePopup={showNotAvailablePopup}
          setShowNotAvailablePopup={setShowNotAvailablePopup}
          showPersonalization={showPersonalization}
          setShowPersonalization={setShowPersonalization}
          userNickname={userNickname}
          setUserNickname={setUserNickname}
          systemPrompt={systemPrompt}
          setSystemPrompt={setSystemPrompt}
          handleImportAppDataClick={() => alert('App data import has moved — chats are now split on Google Drive.')}
          showImportAppDataConfirm={false}
          setShowImportAppDataConfirm={() => { }}
          confirmImportAppData={() => { }}
          isAuthenticated={isAuthenticated}
          handleLogin={handleLogin}
          handleLogout={handleLogout}
          showMergeConflict={showMergeConflict}
          setShowMergeConflict={setShowMergeConflict}
          handleOverwriteLocal={handleOverwriteLocal}
          handleOverwriteRemote={handleOverwriteRemote}
          glassMode={glassMode}
          setGlassMode={setGlassMode}
        />

        <PaywallModal
          paywall={paywall}
          repos={githubRepos}
          onClose={() => setPaywall(null)}
          onUnlocked={() => setHasStarred(true)}
        />

        <ChatLog
          messages={messages}
          regenerateResponse={regenerateResponse}
          editingMsg={editingMsg}
          startEditMessage={startEditMessage}
          pageMeta={pageMeta}
          switchPage={switchPage}
          thinkingProcesses={thinkingProcesses[activeChatId] || []}
          loadingChat={isChatLoading}
          messageImageMap={messageImageMap}
          getTextToRender={getTextToRender}
          loading={showRespondingIndicator}
          loadingFinished={loading}
          modelUsed={modelUsed}
          chatEndRef={chatEndRef}
          noChatGreet={noChatGreet}
          setModel={setModel}
          systemPrompt={systemPrompt}
          setTapBottom={setTapBottom}
          setIsViewingBottom={setIsViewingBottom}
          activeChatId={activeChatId}
          setShowMemories={setShowMemories}
          chatHasMessages={messages.length > 0}
          fileImgs={fileImgs}
          fileDocs={fileDocs}
          lastBubble={lastBubble}
          replyContext={replyContext}
          setReplyContext={setReplyContext}
        />

        <MessageInput
          input={input}
          setInput={setInput}
          handleKeyPress={handleKeyPress}
          handlePaste={handlePaste}
          sendMessage={() => sendMessage()}
          loading={loading}
          uploading={uploading}
          model={model}
          handleModelToggle={handleModelToggle}
          editingMsg={editingMsg}
          cancelEdit={cancelEdit}
          replyContext={replyContext}
          setReplyContext={setReplyContext}
          isDragging={isDragging}
          handleDragOver={handleDragOver}
          handleDragLeave={handleDragLeave}
          handleDrop={handleDrop}
          isViewingBottom={isViewingBottom}
          setTapBottom={setTapBottom}
          fileImgs={fileImgs}
          setFileImgs={setFileImgs}
          setUploadedImages={setPendingUploads}
          fileImgInputRef={fileImgInputRef}
          fileDocs={fileDocs}
          setFileDocs={setFileDocs}
          setFileName={setFileName}
          fileDocInputRef={fileDocInputRef}
          showAddFiles={showAddFiles}
          setShowAddFiles={setShowAddFiles}
          handleDocFileChange={handleDocFileChange}
          handleImgUpload={handleImgUpload}
          handleImgFileChange={handleImgFileChange}
          handleStop={handleStop}
          glassMode={glassMode}
        />
      </main>
    </motion.div>
  );
}
