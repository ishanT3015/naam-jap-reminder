# Naam Jap voice server

Makes the "Make voice" button in **Add your own naam** work. The app sends only
the naam text here; this server sends back a short MP3, which the app keeps on
the phone. Your API keys live only here, never in the app.

Where each voice comes from, in order:

1. **Saved copy** — every voice made is kept, so a naam made once (राधे राधे,
   हरे कृष्ण…) is free and instant for everyone after, in the same voice. These
   keep working even if ElevenLabs is never renewed.
2. **ElevenLabs** — the cloned Male / Female voices.
3. **Google Cloud, Chirp 3 HD** — real Hindi male / female voices, used when
   ElevenLabs can't (not renewed, out of credits, daily cap used). Optional:
   skipped until you add its key (below).
4. If none of these can, the **app makes the voice on the phone** itself.

This folder is **not** part of the app build (`scripts/build.js` doesn't copy it).

## One-time setup (about 10 minutes)

Run these from this `voice-server` folder.

1. **Log in to Cloudflare** (free account is fine):

   ```bash
   npx wrangler login
   ```

2. **Create the daily counter store**, then paste the `id` it prints into
   `wrangler.toml` where it says `PASTE_KV_ID_HERE`:

   ```bash
   npx wrangler kv namespace create LIMITS
   ```

3. **Put your Voice IDs** into `VOICES` in `wrangler.toml`
   (ElevenLabs → Voices → ⋯ on your voice → Copy voice ID).

4. **Add your ElevenLabs API key as a secret.** It asks you to paste it; it is
   stored encrypted on Cloudflare and never written to any file:

   ```bash
   npx wrangler secret put ELEVENLABS_API_KEY
   ```

   In ElevenLabs, make a key with only **Text to Speech** access and turn off
   usage-based billing / auto top-up so nothing can surprise you.

5. **Deploy:**

   ```bash
   npx wrangler deploy
   ```

   It prints your server address, like
   `https://naam-jaap-voice.<your-name>.workers.dev`.

6. **Point the app at it:** in `app.js`, set `VOICE_SERVER` to that address
   (no slash at the end), then build the app as usual.

## Google backup voice (optional, free tier)

Chirp 3 HD voices get 1 million free characters a month — a naam is about 15,
so that's ~65,000 voices. `GOOGLE_DAILY_CAP` (800 a day) keeps it inside that even if every naam were the longest allowed (40 characters).

1. Go to <https://console.cloud.google.com>, create a project (any name).
2. **Billing → link a billing account.** Google asks for a card even for the
   free tier; you're only charged above the free amount, which the daily cap
   keeps you under. Also add a **budget alert** (Billing → Budgets & alerts,
   e.g. ₹100) so you'd hear about it if anything changed.
3. **APIs & Services → Library →** search **Cloud Text-to-Speech API** → Enable.
4. **APIs & Services → Credentials → Create credentials → API key.** Then
   **Edit** the key → **API restrictions → Restrict key →** tick only
   **Cloud Text-to-Speech API** → Save.
5. Add it to the server (it asks you to paste it) and deploy:

   ```bash
   npx wrangler secret put GOOGLE_TTS_KEY
   npx wrangler deploy
   ```

The voices are set in `GOOGLE_VOICES` in `wrangler.toml` (Male: Charon,
Female: Aoede); the file lists all the others to try.

## Test it

```bash
curl -X POST https://naam-jaap-voice.<your-name>.workers.dev/voice -H "Content-Type: application/json" -d "{\"naam\":\"हरे कृष्ण\",\"device\":\"test-device-123\"}" --output test.mp3
```

`test.mp3` should say the naam.

## Change the mood

Every naam is said with `VOICE_PROMPT` in `wrangler.toml` (now
`[calm] [reverently] {naam}.`). Edit it and run `npx wrangler deploy`; the app
doesn't need an update. Voices already made keep the mood they were made with.

## Limits

- 30 new voices per phone per day, 60 per network (IP) per day (`PER_DEVICE`, `PER_IP`)
- `DAILY_CAP` ElevenLabs voices per day for the whole app (300 by default) —
  past it, new voices come from Google instead
- `GOOGLE_DAILY_CAP` Google voices per day for the whole app (800)
- Only voices that were actually made are counted; saved copies are free

## Test the backup

To hear the Google voice without touching ElevenLabs, deploy once with
`DAILY_CAP = "0"`, make a voice in the app, then put it back.

Logs: `npx wrangler tail`
