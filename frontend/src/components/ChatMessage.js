import React from 'react';
import { motion } from 'framer-motion';
import CollapsibleThought from './CollapsibleThought';
import ChatBubbleMessage from './ChatBubbleMessage';
import AiImage from './AiImage';
import { parseReplyContent } from '../replyContext';

const ChatMessage = React.memo(({ msg, thought, messageImageMap, getTextToRender, setShowMemories, loading, modelUsed, loadingFinished, lastBubble, regenerateResponse, editingMsg, startEditMessage }) => {

  const getUserBubbleClass = (msgModel) => {
    return msgModel === 'gemini-2.5-flash-lite'
      ? 'bg-blue-100 dark:bg-blue-900 text-blue-900 dark:text-blue-100 rounded-3xl rounded-br-none shadow-sm'
      : msgModel === 'image' ? 'bg-orange-100 dark:bg-orange-900 text-orange-900 dark:text-orange-100 rounded-3xl rounded-br-none shadow-sm' : 'bg-green-100 dark:bg-green-900 text-green-900 dark:text-green-100 rounded-3xl rounded-br-none shadow-sm';
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className={`w-full flex font-normal ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
    >
      <div className={`max-w-3xl rounded-3xl p-3 py-4 overflow-hidden ${msg.role === 'user' ? getUserBubbleClass(msg.model) : `${loadingFinished && msg.content.length === 0 ? 'min-h-[54dvh] ' : ''} ${msg.id === lastBubble() ? 'min-h-[54dvh] ' : ''} h-max px-0 w-full text-black dark:text-white`}`}>
        {loading && msg.role !== 'user' && msg.content.length === 0 && (<>
          <motion.div initial={{ y: 0, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="w-full flex justify-start">
            <div className="bg-transparent text-gray-500 dark:text-gray-400">
              <span className="text-base font-bold animate-pulse">{modelUsed === 'basic' ? 'Responding...' : modelUsed === 'advance+' ? 'Thinking Deeply...' : modelUsed === 'image' ? 'Generating...' : 'Thinking...'}</span>
            </div>
          </motion.div>
        </>
        )}
        {msg.role === 'assistant' && <CollapsibleThought thoughtContent={thought?.content} isThinkingComplete={msg.content && msg.content.length > 0} />}

        {msg.role === 'user' && (() => {
          const fileDataList = messageImageMap.filter(item => item.id === msg.id);

          if (fileDataList.length === 0) return null;

          return (
            <div className="mb-2 flex flex-wrap gap-2 justify-end">
              {fileDataList.map((fileData, index) => {
                const { base64Data, mimeType, fileName } = fileData;
                return (
                  <div key={index} className="relative">
                    {base64Data ? (
                      <img
                        src={`data:${mimeType || 'application/octet-stream'};base64,${base64Data}`}
                        alt="Uploaded by user"
                        className="max-w-xs max-h-64 rounded-lg object-cover"
                      />
                    ) : (
                      <div className={`p-3 rounded-xl flex items-center gap-2 border ${msg.model === 'gemma-3-27b-it' ? 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800' : 'bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800'}`}>
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                          <polyline points="14 2 14 8 20 8"></polyline>
                          <line x1="16" y1="13" x2="8" y2="13"></line>
                          <line x1="16" y1="17" x2="8" y2="17"></line>
                          <line x1="10" y1="9" x2="8" y2="9"></line>
                        </svg>
                        <span className={`text-sm cursor-default font-medium ${msg.model === 'gemma-3-27b-it' ? 'text-green-800 dark:text-green-200' : 'text-blue-800 dark:text-blue-200'}`}>
                          {fileName || 'Document'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}

        {(() => {
          const content = getTextToRender(msg);
          if (content.startsWith('image/')) {
            return <AiImage content={content} />;
          }
          if (msg.role === 'user') {
            const parsed = parseReplyContent(content);
            if (parsed) {
              return (
                <>
                  <div className="mb-2 pl-3 border-l-2 border-current opacity-80 rounded-sm">
                    <div className="text-[11px] uppercase tracking-wide opacity-70 mb-0.5 flex items-center gap-1">
                      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="size-3.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />
                      </svg>
                      Replying to
                    </div>
                    <div className="text-sm whitespace-pre-wrap max-h-32 overflow-y-auto">{parsed.quoted}</div>
                  </div>
                  <ChatBubbleMessage content={parsed.prompt} />
                </>
              );
            }
          }
          return (
            <ChatBubbleMessage content={content} />
          );
        })()}

        {msg.role === 'user' && (
          <div className="mt-1 flex justify-end">
            {editingMsg && editingMsg.id === msg.id ? (
              <button
                type='button'
                title='Cancel edit (ESC)'
                onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))}
                className='text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 transition-all active:scale-90 cursor-pointer'
              >
                <svg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' strokeWidth={1.5} stroke='currentColor' className='size-4'>
                  <path strokeLinecap='round' strokeLinejoin='round' d='M6 18 18 6M6 6l12 12' />
                </svg>
              </button>
            ) : (
              <button
                type='button'
                title='Edit message'
                onClick={() => startEditMessage && startEditMessage(msg)}
                className='text-gray-400 hover:text-blue-500 dark:text-gray-500 dark:hover:text-blue-400 transition-all active:scale-90 cursor-pointer'
              >
                <svg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' strokeWidth={1.5} stroke='currentColor' className='size-4'>
                  <path strokeLinecap='round' strokeLinejoin='round' d='m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125' />
                </svg>
              </button>
            )}
          </div>
        )}

        {msg.role === 'assistant' && (() => {
          let isHelperArrived = false;
          try {
            const parsed = JSON.parse(msg.content);
            if (parsed && typeof parsed.response === 'string') {
              isHelperArrived = true;
            }
          } catch (e) { }

          return isHelperArrived && (
            <div className="mt-2 text-xs text-gray-500 dark:text-gray-400 italic border-t border-gray-200 dark:border-gray-700 p-2 font-normal flex justify-between items-center gap-2">
              <span className='inline-flex items-center gap-2'>
                Model: {msg.model === 'gemini-2.5-flash-lite' ? ' Reasoning' : msg.model === 'image' ? ' ImageGen' : ' Chat'}
                <button
                  type='button'
                  onClick={() => regenerateResponse && regenerateResponse(msg)}
                  title='Regenerate response'
                  className={`transition-all active:scale-90 rounded-full ${loading ? 'opacity-40 pointer-events-none' : 'hover:text-blue-500 dark:hover:text-blue-400 cursor-pointer'}`}
                >
                  <svg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' strokeWidth={1.5} stroke='currentColor' className='size-4'>
                    <path strokeLinecap='round' strokeLinejoin='round' d='M19.5 12c0-1.232-.046-2.453-.138-3.662a4.006 4.006 0 0 0-3.7-3.7 48.678 48.678 0 0 0-7.324 0 4.006 4.006 0 0 0-3.7 3.7c-.017.22-.032.441-.046.662M19.5 12l3-3m-3 3-3-3m-12 3c0 1.232.046 2.453.138 3.662a4.006 4.006 0 0 0 3.7 3.7 48.656 48.656 0 0 0 7.324 0 4.006 4.006 0 0 0 3.7-3.7c.017-.22.032-.441.046-.662M4.5 12l3 3m-3-3-3 3' />
                  </svg>
                </button>
              </span>
              <div className="flex gap-2">
                {msg.memoryStatus === 'permanent' || msg.memoryStatus === 'both' ? <span onClick={() => setShowMemories(true)} className="inline-flex cursor-pointer rounded-2xl items-center px-2 py-0.5 text-xs font-normal transition-all bg-yellow-100 dark:bg-yellow-900 hover:bg-yellow-200 dark:hover:bg-yellow-900/60 text-yellow-800 dark:text-yellow-200">Memory Updated</span> : null}
              </div>
            </div>
          );
        })()}
      </div>
    </motion.div>
  );
});

export default ChatMessage;
