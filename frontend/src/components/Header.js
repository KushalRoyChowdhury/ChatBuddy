import React from 'react';

const Header = React.memo(({
  model,
    toggleSidebar,
  glassMode,
  isSidebarOpen
}) => {
  return (
    <header className={`${glassMode ? 'backdrop-blur-xl bg-white/80 dark:bg-[rgb(50,50,50)]/80 border-b border-white/20 dark:border-white/10' : 'backdrop-blur-none bg-white dark:bg-[rgb(50,50,50)] border-b border-gray-200 dark:border-gray-700'} transition-colors duration-300 shadow-sm p-4 sticky top-0 z-20 ${isSidebarOpen ? 'rounded-br-3xl' : 'rounded-b-xl'}`}>
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-4">
          <button onClick={toggleSidebar} className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-white/10 transition-all active:scale-95 text-gray-700 dark:text-gray-200">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>
          </button>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">ChatBuddy</h1>
        </div>
        <div className="">
                  </div>
      </div>
    </header>
  );
});

export default Header;