# Share a chat with guests

Ember can share one Kiln chat live to people in a browser — no account, VPN or app on their side.
Sharing runs from the Ember desktop app through the end-to-end encrypted relay at
`share.getemberbots.com`. Never send someone your remote password, provider key or Kiln token to
invite them; the share link is the only credential they need.

## Share a chat

1. Open a Kiln chat in the desktop app. Choose **Share**, review the tool safety mode and guest
   prompt limit, then create the link.
2. Copy the link and send it privately. **The link itself is the encryption key**: anyone who has
   the full link can read the conversation and join. There is no per-guest approval step — up to
   16 guests can join with just the link and a chosen name.
3. If the link might be forwarded, turn on **Require a join code** before creating it and share
   the code over a channel where you know who you're talking to. A forwarded URL alone then cannot
   join.
4. Guests can chat until they reach the link's prompt limit (10, 25, 50 or a custom number of your
   choice; unlimited is available but warns, because guests spend your model API budget). A short
   per-minute burst cap and a 16 KB size cap apply to each message regardless.
5. Choose **Stop sharing** to end it. Ending a share also ends it for every guest at once; make a
   fresh link to invite people again.

## What your guests can learn

**Guests see the full bot conversation** — everything you see, including earlier messages,
reasoning, tool runs and images, plus new output as it streams. Share a chat whose history you're
comfortable handing out in full; use a fresh chat without sensitive context if in doubt.

The conversation can also mention private material indirectly. Even in the most restrictive mode
the bot still knows the chat, so it can repeat old messages or file contents in its answers.
Guest prompts stay in your transcript, prefixed with their chosen name. Treat those prompts as
untrusted, even after you stop sharing.

## Tool safety while shared

You pick one of three modes when creating the link, and can change it while the share is live:

- **Ask me before running tools** (recommended): overrides auto-accept and YOLO for the chat, so
  every tool call waits for your explicit approval in Ember.
- **Chat only**: disables shell, file and code tools entirely. Guests can read and chat.
- **Keep current permissions**: keeps the chat's existing approval posture, including YOLO. Only
  pick this if you would be comfortable with the guest steering the bot yourself.

Whatever the mode, the `agents` and `schedule` tools stay blocked while a share is active, and
messaging or spawning Helpers stays blocked outside **Keep current permissions**.

A tool call parked while a share is active stays yours forever: it can never be released by
auto-accept or YOLO later, even after sharing ends. Ending a share also drops guest prompts still
waiting in the queue, so nothing a guest typed runs in an unshared chat. Work already running when
you stop is not cancelled — review it and use the chat's Stop control separately as needed.

## Availability

The share lives on your computer: the desktop app connects out to the relay and answers guests
locally. If Ember quits or your machine drops offline, guests see the share as paused; the relay
holds the room for about a minute of reconnection, then ends it. A share can run for at most 24
hours before the relay retires the room.

## Operate the relay

The worker in `packages/share-relay` serves the browser client and routes encrypted frames between
the host's outbound WebSocket and guests. No inbound port, public Kiln listener or VPN change is
needed on the host.

**Encryption.** The link fragment carries a random room key that never reaches the relay. Host and
guests derive per-guest AES-256-GCM session keys from it; the relay stores no prompts, transcripts
or keys — only in-memory routing state that disappears with the room. The relay can still see
connection metadata: room identifiers, timing, traffic sizes and IP addresses. You must trust
whoever serves the guest JavaScript and anyone who handles a complete link. Do not add analytics
or third-party scripts.

**Cost and abuse limits.** The relay rejects guest request bodies over 64 KiB before buffering
them, caps each room at 10 concurrent streams and 200 MiB of total traffic, times requests out at
30 seconds, and retires rooms after 24 hours. Per-IP rate limits apply to joins and guest
requests. Cloudflare zone-level rate limiting rules are a worthwhile addition on top; see
`packages/share-relay/README.md` for deploy steps and the optional `RELAY_ACCESS_TOKEN` host gate.

Deploy with `bun run build:guest`, then `wrangler deploy` using a gitignored `wrangler.local.toml`
as the README describes. For local verification, run the relay dev server and point Ember at it;
never use a production chat for a smoke test. Check approval, delivery in both directions, link
reuse, expiry, disconnection and ending a share while a tool waits.
