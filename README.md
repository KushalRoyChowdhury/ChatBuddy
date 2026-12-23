# 💬 ChatBuddy - Your Intelligent Conversational AI

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Version](https://img.shields.io/badge/version-4.0-blue)](changelogs.md)

Welcome to ChatBuddy, a feature-rich web application that brings advanced AI models to your browser — connect **any OpenAI-compatible provider** via a custom endpoint URL and API key.

### [![Live Demo](https://img.shields.io/badge/Try%20Live%20Now-Click%20Here-brightgreen)](https://chatbuddy2026.onrender.com)

![ChatBuddy Homepage](frontend/public/screenshot/home.png)

---
## ✨ Key Features

-   **💬 Multi-Chat Support**: Manage multiple conversations at once. Each chat is saved independently, allowing you to switch between different topics and contexts without losing your history.
-   **🖼️ Image Sharing**: Upload and discuss images directly in the chat.
-   **📂 File Sharing**: Share text and Markdown files in the chat.
-   **🔌 Bring Your Own Provider**: Any OpenAI-compatible endpoint with your own API key and model name.
-   **💭 Thinking Mode**: Toggle Thinking in the prompt bar to make the model reason step-by-step before answering.
-   **🤔 Model Thinking Transparency**: See the AI's reasoning process.
-   **🔎 Web Search & Page Reading (Optional)**: Enable Web Search in Options and add your own free TinyFish API key — the model can search the web (`[search: query]`) and read pages (`[scrape: url]`) for up-to-date information.
-   **📝 Persistent State**: Chats, files, memories, and settings live in your Google Drive app data — only a lightweight chat-list cache (localStorage) and session prefs (active chat, selected model) stay in the browser.
-   **🔄 Cross-Device Sync**: Each chat is its own file in Google Drive, loaded on demand. Switch devices and pick up exactly where you left off.
-   **🔗 Deep Links**: Shareable chat URLs (`/c/<chatId>`) open the chat directly.
-   **🗂️ File Library**: Uploaded images and documents stay in your Drive chat library until you delete the chat.
-   **✈️ Automatic Migration**: Existing chats, memories, settings, and images are carried over on first login.
-   **🧠 Advanced Memory System**: A diff-based memory protocol — the AI remembers, forgets, and updates facts about you automatically and reliably.
-   **🔧 Full Configurability**: Custom instructions, endpoint URL, API key, model name, and optional Web Search in Settings.
-   **💻 Rich Markdown & Code Rendering**: Full GFM Markdown and LaTeX support.
-   **🛠️ Utility Features**: Export/import chats and export memories.
-   **📱 Responsive Design**: A clean, modern, and fully responsive UI.
-   **🌗 Auto Dark Mode**: The UI automatically adapts to your system's theme.
-   **🚄 Performance Friendly**: Enjoy a smooth and snappy UI with memoized components; for an even smoother experience, especially on lower-end devices, you can toggle off **Advanced Rendering** in the **Options** menu.

---

## 🛠️ Built With

-   [![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)](https://reactjs.org/)
-   [![Node.js](https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
-   [![Express.js](https://img.shields.io/badge/Express.js-000000?logo=express&logoColor=white)](https://expressjs.com/)
-   [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

<details>
<summary>⚙️ Technologies Used</summary>

-   **Frontend**:
    -   React
    -   Tailwind CSS
    -   Framer Motion for animations.
    -   `react-markdown` for rendering Markdown.
    -   `katex` for rendering LaTeX.
    -   `react-syntax-highlighter` for code highlighting.
-   **Backend**:
    -   Node.js with Express
    -   `googleapis` for per-chat Google Drive storage.
    -   `express-fileupload` for file uploads.
    -   `cookie-parser` with HttpOnly cookie sessions.
    -   `pako` for reading legacy compressed app data during migration.
    -   TinyFish (TinySearch + TinyFetch) for optional web search & page reading (user-supplied API key).
-   **Build Tools & Utilities**:
    -   `react-scripts`
    -   `nodemon`
    -   `dotenv`

</details>

---

## 🚀 Getting Started

To use ChatBuddy locally, you'll need to set up both the frontend and the backend.

### Prerequisites

-   Node.js (which includes npm)

### Frontend Setup

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/KushalRoyChowdhury/ChatBuddy
    cd ChatBuddy/frontend
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

3.  **Run the development server:**
    ```bash
    npm start
    ```
    The application will be available at `http://localhost:3000`.

### Backend Setup

1.  **Navigate to the backend directory:**
    ```bash
    cd ../backend
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

3.  **Run the server:**
    ```bash
    npm start
    ```
    The backend server will start on port `8000`.

---

## 📂 Project Structure

For a detailed explanation of the project structure, please see the [Project Structure](ProjectStructure.md) file.

---

### How to get your API Key & Endpoint:

A **custom endpoint URL and API key are required** — any OpenAI-compatible provider works.

1.  Paste the **endpoint URL** and **API key** into the ChatBuddy **Options** menu.
2.  Set your model name.
3.  Optionally toggle **Enable Web Search** and paste a free **TinyFish API key** for web search.

---

## 🛠️ How the Memory System Works

The **main model** manages memory inline via a **diff-based protocol** — it appends memory directives (`[bio: +remember]` / `[bio: -forget]` / update pairs) at the end of its response, which ChatBuddy parses silently and never shows in the UI.

**Memory Actions**:
-   `remember` — store a fact permanently.
-   `forget` — remove a fact.
-   `update` — replace an old fact with a new one.

The AI adds and updates memories on its own — you can view, delete, and export them from the `Saved Memories` modal.

---

## 📜 Changelog

For a detailed list of changes, see the [Changelog](changelogs.md).

---

## 🤝 Contributing

This project is considered feature-complete, but contributions for stability and security are welcome. If you find a bug or have a suggestion for improvement, please open an issue or submit a pull request.

---

## 👥 Contributors

- [KushalRoyChowdhury](https://github.com/KushalRoyChowdhury)

---

## 📧 Contact

[Kushal Roy Chowdhury](mailto:contact.kushalprojects@gmail.com)

---

## 📜 Source Code

The application source code is available on GitHub. If you find it useful, please consider giving it a star!

---

## 📜 License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.

---

*Thank you for using ChatBuddy!*

---

*v4.0.0 - By [KushalRoyChowdhury](https://github.com/KushalRoyChowdhury)*
