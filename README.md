# Local AI Chat

Browser chat UI for a local Ollama instance. Zero dependencies; requires Node 18+ and Ollama.

    npm start        # or: node server.js
    open http://localhost:3456

Environment variables: `PORT` (default 3456), `OLLAMA_URL` (default http://127.0.0.1:11434).

- **Saved chats** are stored in `data/chats.json` on this machine.
- **Quick Chats** are held in browser memory only and are deleted when the tab is closed or reloaded.
- The server binds to 127.0.0.1 only and rejects non-local Host/Origin headers.
