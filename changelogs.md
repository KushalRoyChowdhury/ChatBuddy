# Changelog

All notable changes to this project will be documented in this file.

*The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)*.

## [4.2.0] - 2026-12-26

### Added
- **Edit assistant responses** — hover an AI reply and click the pencil to rewrite it manually. Saved as a new branch page on the same turn (same append-only tree as prompt edits and regenerations), so the original and all variants stay switchable. Counts toward the same edit quota (x/y) as prompt edits, applies instantly, and branches under the assistant reply like a regeneration.

### Changed
- **One memory per turn** — regenerating, editing a prompt, or editing the response overrides the turn's previous memory operation instead of stacking a second one, so a turn never leaves duplicate or conflicting memory updates.

## [4.1.0] - 2026-12-25

### Added
- **Web tools** — the AI can search the web using **TinyFish**. An API key is required; enter it in **Settings › Options** and toggle web search on.
- **Developer Mode** toggle in Options (below Advanced Rendering). When ON, your custom instruction becomes the entire system prompt — no built-in prompt, user info, or memories are injected, and memory features are disabled. Web tools still work: their instructions are appended only when web search is toggled on with a valid TinyFish key.
- The toggle state is saved in `user.json` and sent with every `/message` request.

### Changed
- **Chats and app data are stored gzipped in your Google Drive** (level 9). Existing uncompressed files are still read automatically — no migration needed.
- **Large requests are sent gzipped** from the browser to the server (JSON bodies over 1 KB), so sending a message or importing a chat uses less data.

## [4.0.0] - 2026-12-23
**STORAGE REWORK — CHATS NOW LIVE IN YOUR GOOGLE DRIVE**

### Changed
- **Every chat is now saved as its own file** in your Google Drive app data — no more syncing one giant bundle. Chats load on demand, so startup is faster and one chat can't affect another.
- **Nothing is stored in the browser anymore** (no localStorage). Your chats, memories, settings, and files come from your Drive on every device.
- **Files are kept in your Drive chat library** — no more automatic deletion of attachments after 24 hours. Files stay until you delete the chat.
- **Memory management**: the AI handles remembering; you can view, delete, and export memories from the modal.
- **Simpler Retry**: the response footer is now just a Retry button (plus the memory badge when something is remembered).
- **Neutral grey user bubbles** — reasoning, chat, and image prompts now share one clean look.
- **Secure sessions**: login now uses HttpOnly cookies.
- Chat import/export stays; full app-data import/export was retired (chats are individual files now).

### Added
- **Deep links**: shareable chat URLs (`/c/<chatId>`).
- **Automatic migration**: your existing chats, memories, settings, and attached images are converted to the new layout on first login. The old backup file is kept safely in your app data.

### Fixed
- Retry/footer appearing only after a reload.
- Full chat flicker when starting a new chat.
- Assistant message flicker when a response completed.
- Memory badge now updates immediately after each response.

## [3.2.0] - 2026-12-20

### Added
- Added select to reply.

## [3.1.0] - 2026-12-11

### Added
- More accurate recent memory.

## [3.0.0] - 2026-12-06
**MAJOR ARCHITECTURAL UPGRADE**

### Added
- **OpenAI-compatible API support**: Custom chat completions endpoint URLs — bring any OpenAI-compatible provider. Google-only lock removed.
- **Customizable Context Window** in Settings *(32k to 1M)*.
- **Edit Prompt**: Edit any previous prompt and re-send; old exchange is replaced.
- **Regenerate Response**: Re-roll any assistant response with one click.
- Thinking toggle moved into the prompt bar.

### Changed
- **Custom endpoint & API key are now MANDATORY** — no more optional/fallback hosted keys.
- Memory system rework.
- Improved permanent memory reliability.
- Image attachments older than 24hrs are purged *(was 48hrs)*.
- End-of-response tag parsing: title/bio tags stripped from the UI and delivered as structured JSON.
- Timestamp metadata (`<metadata>`) only injected on the current prompt.
- Drive sync now includes Custom Endpoint, Basic Model & Context Window settings.
- Access token refresh is now forced with per-user token caching — no more auth drops on long sessions.

## [2.5.2] - 2026-04-18

### Changed
- Switched Basic model from Gemma 3 27B to Gemma 4 31B.
- Improved Basic model for structured reasoning and long chat consistency with higher 12k context window across all user configs.
- Rate Limits re-adjusted.
- UI Improvements.

### Fixed
- Issue where sending a integer can result in `400: Bad Request`.

## [2.5.1] - 2026-03-05

### Changed
- Switched Advance model from Gemini 2.5 Lite to Gemini 3.1 Lite.

## [2.5.0] - 2025-12-05

### Changed
- Redesigned UI for more moddern & coherent look.
- Added support for upto 10 files in single prompt.

### Fixed
- Bug Fixes.

## [2.4.0] - 2025-12-01
*Most Refined & Stable update YET*
### Added
- New Login screen.
- Response Streaming for better experience.

### Fixed
- UI Improvements.

### Changed
- Memory Management Flow.

## [2.3.2] - 2025-11-14
**BACKUP THE APP DATA > LOGOUT > AND LOGIN AGAIN TO GRANT NEW SCOPE PERMISSIONS**

### Fixed
- Improved List rendering.
- Improved consistency in Dark Mode.
- Improved poem formating.
- Improved LaTeX rendering.

### Changed
- Increased Basic model limit on hosted version's DEMO ACCESS *(500 → 1000)*.
- Incresed Basic model context window *(~6k → ~8k)*. *NOTE: 8k Token only available with PERSONAL API KEY access*.
- Reduced Basic model Context Window for DEMO ACCESS (~6k → ~4k).
- Moved Application Data to Drive's `AppDataFolder`.

