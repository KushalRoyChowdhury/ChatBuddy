import React, { useState, useRef, useEffect, useCallback } from 'react';
import * as pako from 'pako';
import { useInView, motion } from 'framer-motion';
import Header from './components/Header';
import ChatLog from './components/ChatLog';
import MessageInput from './components/MessageInput';
import Modals from './components/Modals';
import Sidebar from './components/Sidebar';
import useMediaQuery from './hooks/useMediaQuery';
import Login from './components/Login';
import { buildReplyContent, parseReplyContent } from './replyContext';

const compress = (string, level) => {
  const compressed = pako.gzip(string, { level });
  return btoa(String.fromCharCode.apply(null, compressed));
};

const decompress = (base64String) => {
  // atob decodes the base64 string back to a binary string.
  const binaryString = atob(base64String);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  // Decompress and return as a string, ready for JSON.parse()
  return pako.ungzip(bytes, { to: 'string' });
};

// Computes a hash of a string so we can detect whether the sync payload changed.
const computeHash = async (string) => {
  if (window.crypto && window.crypto.subtle) {
    const encoded = new TextEncoder().encode(string);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback: FNV-1a 32-bit (for non-secure contexts where subtle isn't available)
  let hash = 0x811c9dc5;
  for (let i = 0; i < string.length; i++) {
    hash ^= string.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
};



// --- Application Constants ---
const MEMORY_LIMIT_CHARS = 2000 * 4;
const TEMP_MEMORY_LIMIT_CHARS = 1500 * 4;
const BACKEND_URL = `${process.env.REACT_APP_BACKEND_URL}`;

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

export default function App() {
  useEffect(() => { fetch(`${BACKEND_URL}/health`, { method: 'GET' }) }, []);

  const isDesktop = useMediaQuery('(min-width: 1024px)');

  // --- State Management ---
  const [chatSessions, setChatSessions] = useState(() => {
    try {
      const saved = localStorage.getItem('chatSessions');
      if (!saved) return [];

      try {
        return JSON.parse(decompress(saved)) || [];
      } catch {
        return JSON.parse(saved) || [];
      }
    } catch {
      return [];
    }
  });
  const [activeChatId, setActiveChatId] = useState(() => sessionStorage.getItem('activeChatId') || crypto.randomUUID());
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [model, setModel] = useState(() => sessionStorage.getItem('selectedModel') || 'gemma-3-27b-it');
  const [systemPrompt, setSystemPrompt] = useState(() => localStorage.getItem('systemPrompt') || '');
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('geminiApiKey') || '');
  const [customEndpointUrl, setCustomEndpointUrl] = useState(() => localStorage.getItem('customEndpointUrl') || '');
  const [customBasicModel, setCustomBasicModel] = useState(() => localStorage.getItem('customBasicModel') || '');

  const [contextWindowIndex, setContextWindowIndex] = useState(() => 0);
  const [memories, setMemories] = useState(() => {
    try {
      const saved = localStorage.getItem('chatMemories');
      if (!saved) return [];

      try {
        return JSON.parse(decompress(saved)) || [];
      } catch {
        return JSON.parse(saved) || [];
      }
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(false);
  const [editingMsg, setEditingMsg] = useState(null); // user message being edited
  const [replyContext, setReplyContext] = useState(null); // { text } quoted selection
  const [showRespondingIndicator, setShowRespondingIndicator] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isViewingBottom, setIsViewingBottom] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(isDesktop);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userProfile, setUserProfile] = useState(null);
  const [showMergeConflict, setShowMergeConflict] = useState(false);




  // --- New/Modified State ---
  const [tempMemories, setTempMemories] = useState(() => {
    try {
      const data = localStorage.getItem('chatTempMemories');
      if (!data) return [];
      try {
        return JSON.parse(decompress(data)) || [];
      } catch {
        return JSON.parse(data) || [];
      }
    } catch {
      return [];
    }
  });

  const [thinkingProcesses, setThinkingProcesses] = useState(() => {
    try {
      const data = localStorage.getItem('thinkingProcesses');
      if (!data) return {};
      try {
        return JSON.parse(decompress(data)) || {};
      } catch {
        return JSON.parse(data) || {};
      }
    } catch {
      return {};
    }
  });

  const [uploadedImages, setUploadedImages] = useState(() => {
    try {
      const saved = localStorage.getItem('uploadedImages');
      if (!saved) return [];

      let parsed;
      try {
        parsed = JSON.parse(decompress(saved)) || [];
      } catch {
        parsed = JSON.parse(saved) || [];
      }

      const now = Date.now();
      const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;

      const filtered = parsed.filter(obj => {
        if (!obj || !obj.saved) return false;

        const diff = now - new Date(obj.saved).getTime();
        return diff < TWENTY_FOUR_HOURS;
      });

      return filtered;
    } catch {
      return [];
    }
  });



  const [messageImageMap, setMessageImageMap] = useState(() => {
    try {
      const saved = localStorage.getItem('messageImageMap');
      if (!saved) return [];

      let parsed;
      try {
        parsed = JSON.parse(decompress(saved)) || [];
      } catch {
        parsed = JSON.parse(saved) || [];
      }

      const now = Date.now();
      const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;

      const filtered = parsed.filter(obj => {
        if (!obj.saved) return false;
        const diff = now - new Date(obj.saved).getTime();
        return diff < TWENTY_FOUR_HOURS;
      });

      return filtered;
    } catch {
      return [];
    }
  });


  // UI-related state
  const [showOptions, setShowOptions] = useState(false);
  const [showMemories, setShowMemories] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);



  const [showImportExportOptions, setShowImportExportOptions] = useState(false);
  const [showExportOptions, setShowExportOptions] = useState(false);
  const [showImportConfirm, setShowImportConfirm] = useState(false);
  const [fileToImport, setFileToImport] = useState(null);
  const [showMemoriesImportExport, setShowMemoriesImportExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [modelUsed, setModelUsed] = useState("");
  const [showAddFiles, setShowAddFiles] = useState(false);
  const [fileImgs, setFileImgs] = useState([]);
  const [fileDocs, setFileDocs] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileDocInputRef = useRef(null);

  const [tapBottom, setTapBottom] = useState();
  const [fileName, setFileName] = useState(false);
  const [showNotAvailablePopup, setShowNotAvailablePopup] = useState(false);
  const [showPersonalization, setShowPersonalization] = useState(false);
  const [userNickname, setUserNickname] = useState(() => localStorage.getItem('userNickname') || '');
  const [showImportAppDataConfirm, setShowImportAppDataConfirm] = useState(false);
  const [appDataToImport, setAppDataToImport] = useState(null);
  const [isCheckingLogin, setIsCheckingLogin] = useState(true);
  const [glassMode, setGlassMode] = useState(() => (localStorage.getItem('glass') === '1' ? true : false) || false);

  useEffect(() => { localStorage.setItem('glass', glassMode ? '1' : '0'); }, [glassMode]);



  // Refs
  const chatEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const memoryFileInputRef = useRef(null);
  const fileImgInputRef = useRef(null);
  const appDataFileInputRef = useRef(null);
  const previousActiveChatIdRef = useRef();
  const lastSyncedHashRef = useRef(null);

  // --- Data Sync ---
  const saveDataToDrive = useCallback(async () => {
    if (!isAuthenticated) return;

    const appData = {
      chatSessions,
      systemPrompt,
      apiKey,
      memories,
      tempMemories,
      thinkingProcesses,
      uploadedImages,
      messageImageMap,
      userNickname,
      customEndpointUrl,
      customBasicModel,
      contextWindowIndex
    };

    try {
      const jsonString = JSON.stringify(appData);
      const hash = await computeHash(jsonString);

      // Payload is identical to the last synced one: skip the drive write.
      if (lastSyncedHashRef.current === hash) return;

      const data = pako.gzip(jsonString, { level: 9 });

      sessionStorage.setItem('needRead', 'true');

      const response = await fetch(`${BACKEND_URL}/api/drive/write`,
        {
          method: 'POST',
          headers: {
            'Content-Encoding': 'gzip',
            'Content-Type': 'application/octet-stream'
          },
          body: data,
          credentials: 'include'
        }
      );

      // Only cache the hash after a successful write so failures retry next cycle.
      if (response.ok) {
        lastSyncedHashRef.current = hash;
      }
    } catch (error) {
      console.error('Error saving data to Google Drive:', error);
    }
  }, [isAuthenticated, chatSessions, model, systemPrompt, apiKey, memories, tempMemories, thinkingProcesses, uploadedImages, messageImageMap, userNickname, customEndpointUrl, customBasicModel, contextWindowIndex]);


  // --- State Persistence Effects ---
  useEffect(() => { localStorage.setItem('chatSessions', compress(JSON.stringify(chatSessions), 9)); }, [chatSessions]);
  useEffect(() => { sessionStorage.setItem('activeChatId', activeChatId); }, [activeChatId]);
  useEffect(() => { sessionStorage.setItem('selectedModel', model); }, [model]);
  useEffect(() => { localStorage.setItem('systemPrompt', systemPrompt); }, [systemPrompt]);
  useEffect(() => { localStorage.setItem('geminiApiKey', apiKey); }, [apiKey]);

  useEffect(() => { localStorage.setItem('customEndpointUrl', customEndpointUrl); }, [customEndpointUrl]);
  useEffect(() => { localStorage.setItem('customBasicModel', customBasicModel); }, [customBasicModel]);
  useEffect(() => { localStorage.setItem('chatMemories', compress(JSON.stringify(memories), 6)); }, [memories]);
  useEffect(() => { localStorage.setItem('userNickname', userNickname); }, [userNickname]);

  useEffect(() => {
    if (activeChatId) {
      const activeChat = chatSessions.find(session => session.chatID === activeChatId);
      if (activeChat) {
        setMessages(activeChat.chat);
      } else {
        setMessages([]);
      }
    } else {
      setMessages([]);
    }
  }, [activeChatId, chatSessions]);

  useEffect(() => {
    setReplyContext(null);
  }, [activeChatId]);

  useEffect(() => {
    if (chatSessions.length === 0) {
      const newChatId = crypto.randomUUID();
      setActiveChatId(newChatId);
      setChatSessions([{ chatID: newChatId, title: 'New Chat', chat: [] }]);
    }
  }, [chatSessions.length]);

  useEffect(() => {
    setIsSidebarOpen(isDesktop);
  }, [isDesktop]);

  // --- Modified Persistence ---
  useEffect(() => { localStorage.setItem('chatTempMemories', compress(JSON.stringify(tempMemories), 8)); }, [tempMemories]);
  useEffect(() => { localStorage.setItem('thinkingProcesses', compress(JSON.stringify(thinkingProcesses), 9)); }, [thinkingProcesses]);
  useEffect(() => {
    localStorage.setItem('uploadedImages', compress(JSON.stringify(uploadedImages), 9));
  }, [uploadedImages]); // Stores the image URI
  useEffect(() => {
    localStorage.setItem('messageImageMap', compress(JSON.stringify(messageImageMap), 9));
  }, [messageImageMap]); // Stores the image data to show in chat.

  const isBottomAtView = useInView(chatEndRef);

  useEffect(() => {
    if (isBottomAtView) {
      setIsViewingBottom(true);
    } else {
      setIsViewingBottom(false);
    }
  }, [isBottomAtView]);

  let hasRun = useRef(null);

  useEffect(() => {
    if (hasRun.current) return;
    hasRun.current = true;

    const checkAuthStatus = async () => {
      try {
        setIsCheckingLogin(true);
        const response = await fetch(`${BACKEND_URL}/auth/status`, { credentials: 'include' });
        const data = await response.json();
        setIsAuthenticated(data.isAuthenticated);
        setIsCheckingLogin(false);
        if (data.isAuthenticated) {

          const userResponse = await fetch(`${BACKEND_URL}/auth/user`, { credentials: 'include' });
          if (userResponse.ok) {
            const profileData = await userResponse.json();
            setUserProfile(profileData);
          }

          if (sessionStorage.getItem('needRead') === 'false') return;

          const driveResponse = await fetch(`${BACKEND_URL}/api/drive/read`, { credentials: 'include' });
          if (driveResponse.ok) {
            const driveData = await driveResponse.json();

            setChatSessions(driveData.data.chatSessions || []);
            setSystemPrompt(driveData.data.systemPrompt || '');
            setApiKey(driveData.data.apiKey || '');
            setMemories(driveData.data.memories || []);
            setTempMemories(driveData.data.tempMemories || []);
            setThinkingProcesses(driveData.data.thinkingProcesses || {});
            setUploadedImages(() => {
              const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
              const now = Date.now();

              const incoming = driveData.data.uploadedImages || [];

              return Array.isArray(incoming)
                ? incoming.filter(obj => {
                  if (!obj.saved || typeof obj.saved !== "string" || obj.saved.trim() === "") return false;
                  const diff = now - new Date(obj.saved).getTime();
                  return diff < TWENTY_FOUR_HOURS;
                })
                : [];
            });

            setMessageImageMap(() => {
              const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
              const now = Date.now();

              const incoming = driveData.data.messageImageMap || [];

              return Array.isArray(incoming)
                ? incoming.filter(obj => {
                  if (!obj.saved || typeof obj.saved !== "string" || obj.saved.trim() === "") return false;
                  const diff = now - new Date(obj.saved).getTime();
                  return diff < TWENTY_FOUR_HOURS;
                })
                : [];
            });
            setUserNickname(driveData.data.userNickname || '');
            setCustomEndpointUrl(driveData.data.customEndpointUrl || '');
            setCustomBasicModel(driveData.data.customBasicModel || '');

            if (driveData.data.contextWindowIndex !== undefined) setContextWindowIndex(driveData.data.contextWindowIndex);

          }
        }
      } catch (error) {
        console.error('Error during initial data load:', error);
      }
    };
    checkAuthStatus();

    const purgeExpiredImages = () => {
      const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
      const now = Date.now();

      setMessageImageMap(prev =>
        prev.filter(obj => {
          if (!obj.saved) return false;
          const diff = now - new Date(obj.saved).getTime();
          return diff < TWENTY_FOUR_HOURS;
        })
      );
    };

    const interval = setInterval(purgeExpiredImages, 10000);
    purgeExpiredImages();

    return () => clearInterval(interval);

  }, []);

  // --- Data Sync Interval ---
  const saveDataToDriveRef = useRef(saveDataToDrive);

  useEffect(() => {
    saveDataToDriveRef.current = saveDataToDrive;
  }, [saveDataToDrive]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (saveDataToDriveRef.current) {
        saveDataToDriveRef.current();
      }
    }, 5000);

    return () => clearInterval(interval);
  }, []);


  // --- Event Handlers & Logic ---
  const handleResetApp = async () => {
    try {
      await fetch(`${BACKEND_URL}/auth/logout`, { credentials: 'include' });
      const glass = localStorage.getItem('glass');
      localStorage.clear();
      localStorage.setItem('glass', glass);
      setIsAuthenticated(false);
    } catch (error) {
      console.error('Error logging out:', error);
    }
    setChatSessions([]);
    setMessages([]);
    setMemories([]);
    setTempMemories([]);
    setThinkingProcesses({}); // Clear thinking processes
    setSystemPrompt('');
    setApiKey('');
    setModel('gemma-3-27b-it');
    localStorage.clear();
    setShowResetConfirm(false);
    setShowOptions(false);
    window.location.reload();
  };

  const handleOverwriteLocal = async () => {

  };

  const handleOverwriteRemote = () => {
    saveDataToDrive();
    setShowMergeConflict(false);
  };

  const deleteMemory = (memToDelete) => {
    setMemories(prevMemories => prevMemories.filter(mem => mem !== memToDelete));
  };

  const handleModelToggle = () => {
    setModel(prev => prev === 'gemini-2.5-flash-lite' ? 'gemma-3-27b-it' : 'gemini-2.5-flash-lite');
  };

  const handleLogin = () => {
    window.location.href = `${BACKEND_URL}/auth/google`;
  };

  const handleLogout = async () => {
    try {
      await fetch(`${BACKEND_URL}/auth/logout`, { credentials: 'include' });
      const glass = localStorage.getItem('glass');
      localStorage.clear();
      localStorage.setItem('glass', glass);
      sessionStorage.clear();
      setIsAuthenticated(false);
    } catch (error) {
      console.error('Error logging out:', error);
    }
  };

  const handleOptionsClick = () => {
    setIsMenuOpen(false);
    setShowOptions(true);
  };

  const handleMemoriesClick = () => {
    setIsMenuOpen(false);
    setShowMemories(true);
  };

  const handleSettingsClick = () => {
    setIsMenuOpen(false);
    setShowSettings(true);
  };

  const exportAppData = () => {
    const appData = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === 'glass') continue;
      appData[key] = localStorage.getItem(key);
    }
    const jsonString = JSON.stringify(appData, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chatbuddy-app-data-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleImportAppDataClick = () => {
    appDataFileInputRef.current.click();
  };

  const handleAppDataFileSelected = (event) => {
    const file = event.target.files[0];
    if (file && file.type === 'application/json') {
      const reader = new FileReader();
      reader.onload = (e) => {
        const content = e.target.result;
        setAppDataToImport(content);
        setShowImportAppDataConfirm(true);
      };
      reader.readAsText(file);
    } else {
      alert("Import failed: Please select a valid .json file.");
    }
    event.target.value = null;
  };

  const confirmImportAppData = () => {
    if (!appDataToImport) return;
    try {
      const importedData = JSON.parse(appDataToImport);
      for (const key in importedData) {
        if (Object.hasOwnProperty.call(importedData, key)) {
          localStorage.setItem(key, importedData[key]);
        }
      }
      setShowImportAppDataConfirm(false);
      setAppDataToImport(null);
      sessionStorage.setItem('needRead', 'false');
      window.location.reload();
    } catch (error) {
      console.error("App Data Import Error:", error);
      alert(`App data import failed: ${error.message}`);
      setShowImportAppDataConfirm(false);
      setAppDataToImport(null);
    }
  };

  // --- Chat Import/Export Functions ---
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
          if (parsedData && typeof parsedData.response === 'string') {
            content = parsedData.response;
          }
        } catch (e) {
          content = msg.content;
        }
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
    const exportData = {
      chatHistory: messages,
    };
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

  const handleImportClick = () => {
    fileInputRef.current.click();
    setIsMenuOpen(false);
  };

  const handleFileSelected = (event) => {
    const file = event.target.files[0];
    if (file && file.type === 'application/json') {
      const reader = new FileReader();
      reader.onload = (e) => {
        const content = e.target.result;
        setFileToImport(content);
        setShowImportConfirm(true);
      };
      reader.readAsText(file);
    } else {
      alert("Import failed: Please select a valid .json file.");
    }
    event.target.value = null;
  };

  const confirmImport = () => {
    if (!fileToImport) return;
    const backupPrompt = systemPrompt;
    try {
      const importedData = JSON.parse(fileToImport);
      if (!importedData.chatHistory || !Array.isArray(importedData.chatHistory)) {
        throw new Error("Invalid file format: 'chatHistory' is missing or not an array.");
      }
      const newChatId = crypto.randomUUID();
      const newChatSession = {
        chatID: newChatId,
        title: importedData.chatHistory[0]?.content.split(' ').slice(0, 5).join(' ') || 'New Chat',
        chat: importedData.chatHistory
      };
      setChatSessions(prevSessions => [...prevSessions, newChatSession]);
      setActiveChatId(newChatId);
      setSystemPrompt(importedData.systemPrompt || '');
      setThinkingProcesses(prev => ({ ...prev, [newChatId]: [] }));
      setShowImportConfirm(false);
      setFileToImport(null);
    } catch (error) {
      console.error("Import Error:", error);
      alert(`File integrity invalid. Import failed.\n\nDetails: ${error.message}`);
      setSystemPrompt(backupPrompt);
      setShowImportConfirm(false);
      setFileToImport(null);
    }
  };

  // --- Memory Import/Export Functions ---
  const exportMemoriesAsJson = () => {
    if (memories.length === 0) {
      alert("There are no memories to export.");
      return;
    }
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
    setShowMemoriesImportExport(false);
  };

  const handleImportMemoriesClick = () => {
    memoryFileInputRef.current.click();
  };

  const handleMemoryFileSelected = (event) => {
    const file = event.target.files[0];
    if (file && file.type === 'application/json') {
      const reader = new FileReader();
      reader.onload = (e) => {
        const jsonString = e.target.result;
        try {
          const importedMemories = JSON.parse(jsonString);
          if (!Array.isArray(importedMemories)) {
            throw new Error("Invalid format: The JSON file must contain an array of strings.");
          }
          const existingMemoriesSet = new Set(memories);
          const newUniqueMemories = importedMemories.filter(mem =>
            typeof mem === 'string' && mem.trim() !== '' && !existingMemoriesSet.has(mem)
          );
          if (newUniqueMemories.length > 0) {
            setMemories(prevMemories => [...prevMemories, ...newUniqueMemories]);
          } else {
            alert("Import complete. No new memories were found to add.");
          }
          setShowMemoriesImportExport(false);
        } catch (error) {
          console.error("Memory Import Error:", error);
          alert(`Memory import failed: ${error.message}`);
        }
      };
      reader.readAsText(file);
    } else {
      alert("Import failed: Please select a valid .json file.");
    }
    event.target.value = null;
  };


  const abortControllerRef = useRef(null);

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const sendMessage = async (overrides) => {
    const _input = overrides?.input ?? input;
    const _messages = overrides?.messages ?? messages;
    if ((!_input.trim()) || loading) return;

    // If the user quoted earlier text, fold it into the stored/sent prompt.
    const _content = (!overrides?.input && replyContext?.text)
      ? buildReplyContent(replyContext.text, _input)
      : _input;

    // editing mode: nuke the edited user msg (+ everything after, incl assistant reply) and re-send normally
    let _hist = _messages;
    if (editingMsg) {
      const session = chatSessions.find(s => s.chatID === activeChatId);
      if (session) {
        const eIdx = session.chat.findIndex(m => m.id === editingMsg.id);
        if (eIdx !== -1) {
          _hist = session.chat.slice(0, eIdx);
          setChatSessions(prev => prev.map(s => s.chatID === activeChatId ? { ...s, chat: _hist } : s));
          setMessages(_hist);
        }
      }
      setEditingMsg(null);
    }

    if (loading && abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();
    const signal = abortControllerRef.current.signal;

    let messageID = Date.now();
    const userMessage = {
      role: 'user',
      content: _content,
      model: model,
      id: messageID
    };

    if (fileImgs.length > 0) {
      if (fileName) {
        // Logic for non-image files if they were in fileImgs?
        // Actually fileImgs are images. fileDocs are docs.
        // Existing logic had fileName check.
      }

      // Process all images in fileImgs
      await Promise.all(fileImgs.map(async ({ file }) => {
        return new Promise((resolve) => {
          const img = new Image();
          img.src = URL.createObjectURL(file);
          img.onload = () => {
            const maxWidth = 256;
            const quality = 0.6;
            const ratio = Math.min(maxWidth / img.width, 1);
            const canvas = document.createElement('canvas');
            canvas.width = img.width * ratio;
            canvas.height = img.height * ratio;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const resized = canvas.toDataURL('image/jpeg', quality).split(',')[1];

            setMessageImageMap(prev => [
              ...prev,
              {
                id: messageID,
                base64Data: resized,
                mimeType: 'image/jpeg',
                saved: new Date().toISOString(),
              }
            ]);
            resolve();
          };
        });
      }));
    }

    if (fileDocs.length > 0) {
      fileDocs.forEach(({ file }) => {
        setMessageImageMap(prev => [
          ...prev,
          {
            id: messageID,
            base64Data: null,
            mimeType: file.type,
            fileName: file.name,
            saved: new Date().toISOString(),
          }
        ]);
      });
    }

    let finalUploadedImages = uploadedImages;

    if (uploadedImages.length > 0) {
      const updatedImages = uploadedImages.map(img => {
        if (img.id === null && img.chatId === activeChatId) {
          return { ...img, id: messageID };
        }
        return img;
      });
      setUploadedImages(updatedImages);
      finalUploadedImages = updatedImages;
    }

    const currentChatId = activeChatId;
    const isFirstMessage = messages.length === 0;

    setChatSessions(prevSessions => {
      const sessionIndex = prevSessions.findIndex(session => session.chatID === currentChatId);
      if (sessionIndex > -1) {
        const updatedSession = {
          ...prevSessions[sessionIndex],
          chat: [...prevSessions[sessionIndex].chat, userMessage]
        };
        const otherSessions = prevSessions.filter((_, index) => index !== sessionIndex);
        return [updatedSession, ...otherSessions];
      } else {
        return [{ chatID: currentChatId, title: 'New Chat', chat: [userMessage] }, ...prevSessions];
      }
    });

    setInput('');
    setReplyContext(null);
    setFileImgs([]);
    setFileDocs([]);
    setLoading(true);
    setShowRespondingIndicator(true);
    setFileName(false);



    try {
      const memoriesForModel = tempMemories
        .filter(mem => mem.id !== activeChatId)
        .map(mem => mem.memory);

      const currentChatImageUris = finalUploadedImages
        .filter(img => img.chatId === activeChatId && img.fileId)
        .map(img => ({
          fileId: img.fileId,
          mimeType: img.mimeType,
          id: img.id
        }));

      let modelIndex = model === 'gemini-2.5-flash-lite' ? 1 : 0;
      if (modelIndex === 0) {
        setModelUsed("chat");
      } else {
        setModelUsed("reasoning");
      }

      const getSystemPrompt = () => {
        // Sentinel: '<><NONE><>' (case-sensitive) = hide identity entirely.
        // Send only the instruction (if any) — never the profile name or nickname.
        if (userNickname === '<><NONE><>') {
          return systemPrompt ? `-- User Info --\n* Instruction: ${systemPrompt}` : '';
        }
        if (userNickname && systemPrompt) {
          return `-- User Info --\n* Name: ${userProfile.name.split(' ')[0]}\n* Nickname: ${userNickname}\n* Instruction: ${systemPrompt}`;
        } else if (userNickname) {
          return `-- User Info --\n* Name: ${userProfile.name.split(' ')[0]}\n* Nickname: ${userNickname}`;
        }
        else if (!userNickname && systemPrompt) {
          return `-- User Info --\n* Name: ${userProfile.name.split(' ')[0]}\n* Instruction: ${systemPrompt}`;
        }
        return `-- User Name: ${userProfile.name.split(' ')[0]} --`;
      };

      const payload = {
        history: _hist.concat(userMessage).map(msg => {
          if (
            msg.role === 'assistant' &&
            typeof msg.content === 'string' &&
            msg.content.startsWith('image/')
          ) {
            return {
              ...msg,
              content: '[image omitted]'
            };
          }
          return {
            ...msg,
            content: `${msg.content}`
          };
        }),
        memory: memories,
        temp: memoriesForModel,
        sys: getSystemPrompt(),
        apiKey: apiKey || "",
        email: localStorage.getItem('userEmail') || "",
        modelIndex: modelIndex,
        images: currentChatImageUris,
        isFirst: isFirstMessage,
        endpointUrl: customEndpointUrl || "",
        model: (customBasicModel || model) || "",
        contextWindow: 30000,
        currentTitle: chatSessions.find(s => s.chatID === currentChatId)?.title || 'New Chat',
        zoneInfo: Intl.DateTimeFormat().resolvedOptions().timeZone
      };

      const response = await fetch(`${BACKEND_URL}/model`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: 'include',
        body: JSON.stringify(payload),
        signal
      });


      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error?.message || `HTTP error! status: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const assistantMessageId = Date.now();

      const initialAssistantMessage = {
        role: 'assistant',
        content: '',
        model: model,
        id: assistantMessageId
      };

      setChatSessions(prevSessions =>
        prevSessions.map(session =>
          session.chatID === currentChatId
            ? { ...session, chat: [...session.chat, initialAssistantMessage] }
            : session
        )
      );

      let currentResponse = '';
      let currentThought = '';
      let streamBuffer = '';
      let capturedFileContent = null;
      let isCollectingFile = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6);
            if (dataStr === '[DONE]') continue;

            // Handle [DONE] signal
            if (dataStr === '[DONE]') {
              setLoading(false); // Stop loading indicator, enable SEND button
              continue;
            }

            try {
              const event = JSON.parse(dataStr);

              if (event.type === 'token') {
                setShowRespondingIndicator(false); // Hide responding indicator on first token

                // --- File Snippet Handling Start ---
                const token = event.content;
                streamBuffer += token;

                // Check for start of file block
                if (!isCollectingFile && streamBuffer.includes("['file'='")) {
                  isCollectingFile = true;
                }

                if (isCollectingFile) {
                  // If we are collecting, check for the end of the block
                  const endIndex = streamBuffer.indexOf("']");
                  if (endIndex !== -1) {
                    // Block complete
                    const fullBlock = streamBuffer.substring(streamBuffer.indexOf("['file'='"), endIndex + 2);

                    // Extract content: ['file'='CONTENT']
                    // Length of "['file'='" is 9.
                    capturedFileContent = fullBlock.substring(9, fullBlock.length - 2);

                    // Remove the block from buffer and append rest to currentResponse

                    const parts = streamBuffer.split(fullBlock);

                    currentResponse += parts[0] + (parts[1] || '');

                    // Reset buffer and flag
                    streamBuffer = '';
                    isCollectingFile = false;
                  }
                } else {
                  // Not collecting file.
                  const partials = ["['", "['f", "['fi", "['fil", "['file", "['file'", "['file'="];
                  let potentialMatch = false;
                  for (const p of partials) {
                    if (streamBuffer.endsWith(p)) {
                      potentialMatch = true;
                      break;
                    }
                  }

                  if (!potentialMatch) {
                    currentResponse += streamBuffer;
                    streamBuffer = '';
                  }
                }
                // --- File Snippet Handling End ---

                // eslint-disable-next-line no-loop-func
                setChatSessions(prevSessions =>
                  prevSessions.map(session => {
                    if (session.chatID !== currentChatId) return session;
                    const newChat = [...session.chat];
                    const lastMsg = newChat[newChat.length - 1];
                    if (lastMsg.id === assistantMessageId) {
                      newChat[newChat.length - 1] = { ...lastMsg, content: currentResponse };
                    }
                    return { ...session, chat: newChat };
                  })
                );
              } else if (event.type === 'title') {
                // Handle title update immediately — content may be a JSON-stringified payload
                let newTitle = event.content;
                try {
                  const parsedTitle = JSON.parse(event.content);
                  if (parsedTitle && typeof parsedTitle.title === 'string' && parsedTitle.title) {
                    newTitle = parsedTitle.title;
                  }
                } catch (e) { /* plain-text title — use as-is */ }
                setChatSessions(prevSessions => prevSessions.map(session =>
                  session.chatID === currentChatId
                    ? { ...session, title: newTitle }
                    : session
                ));
              } else if (event.type === 'thought') {
                setShowRespondingIndicator(false); // Hide responding indicator on first thought
                currentThought += event.content;
                // eslint-disable-next-line no-loop-func
                setThinkingProcesses(prev => ({
                  ...prev,
                  [currentChatId]: prev[currentChatId]?.some(t => t.id === assistantMessageId)
                    ? prev[currentChatId].map(t => t.id === assistantMessageId ? { ...t, content: currentThought } : t)
                    : [...(prev[currentChatId] || []), { id: assistantMessageId, content: currentThought }]
                }));
              } else if (event.type === 'helper') {
                let parsedHelper;
                try {
                  parsedHelper = JSON.parse(event.content);
                } catch (e) {
                  console.error("Failed to parse helper content:", event.content);
                  continue;
                }

                const { action, target, title } = parsedHelper;
                let permanentMemoryChanged = false;
                let tempMemoryChanged = false;

                if (title) {
                  setChatSessions(prevSessions => prevSessions.map(session =>
                    session.chatID === currentChatId
                      ? { ...session, title: title }
                      : session
                  ));
                }

                // Helper to process temp memory (shared logic)
                // eslint-disable-next-line no-loop-func
                const processTemp = (content) => {
                  let contentToSave = content || '';
                  if (capturedFileContent) {
                    contentToSave = contentToSave ? `${contentToSave}` : `['file'=${capturedFileContent}]`;
                  }

                  if (contentToSave) {
                    const newTempMemory = { memory: contentToSave, id: activeChatId };
                    const alreadyExists = tempMemories.some(m => m.memory === contentToSave && m.id === activeChatId);
                    if (!alreadyExists) {
                      tempMemoryChanged = true;
                      setTempMemories(prev => {
                        const updatedTempMemories = [...prev, newTempMemory];
                        let totalChars = updatedTempMemories.reduce((acc, curr) => acc + curr.memory.length + 1, 0);
                        while (totalChars > TEMP_MEMORY_LIMIT_CHARS && updatedTempMemories.length > 0) {
                          const removedItem = updatedTempMemories.shift();
                          totalChars -= (removedItem.memory.length + 1);
                        }
                        return updatedTempMemories;
                      });
                    }
                  }
                };

                if (action === 'remember' && target[0] && !memories.includes(target[0])) {
                  permanentMemoryChanged = true;
                  setMemories(prev => [...prev, target[0]]);
                  if (target[1]) processTemp(target[1]);
                } else if (action === 'forget' && target[0]) {
                  permanentMemoryChanged = memories.includes(target[0]);
                  setMemories(prev => prev.filter(m => m !== target[0]));
                  if (target[1]) processTemp(target[1]);
                } else if (action === 'update' && Array.isArray(target) && target.length >= 2) {
                  const [oldMem, newMem] = target;
                  if (memories.includes(oldMem)) {
                    permanentMemoryChanged = true;
                    setMemories(prev => prev.map(m => m === oldMem ? newMem : m));
                  }
                  if (target[2]) processTemp(target[2]);
                } else if (action === 'temp') {
                  processTemp(target[0]);
                }

                const finalContentObj = {
                  ...parsedHelper,
                  response: currentResponse // This currentResponse already has the block removed
                };

                setChatSessions(prevSessions =>
                  prevSessions.map(session => {
                    if (session.chatID !== currentChatId) return session;
                    const newChat = [...session.chat];
                    const msgIndex = newChat.findIndex(msg => msg.id === assistantMessageId);
                    if (msgIndex !== -1) {
                      const prevStatus = newChat[msgIndex].memoryStatus;
                      const prevPerm = prevStatus === 'permanent' || prevStatus === 'both';
                      const prevTemp = prevStatus === 'temporary' || prevStatus === 'both';
                      const mergedPerm = prevPerm || permanentMemoryChanged;
                      const mergedTemp = prevTemp || tempMemoryChanged;
                      // temp arrives as an extra trailing helper event. Preserve the earlier
                      // helper record ONLY if one actually exists; a temp-only turn still
                      // needs the JSON wrapper so the message footer (Model:) renders.
                      let nextContent = JSON.stringify(finalContentObj);
                      if (action === 'temp') {
                        try {
                          const prev = JSON.parse(newChat[msgIndex].content);
                          if (prev && typeof prev.response === 'string') nextContent = newChat[msgIndex].content;
                        } catch (e) { /* raw text — wrap it below */ }
                      }
                      newChat[msgIndex] = {
                        ...newChat[msgIndex],
                        content: nextContent,
                        memoryStatus: mergedPerm && mergedTemp ? 'both' : mergedPerm ? 'permanent' : mergedTemp ? 'temporary' : null
                      };
                    }
                    return { ...session, chat: newChat };
                  })
                );

              } else if (event.type === 'error') {
                throw new Error(event.content);
              }

            } catch (e) {
              console.error("Error parsing SSE event:", e);
              const errorJson = { "action": "none", "target": "", "response": "Error in LLM Stream: " + e };
              const assistantMessage = { role: 'assistant', content: JSON.stringify(errorJson), model: model, id: Date.now() };
              setChatSessions(prevSessions =>
                prevSessions.map(session =>
                  session.chatID === currentChatId
                    ? { ...session, chat: [...session.chat, assistantMessage] }
                    : session
                )
              );
            }
          }
        }
      }

    } catch (error) {
      if (error.name === 'AbortError') {
        const errorJsonString = JSON.stringify({ "action": "none", "target": "", "response": "User cancelled the response." });
        const assistantMessage = { role: 'assistant', content: errorJsonString, model: model, id: Date.now() };
        setChatSessions(prevSessions =>
          prevSessions.map(session =>
            session.chatID === currentChatId
              ? { ...session, chat: [...session.chat, assistantMessage] }
              : session
          )
        );
      } else {
        console.error("API Error:", error);
        const errorJsonString = `{"action":"none", "target":"", "response":"❌ ${error.message === 'Failed to fetch' ? 'Network Error. Please check your internet connection.' : error.message}"}`;
        const assistantMessage = { role: 'assistant', content: errorJsonString, model: model, id: Date.now() };
        setChatSessions(prevSessions =>
          prevSessions.map(session =>
            session.chatID === currentChatId
              ? { ...session, chat: [...session.chat, assistantMessage] }
              : session
          )
        );
      }
    } finally {
      setLoading(false);
      setShowRespondingIndicator(false);
      abortControllerRef.current = null;
    }
  };

  // Greetings
  let userName = userNickname || 'legend';
  const [greetings, setGreetings] = useState();

  useEffect(() => {
    userName = userNickname || userProfile?.name.split(' ')[0] || 'legend';
    userName = userName.charAt(0).toUpperCase() + userName.slice(1);
    const listGreetings = [
      "Start a Conversation",
      `Yo! Welcome back, ${userName}.`
    ]

    setGreetings(listGreetings[Math.floor(Math.random() * listGreetings.length)]);

  }, [userProfile]);

  const [noChatGreet, setNoChatGreet] = useState();
  useEffect(() => {
    setNoChatGreet(greetings);
  }, [greetings]);

  const scrollToBottom = () => {
    if (loading || tapBottom) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  useEffect(() => {
    scrollToBottom();
    const timer = setTimeout(() => {
      setTapBottom(false);
    }, 100);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tapBottom]);



  const memoryUsagePercent = (memories.join('\n').length / MEMORY_LIMIT_CHARS) * 100;

  const isMobileDevice = () => {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  };

  // Regenerate an assistant response: nuke it (+anything after) and re-send the convo
  const regenerateResponse = (msg) => {
    if (loading) return;
    const session = chatSessions.find(s => s.chatID === activeChatId);
    if (!session) return;
    const idx = session.chat.findIndex(m => m.id === msg.id);
    if (idx === -1) return;
    const precedingUser = [...session.chat.slice(0, idx)].reverse().find(m => m.role === 'user');
    if (!precedingUser) return;

    // nuke the assistant msg AND the user msg before it — sendMessage will re-add
    // the user message itself, so the convo isn't duplicated
    const userIdx = session.chat.findIndex(m => m.id === precedingUser.id);
    const truncated = session.chat.slice(0, userIdx);
    setChatSessions(prevSessions => prevSessions.map(s =>
      s.chatID === activeChatId ? { ...s, chat: truncated } : s
    ));
    setMessages(truncated);
    setInput(precedingUser.content);
    setModel(precedingUser.model || model);
    // pass overrides directly — no stale-closure race, no waiting for React commit
    sendMessage({ input: precedingUser.content, messages: truncated });
  };

  // edit message: fill input with the user's prompt and wait for send/ESC-cancel
  const startEditMessage = (msg) => {
    if (loading) return;
    setEditingMsg(msg);
    const parsed = parseReplyContent(msg.content);
    if (parsed) {
      setReplyContext({ text: parsed.quoted });
      setInput(parsed.prompt);
    } else {
      setReplyContext(null);
      setInput(msg.content);
    }
  };

  const cancelEdit = () => {
    setEditingMsg(null);
    setReplyContext(null);
    setInput('');
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Escape' && editingMsg) {
      e.preventDefault();
      cancelEdit();
      return;
    }
    if (e.key === 'Escape' && replyContext) {
      e.preventDefault();
      setReplyContext(null);
      return;
    }
    if (e.key === 'Enter') {
      if (!isMobileDevice() && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    }
  };

  // scale images above 720p down, preserving ratio — pure canvas, no libs
  const resizeImageIfNeeded = async (file) => {
    if (!file.type.startsWith('image/')) return file;
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = URL.createObjectURL(file);
    });
    const MAX_W = 1280, MAX_H = 720;
    if (img.width <= MAX_W && img.height <= MAX_H) return file; // already <= 720p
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

    // Check if any file is not an image to set fileName (for docs)
    // Existing logic: if (!file.type.includes('image')) setFileName(file.name)
    // With multiple files, this simple boolean/string state might be insufficient if we mix types?
    // But handleDocFileChange sets fileName.
    // Let's iterate.
    filesWithId.forEach(({ file }) => {
      if (!file.type.includes('image')) {
        setFileName(file.name); // This might overwrite if multiple docs.
        // Ideally we should track filenames per file.
        // But for now let's keep it simple or just set it to the last one?
        // The fileName state seems used in sendMessage to add a placeholder in messageImageMap?
      }
    });

    try {
      const formData = new FormData();
      // scale oversized images (>720p) before upload
      const processed = await Promise.all(filesWithId.map(async ({ file }) => ({ file: await resizeImageIfNeeded(file) })));
      processed.forEach(({ file }) => {
        formData.append('image', file);
      });

      const uploadResponse = await fetch(`${BACKEND_URL}/upload`, {
        method: 'POST',
        body: formData
      });

      if (!uploadResponse.ok) {
        const errorData = await uploadResponse.json();
        throw new Error(errorData.error || errorData.message || `Upload failed with status: ${uploadResponse.status}`);
      }

      const results = await uploadResponse.json();
      setUploading(false);

      const newUploadedImages = results.map((result, index) => ({
        chatId: activeChatId,
        fileId: result.fileId,
        name: result.name,
        mimeType: result.mimeType,
        id: null,
        saved: new Date().toISOString(),
        tempId: filesWithId[index].id
      }));

      setUploadedImages(prev => [
        ...prev,
        ...newUploadedImages
      ]);

      // Mark these specific files as done uploading
      setFileImgs(prev => prev.map(item =>
        filesWithId.some(f => f.id === item.id) ? { ...item, isUploading: false } : item
      ));
      setFileDocs(prev => prev.map(item =>
        filesWithId.some(f => f.id === item.id) ? { ...item, isUploading: false } : item
      ));

    } catch (error) {
      console.error("Image upload error: ", error);
      alert(`Failed to upload image:\n${error.message}`);
      // Remove failed files from state
      setFileImgs(prev => prev.filter(item => !filesWithId.some(f => f.id === item.id)));
      setFileDocs(prev => prev.filter(item => !filesWithId.some(f => f.id === item.id)));
    } finally {
      // Check if any other files are still uploading?
      // For simplicity, if this batch is done, we might turn off global uploading
      // BUT if multiple batches are running, this might be wrong.
      // However, the current UI blocks interaction mostly.
      // Let's rely on the fact that we setUploading(false) here.
      // Ideally we should check if ANY file is still uploading.
      setUploading(false);
    }
  };

  const handleDocFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    e.target.value = null;

    const validDocTypes = [
      'text/plain',
      'text/markdown'
    ];
    setShowAddFiles(false);

    const validFiles = files.filter(file => validDocTypes.includes(file.type));

    if (validFiles.length !== files.length) {
      alert("Some files were invalid. Please select valid documents (TXT, MD).");
      if (validFiles.length === 0) return;
    }

    if (fileDocs.length + validFiles.length > 10) {
      alert("You can upload a maximum of 10 files.");
      return;
    }

    const newFiles = validFiles.map(file => ({
      id: crypto.randomUUID(),
      file,
      isUploading: true
    }));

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
      alert("Some files were invalid. Please select valid image files (JPG, PNG, etc.).");
      if (validFiles.length === 0) return;
    }

    if (fileImgs.length + validFiles.length > 10) {
      alert("You can upload a maximum of 10 images.");
      return;
    }

    const newFiles = validFiles.map(file => ({
      id: crypto.randomUUID(),
      file,
      isUploading: true
    }));

    setFileImgs(prev => [...prev, ...newFiles]);
    setShowAddFiles(false);
    uploadImg(newFiles);
  };

  // Handle paste event
  const handlePaste = async (e) => {
    const items = e.clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image") !== -1) {
        e.preventDefault();
        const file = items[i].getAsFile();
        if (file) {
          await handlePastedOrDroppedImage(file);
        }
      }
    }
  };

  // Handle drag over (prevent default to allow drop)
  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  // Handle drag leave (optional, for visual feedback later)
  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  // Handle drop event
  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('image/')) {
        await handlePastedOrDroppedImage(file);
        break;
      }
    }
  };

  // Shared handler for both paste and drop
  const handlePastedOrDroppedImage = async (file) => {
    // This handler receives a single file from the loop in handlePaste/handleDrop
    // We should probably adapt handlePaste/handleDrop to collect all files first
    // But for minimal disruption, let's just handle one by one or check limit.

    if (fileImgs.length >= 10) {
      alert("Maximum 10 images allowed.");
      return;
    }

    if (!file.type.startsWith('image/')) {
      alert("Please select a valid image file (JPG, PNG, etc.).");
      return;
    }

    const newFile = {
      id: crypto.randomUUID(),
      file,
      isUploading: true
    };

    setFileImgs(prev => [...prev, newFile]);
    setShowAddFiles(false);
    uploadImg([newFile]);
  };



  const lastBubble = () => {
    const activeChat = chatSessions.find(session => session.chatID === activeChatId);
    if (activeChat && activeChat.chat.length > 0) {
      return activeChat.chat[activeChat.chat.length - 1].id;
    }
    return null;
  };

  // --- JSX Rendering ---

  if (isCheckingLogin) {
    return <div></div>;
  }

  if (!isAuthenticated) {
    const glass = localStorage.getItem('glass');
    localStorage.clear();
    localStorage.setItem('glass', glass);

    return <Login handleLogin={handleLogin} />;
  }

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
        setTempMemories={setTempMemories}
        setUploadedImages={setUploadedImages}
        setMessageImageMap={setMessageImageMap}
        loading={loading}
        setShowNotAvailablePopup={setShowNotAvailablePopup}
        setThinkingProcesses={setThinkingProcesses}
        glassMode={glassMode}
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
        <input type="file" ref={memoryFileInputRef} onChange={handleMemoryFileSelected} accept="application/json" className="hidden" />
        <input type="file" ref={appDataFileInputRef} onChange={handleAppDataFileSelected} accept="application/json" className="hidden" />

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
          showMemoriesImportExport={showMemoriesImportExport}
          setShowMemoriesImportExport={setShowMemoriesImportExport}
          handleImportMemoriesClick={handleImportMemoriesClick}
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
          exportAppData={exportAppData}
          showNotAvailablePopup={showNotAvailablePopup}
          setShowNotAvailablePopup={setShowNotAvailablePopup}
          showPersonalization={showPersonalization}
          setShowPersonalization={setShowPersonalization}
          userNickname={userNickname}
          setUserNickname={setUserNickname}
          systemPrompt={systemPrompt}
          setSystemPrompt={setSystemPrompt}
          handleImportAppDataClick={handleImportAppDataClick}
          showImportAppDataConfirm={showImportAppDataConfirm}
          setShowImportAppDataConfirm={setShowImportAppDataConfirm}
          confirmImportAppData={confirmImportAppData}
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

        <ChatLog
          messages={messages}
          regenerateResponse={regenerateResponse}
          editingMsg={editingMsg}
          startEditMessage={startEditMessage}
          thinkingProcesses={thinkingProcesses[activeChatId] || []}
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
          sendMessage={sendMessage}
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
          setUploadedImages={setUploadedImages}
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
