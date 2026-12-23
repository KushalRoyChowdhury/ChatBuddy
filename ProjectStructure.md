# 📂 Project Structure

This document provides a detailed overview of the ChatBuddy project structure. The repository is organized into two main parts: a `frontend` and a `backend`.

## 🌳 Root Directory

The root directory contains the core project files, including configuration, documentation, and the main application folders.

-   `.gitignore`: Specifies intentionally untracked files to be ignored by Git.
-   `changelogs.md`: A log of notable changes made to the project.
-   `LICENSE`: The MIT License file for the project.
-   `README.md`: The main README file with an overview of the project.
-   `frontend/`: The directory containing the React-based frontend application.
-   `backend/`: The directory containing the Node.js backend server.

## ⚛️ Frontend (`frontend/`)

The `frontend/` directory contains the complete React-based user interface.

-   `public/`: Holds the static assets and the main `index.html` file for the React application.
    -   `icon-192x192.png`: 192x192 pixel icon for the application.
    -   `icon-512x512.png`: 512x512 pixel icon for the application.
    -   `index.html`: The main HTML file that serves as the entry point for the React app.
    -   `manifest.json`: The web app manifest for PWA features.
    -   `robots.txt`: Instructions for web crawlers.
    -   `screenshot/`: Contains screenshots of the application.
-   `src/`: Contains the source code for the React application.
    -   `assets/`: Contains static assets like images.
    -   `components/`: Includes all the reusable React components that make up the UI, such as chat bubbles, message inputs, and modals.
    -   `hooks/`: Contains custom React hooks used for managing side effects and shared logic.
    -   `api.js`: The API layer — every backend call (chats, files, memory, settings, auth) goes through here with cookie credentials.
    -   `App.js`: The main component of the React application.
    -   `index.css`: The main stylesheet for the application.
    -   `index.js`: The entry point for the React application.
    -   `replyContext.js`: Helpers for attaching quoted/replied-to message context when sending a prompt.
-   `.env.dev`: Environment variables for the development environment.
-   `package.json`: Defines the project's dependencies and scripts.
-   `package-lock.json`: Records the exact version of each dependency.
-   `tailwind.config.js`: Configuration file for the Tailwind CSS framework.

## ⚙️ Backend (`backend/`)

The `backend/` directory contains the Node.js and Express server that powers the application's backend.

-   `ModelInstructions/`: System instructions that shape the AI's behavior and responses.
    -   `ChatBuddy_CoreInstructions/`: Core instruction modules.
        -   `chatBuddy.js`: Core identity/persona of ChatBuddy.
        -   `memoryInstructions.js`: Memory protocol (`[bio: ...]` add/delete/update rules).
        -   `modelBehaviour.js`: Chat rules and formatting guidelines.
        -   `responseProtocol.js`: Response protocol (used for the `helper` model).
        -   `responseProtocolFirst.js`: First-response protocol (used for the `helper` model).
    -   `InstructionAbstraction/`: Assemblers that compose the instruction modules.
        -   `CoreInstructions.js`: Assembles chatBuddy + modelBehaviour + memoryInstructions into the core system prompt.
        -   `CoreInstructionMemory.js`: Memory-management prompt used for the `helper` model.
    -   `README.md`: Warning note about modifying this folder.
-   `lib/`: Core backend modules.
    -   `config.js`: Environment variables, Drive mode/scopes, cache TTLs, limits, and web-search settings/prompt.
    -   `auth.js`: Google OAuth, HttpOnly cookie sessions, access-token refresh, `/auth/*` routes.
    -   `cache.js`: Per-user in-memory cache keyed by refresh token (chats, files with byte cap, history, memories), idle cleanup, per-key locking.
    -   `drive.js`: Google Drive primitives — folder resolution, JSON/binary read/write/list/delete.
    -   `stores.js`: Domain stores for `user.json` (incl. web search toggle + TinyFish key), `history.json`, memories, `chats/<chatId>.json`, and `library/<chatId>/chat-files.json`.
    -   `model.js`: Prompt builder, tool-tag parser (`[search:]`, `[scrape:]`), visibility filter, and end-of-response tag parser (`[bio:]`, `[title:]`, `[temp:]`).
    -   `search.js`: TinyFish integration — `[search: query]` (TinySearch) and `[scrape: url]` (TinyFetch) tools.
    -   `migrate.js`: One-shot migration from the legacy compressed app-data blob.
-   `routes/`: Express routers.
    -   `storage.js`: `/loadUser`, `/saveUser`, `/loadChats`, `/loadChat`, `/loadChatFiles`, `/file`, `/upload`, `/rename`, `/deleteChat`, `/loadMemory`, `/deleteMem`, `/importChat`.
    -   `message.js`: `/message` streaming pipeline — edit/regenerate handling, file attachment injection, web tool loop (up to 9 search/scrape rounds), response persistence.
-   `.env.dev`: Environment variables for the development environment.
-   `index.js`: Server bootstrap — middleware, static frontend, and route mounting.
-   `package.json`: Defines the project's dependencies and scripts.