## [2.3.1] - 2025-11-07

### Added
- Advance Rendering toggle to turn off visual transparency and improve performance.

### Fixed
- Improved Performance in Dark Mode.
- Tuned Glassmorphism.
- UI Enhancements.
- Improved and fast login flow.

## [2.3.0] - 2025-11-06

### Added
- Auto Dark-Mode.

### Fixed
- UI Enhancements.
- Tuned Glassmorphism.
- Table Rendering on Small Screens.

## [2.2.5] - 2025-11-04

### Fixed
- Enhanced Rendering of LaTeX Equations *(Physics, Chemistry)*.
- UI Fixes.
- Issue where File UI disappears after uploading a file.
- UI Stability.

### Changed
- Tuned Model's Generation Parameters.

## [2.2.4] - 2025-11-02

### Fixed
- Improved Model Responses.
- Improved Memory Stability.
- Reduced Memory Repeatation.
- Error 400 if prompted in numbers.
- Better Poem and story formatting.
- Improved Text-Size rendering for small screens.
- Improved Time Awareness.
- Improved Animations.

### Changed
- Blured Elements.

## [2.2.3] - 2025-10-31

### Fixed
- UI Stability.
- Performance Improvements.
- Improved Security.

### Changed
- Dynamic Cloud Sync.
- Images older than 48hrs will be deleted due to localStorage constraints.
- Clears localStorage on token expiration & authentication failure.

## [2.2.2] - 2025-10-30

### Fixed
- Sidepanel Animation.
- Go To Bottom button.
- Auto-Scroll.
- Improved general experience.

### Changed
- Improved Data Compression *(Backward Compatible & Auto-Migration)*.
- Real-Time local time awareness on models.
- Clears localStorage on logout.

## [2.2.1] - 2025-10-29

### Fixed
- App Data Import.

### Changed
- UI Improvements.

## [2.2] - 2025-10-28
**Major Patch Update**

### Added
- Auto Generated Chat-Title.
- Daily Usage Tracker *(EXPERIMENTAL feature update. May change or get removed in future)*.

### Fixed
- Improved Token Efficiency. Now experience longer conversations with same context windows.
- UI Improvements.
- Memory Improvements & Stability *(Now handled by separate model)*.
- Improved Image Handling for performance.
- Improved Data Security.
- Optimized Network Bandwidth.
- Improved Stability for better experience.

### Changed
- Memory Management Flow.
- Image Generation will be available till 2025-NOV-12.
- Increased daily Image Generation limit from 10 to 25.

## [2.1.1] - 2025-10-21

### Added
- Global Login with Google support.

### Fixed
- Improved Cloud Sync Responsiveness.
- Improved Personalization.
- UI Enhancements.

## [2.1.0] - 2025-10-21

### Added
- Cloud Sync Support *(via USER Google Drive)*.

### Changed
- UI Enhancements & customization.

## [2.0.0] - 2025-10-20

### Added
- Multi-Chat Support.

### Changed
- UI Enhancements for more features and modern design.
- Reduced Visual Clutter.
- Video Sharing now support upto 50MB.

## [1.6.1] - 2025-10-13

### Fixed
- Better rendering of complex Mathematical Equations.
- Performance improvements for weak Single-Core CPUs.
- Improved power efficiency.

## [1.6] - 2025-10-11

### Added
- Video & Audio Sharing Support upto 20MB *(Advance Model Only)*.

### Fixed
- Improved Context Handling with Files.

## [1.5.3] - 2025-10-09

### Fixed
- Model Improvements.

## [1.5.1] - 2025-09-20

### Fixed
- Minor UI fixes.


## [1.5] - 2025-09-18

### Added
- Image Generation *(1024x1024)*.
- File Sharing Support 'PDF, TXT, DOCX etc' *(Advance Model Only)*.

### Fixed
- Performance Improvement especially on low end hardware.
- Model Awareness.


## [1.4.1] - 2025-09-17

### Fixed
- Improved stability on image sharing *(now support upto 20MB)*.
- Minor bug fixes.
- ReTuned Censorship to maintain expressiveness.


## [1.4] - 2025-09-16

### Added
- Added Image Sharing Feature *(All Models)*.

### Fixed
- All issues happened with v1.3 are now resolved and tested.
- Public version updated to latest release.


## [1.3] - 2025-09-15

> *This is a huge upgrade architechtural upgrade, if you face any bugs or issues kindly mention in GitHub.*

### Fixed
- Major changes in server side to make responses consistent.
- Major improvement in Advance Reasoning for more deep think on complex tasks.
- Uses latest GenAI SDK.


## [1.2] - 2025-09-14

### Added
- Transparency in Model Thinking *(Advance Reasoning)*.
- Added Google Search Functionality *(Advance Model Only)*.
- Added a 'Creative Response' mode *(Basic Model Only)*.

### Fixed
- UI Scroll Bug Fixes on mobile devices.


## [1.1.2] - 2025-09-13

### Fixed
- Some UI alignment issues.
- Improve UX in mobile devices.

### Changed
- Some UI changes to feel more modern and for future compatibility.
- Tuned to be more *Creative* and *Accurate*.


## [1.1.1] - 2025-09-12

### Fixed
- Import/Export Memory button not showing.


## [1.1.0] - 2025-09-12

### Added
- Import Chat Functionality.
- Export as JSON.

### Fixed
- Resolved a bug that could cause excessive "thinking" time before the AI responded.


## [1.0.0] - 2025-09-08

### Added
- Initial release of the project as Open-Source.

*Thank you for using ChatBuddy!*
