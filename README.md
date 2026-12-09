# Local AI Chat

Browser chat UI for a local Ollama instance. Zero dependencies; requires Node 18+ and Ollama.

    npm start        # or: node server.js
    open http://localhost:3456

Environment variables: `PORT` (default 3456), `OLLAMA_URL` (default http://127.0.0.1:11434).

- **Saved chats** are stored in `data/chats.json` on this machine.
- **Quick Chats** are held in browser memory only and are deleted when the tab is closed or reloaded.
- The server binds to 127.0.0.1 only and rejects non-local Host/Origin headers.

## Disney Characters Q&A (RAG)

- Built-in database: the live Disney API (all ~9,800 characters). Questions run through retrieval-augmented generation: chunks are embedded with `nomic-embed-text` (`ollama pull nomic-embed-text`), retrieved with hybrid dense + BM25 ranking, and answered with citations at temperature 0.1.
- The first question builds a search index in the browser (about 6-8 minutes, resumable). "Add database" accepts a link to a JSON API, JSON file or CSV (https or localhost, CORS-enabled, no credentials in the link).

## Using the hosted site (Vercel) with your own Ollama

The hosted page has no server, so it calls Ollama on your own computer:

1. Install Ollama and pull a chat model plus `nomic-embed-text`.
2. Allow the site: set `OLLAMA_ORIGINS=https://livingresearchdemo.vercel.app` and restart Ollama.
3. Open the site; click the status button to change the Ollama address if it is not `http://localhost:11434`.

Ollama is never exposed to the internet; each visitor needs their own local Ollama. Chrome or Edge may ask permission to access local network devices.
