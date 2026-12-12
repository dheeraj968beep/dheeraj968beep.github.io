# Live Topics — real website, free to launch

Live topic rooms: anyone creates a topic, people join instantly with just a
nickname (no signup), chat live with quoted replies, pictures and GIFs.
Topics live for a limited time — a big crowd extends the time, quiet topics
end by themselves. Black & white smooth bubble design.

**Cost: ₹0.** GitHub Pages hosts the site, Supabase free tier runs the
database, live chat and picture storage.

## What's in this folder

| File | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | The website (no build step) |
| `config.js` | Where your Supabase URL + anon key go |
| `supabase-schema.sql` | Database setup — run once in Supabase |
| `README.md` | This guide |

Until `config.js` is filled, the site runs in clearly-labelled **DEMO** mode
(simulated people, local only). Once configured, it is fully real: shared
topics, real live counts, real messages.

## Go live — exact steps

### HIS steps (only Dheeraj can do these — accounts/taps)

1. **Create free Supabase project** — supabase.com → Start your project →
   sign in with GitHub/Google → New project (name: `live-topics`, any region
   near India, e.g. Mumbai/Singapore; save the database password somewhere safe).
2. **Run the SQL** — in the project: SQL Editor → New query → paste the whole
   `supabase-schema.sql` → Run. (Creates tables, security, live chat, picture bucket.)
3. **Copy 2 values** — Project Settings → API: copy **Project URL** and
   **anon public** key. Send them to Muse, or paste into `config.js` yourself.
   The anon key is public-safe — Row Level Security protects the data.
   ⚠️ Never share the `service_role` key with anyone.
4. **Create GitHub repo** — github.com → New repository → name `live-topics`,
   Public → Create. (Or tell Muse the repo name and approve the push.)
5. **Turn on GitHub Pages** — repo → Settings → Pages → Source: Deploy from a
   branch → Branch: `main`, folder `/ (root)` → Save. Your site goes live at
   `https://<your-username>.github.io/live-topics/` in about a minute.

### Muse's steps (done / on your go-ahead)

- ✅ Built the full website + database schema (this folder)
- ✅ Tested locally in demo mode (guest join, create topic, chat UI)
- ⏳ On your approval: fill `config.js` with your Supabase values, push this
  folder to your GitHub repo, verify the live link end-to-end (create topic,
  second browser joins, messages/picture arrive live, timer extends)

## How it works

- **No signup wall:** tap topic → nickname → chatting in 5 seconds.
  Optional accounts table (`profiles`) is ready for later.
- **Topic life:** 2 hours at birth. Every message calls `touch_topic()`:
  busy rooms (20+ messages/10 min) gain 15–30 min, quiet rooms gain ~1 min
  and end on time. Hard cap 6 hours. Ended topics lock and leave home;
  timeout notice shows only to people who joined that topic.
- **Live count:** Supabase Realtime Presence per room — real people, real count.
- **Pictures:** uploaded to Supabase Storage bucket `topic-images` (5 MB max).
- **GIFs:** sticker picker + paste-a-GIF-link.
- **Spam guardrails:** 20 messages/minute per guest, length limits, no
  guest edit/delete. Moderation: delete rows in Supabase Table Editor.
- **Starter topics** (Trump, Modi, tax, marriage, creators, cricket) are
  seeded automatically on first load so home is never empty.

## Free-tier limits to know

Supabase free: 500 MB database, 1 GB storage, 200 realtime connections —
plenty for the first thousands of users. GitHub Pages: free, 100 GB/month
bandwidth. Pay only when it grows; a custom domain is optional later.

## Local test

```bash
cd live-topics && python3 -m http.server 8000
# open http://localhost:8000 — DEMO badge shows until config.js is filled
```
