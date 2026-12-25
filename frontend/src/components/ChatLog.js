
import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useInView } from 'framer-motion';
import ChatMessage from './ChatMessage';

const ChatLog = React.memo(({
  messages,
  thinkingProcesses,
  loadingChat,
  messageImageMap,
  getTextToRender,
  getUserBubbleClass,
  loading,
  modelUsed,
  chatEndRef,
  noChatGreet,
  setModel,
  systemPrompt,
  setTapBottom,
  activeChatId,
  setShowMemories,
  regenerateResponse,
  editingMsg,
  startEditMessage,
  pageMeta,
  switchPage,
  fileImgs,
  fileDocs,
  loadingFinished,
  lastBubble,
  replyContext,
  setReplyContext
}) => {

  const chatEndRefTrigger = React.useRef(null);
  const mainRef = useRef(null);
  const [replyPopup, setReplyPopup] = useState({ visible: false, x: 0, y: 0, text: '' });

  useEffect(() => {
    const hide = () => setReplyPopup(p => (p.visible ? { ...p, visible: false } : p));
    const handleSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) { hide(); return; }
      const text = sel.toString().trim();
      if (!text) { hide(); return; }
      const range = sel.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const el = node.nodeType === 3 ? node.parentElement : node;
      if (!mainRef.current || !mainRef.current.contains(el)) { hide(); return; }
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) { hide(); return; }
      setReplyPopup({ visible: true, x: rect.left + rect.width / 2, y: rect.top, text });
    };
    const onMouseUp = () => setTimeout(handleSelection, 0);
    const onTouchEnd = () => setTimeout(handleSelection, 150);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('touchend', onTouchEnd);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('scroll', hide, true);
    };
  }, []);

  const handleReplyClick = () => {
    if (replyPopup.text) {
      setReplyContext({ text: replyPopup.text });
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
    }
    setReplyPopup(p => ({ ...p, visible: false }));
  };

  const isBottomAtView = useInView(chatEndRefTrigger);

  // --- Sticky auto-scroll while the model responds ---
  // pinnedRef stays true while the user is at the bottom of the chat.
  // Scrolling up detaches it; returning to the bottom (or hitting the arrow button) re-attaches it.
  const pinnedRef = useRef(true);
  const autoScrollRef = useRef(false);

  const distanceFromBottom = () => {
    const el = chatEndRefTrigger.current;
    if (!el) return 0;
    return el.getBoundingClientRect().top - window.innerHeight;
  };

  const pinToBottom = (smooth = false) => {
    const el = chatEndRefTrigger.current;
    if (!el) return;
    autoScrollRef.current = true;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
    setTimeout(() => { autoScrollRef.current = false; }, smooth ? 400 : 60);
  };

  useEffect(() => {
    const onScroll = () => {
      if (autoScrollRef.current) return;
      pinnedRef.current = distanceFromBottom() < 40;
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, []);

  // follow the stream while pinned; stop the moment the user scrolls up
  // note: `loading` is the pre-first-token indicator, `loadingFinished` is the in-flight request flag
  useEffect(() => {
    if (!loading && !loadingFinished) return;
    if (!pinnedRef.current) return;
    pinToBottom(false);
  }, [messages, thinkingProcesses, loading, loadingFinished]);

  useEffect(() => {
    window.scrollTo(0, 0);
    const timer = setTimeout(() => {
      chatEndRefTrigger.current.scrollIntoView({ behavior: 'smooth' });
    }, 100);
    return () => {
      clearTimeout(timer);
    };
  }, [activeChatId]);

  // a brand-new request (send / regenerate) re-pins: user just acted, follow the answer
  useEffect(() => {
    if (loadingFinished) pinnedRef.current = true;
    if (loading || loadingFinished) {
      const timer = setTimeout(() => {
        if (pinnedRef.current) pinToBottom(true);
      }, 100);
      return () => {
        clearTimeout(timer);
      };
    }
  }, [loading, loadingFinished]);


  return (
    <>
      {replyPopup.visible && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleReplyClick}
          style={{ left: replyPopup.x, top: replyPopup.y }}
          className="fixed z-50 -translate-x-1/2 -translate-y-[calc(100%+8px)] flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/95 dark:bg-[rgb(60,60,60)]/95 backdrop-blur-xl border border-gray-200 dark:border-gray-600 shadow-xl text-sm text-gray-700 dark:text-gray-200 active:scale-95 transition-all"
        >
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="size-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />
          </svg>
          <span>Reply</span>
        </button>
      )}
      <main ref={mainRef} className="flex-grow overflow-y-auto p-4 max-w-4xl mx-auto w-full">
        {!isBottomAtView &&
          <motion.button
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            type='button'
            onClick={() => { pinnedRef.current = true; pinToBottom(true); setTapBottom(true); }}
            className={`fixed z-10 bg-white/90 dark:bg-[rgb(50,50,50)]/90 backdrop-blur-xl border border-white/20 dark:border-white/10 shadow-lg flex justify-center items-center rounded-full p-3 active:scale-95 transition-all hover:bg-gray-100 dark:hover:bg-white/10 ${(fileImgs.length > 0 || fileDocs.length > 0 || !!replyContext) ? 'bottom-[14.5rem] md:bottom-[15.2rem]' : 'bottom-32 md:bottom-[8.5rem]'}`}>
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-6">
              <path strokeLinecap="round" strokeLinejoin="round" d="m9 12.75 3 3m0 0 3-3m-3 3v-7.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
            </svg>
          </motion.button>
        }
        <div className="space-y-4">
          {messages.length === 0 ? (
            loadingChat ? (
              <div className="flex items-center justify-center min-h-[50vh]">
                <div className="h-10 w-10 rounded-full border-4 border-gray-200 dark:border-gray-700 border-t-blue-500 animate-spin" aria-label="Loading chat" role="status" />
              </div>
            ) : (
            <div className="text-center py-12 text-gray-500 dark:text-gray-200 bg-white/50 dark:bg-[rgb(50,50,50)]/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700 rounded-3xl shadow-sm max-w-2xl mx-auto">
              <p className="text-lg mb-3">{noChatGreet}</p>
              <div className="flex justify-center gap-4 mt-4">
                <div onClick={() => setModel('gemma-3-27b-it')} className="p-3 bg-green-50 dark:bg-green-900/30 border border-green-100 dark:border-green-800 hover:bg-green-100 dark:hover:bg-green-900/50 active:scale-95 transition-all rounded-2xl cursor-pointer">
                  <div className="font-medium w-24 text-green-600 dark:text-green-400">Chat</div>
                </div>
                <div onClick={() => setModel('gemini-2.5-flash-lite')} className="p-3 bg-blue-50 dark:bg-blue-900/30 border border-blue-100 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 active:scale-95 transition-all rounded-2xl cursor-pointer">
                  <div className="font-medium w-24 text-blue-600 dark:text-blue-400">Thinking</div>
                </div>
              </div>
              {systemPrompt.trim() && (
                <div className="mt-4 p-3 bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-100 dark:border-indigo-800 rounded-xl md:max-w-md max-w-[80%] mx-auto">
                  <p className="text-sm text-indigo-700 dark:text-indigo-200">Custom Instruction is active.</p>
                </div>
              )}
              </div>
              )
              ) : (
            <AnimatePresence>
              {messages.map((msg) => {
                const thought = thinkingProcesses.find((t) => t.id === msg.id);
                return (
                  <ChatMessage
                    key={msg.id}
                    msg={msg}
                    thought={thought}
                    messageImageMap={messageImageMap}
                    getTextToRender={getTextToRender}
                    getUserBubbleClass={getUserBubbleClass}
                    setShowMemories={setShowMemories}
                    loading={loading}
                    loadingFinished={loadingFinished}
                    regenerateResponse={regenerateResponse}
                    editingMsg={editingMsg}
                    startEditMessage={startEditMessage}
                    pageInfo={msg.turnId ? pageMeta?.[msg.turnId] : null}
                    switchPage={switchPage}
                    modelUsed={modelUsed}
                    lastBubble={lastBubble}
                  />
                );
              })}
            </AnimatePresence>
          )}

          <div className='w-full m-0 p-0 bg-transparent h-[1px]' ref={chatEndRef} />
          <div className='w-full m-0 p-0 bg-transparent h-[1px]' ref={chatEndRefTrigger} />
        </div>
      </main>
    </>
  );
});

export default ChatLog;
