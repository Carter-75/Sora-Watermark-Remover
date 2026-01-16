# Sora HD Link Helper

Minimal client-side helper that takes an official Sora share link and tries to extract the direct MP4 URL (no re-encoding, no server-side proxy).

Notes:
- Client-side fetch may hit CORS; the app falls back to free public proxies (unreliable/rate-limited).
- This may break anytime if OpenAI changes the share page/CDN/auth.

## Tech

- Next.js App Router + TypeScript
- Bulma (with a small dark theme layer)

## Dev

```bash
npm install
npm run dev
```

Open http://localhost:3000 and paste a Sora share link like:

- https://sora.openai.com/p/s_xxxxxxxx
- https://sora.chatgpt.com/p/s_xxxxxxxx
