# Naam Jap Reminder

A naam jap (mantra chanting) companion for Android. You pick a naam, such as राम or राधा वल्लभ श्री हरिवंश, and the app reminds you of it all day with a spoken popup over whatever app you're using. When you sit down to chant, it gives you a 3D mala to count on, and it keeps your history and streaks.

It is live on Google Play: **[Naam Jap Reminder](https://play.google.com/store/apps/details?id=com.naamjaap.app)**

<p align="center">
  <img src="docs/screenshots/home.png" width="200" alt="Home screen with the chosen naam and the reminder interval">
  <img src="docs/screenshots/reminder-popup.png" width="200" alt="Reminder popup sliding over the screen">
  <img src="docs/screenshots/counter-mala.png" width="200" alt="Counter with a 3D rosewood mala">
</p>
<p align="center">
  <img src="docs/screenshots/counter-styles.png" width="200" alt="Counter style picker: Ring, Mala, Mandala, Lotus, Cloud, Water">
  <img src="docs/screenshots/custom-voice.png" width="200" alt="Add your own naam with a male, female or recorded voice">
  <img src="docs/screenshots/history.png" width="200" alt="History with a weekly chart, streak and recent japs">
</p>

## What it does

- **Reminders that keep firing:** every N minutes the naam pops up over other apps and is spoken aloud. Reminders survive Doze, reboots, app updates and aggressive OEM battery managers.
- **Daily schedule:** reminders switch themselves on and off at set times each day, so nobody has to remember to press Start.
- **3D mala counter:** 108 rosewood beads, each rendered as a real sphere by a WebGL shader with wood grain and a varnish clear-coat. The strand moves on a spring with each tap. Other counter styles are Ring, Mandala and Lotus (Canvas 2D) and Cloud and Water (WebGL).
- **Your own naam, your own voice:** type any naam and have it spoken in a male or female Hindi voice, record it yourself, or upload an MP3.
- **History:** week, month and all-time charts, day streaks, and mala totals.
- **Polish:** light and dark themes, wallpapers, festival artwork, an animated opening, in-app updates and the Play in-app review sheet.

## How it's built

```
┌──────────────── Android app (Capacitor 8) ───────────────────┐
│  Web UI: index.html · app.js · styles.css                    │
│    mala.js      WebGL mala, spring physics                   │
│    looks.js     WebGL Cloud / Water counters                 │
│    devotional.js Canvas Mandala / Lotus counters             │
│    splash.js    opening animation                            │
│                         │  Capacitor plugins                 │
│  Native Java (android/app/src/main/java/com/naamjaap/app)    │
│    OverlayService      foreground service, popup over apps   │
│    AlarmReceiver       exact alarms, wake lock hand-off      │
│    ReminderWatchdog    WorkManager check on the alarm chain  │
│    BootReceiver        restores reminders after reboot/update│
│    DailySchedule       daily auto on/off edges               │
│    InAppUpdatePlugin   Play in-app updates                   │
└──────────────────────────┬───────────────────────────────────┘
                           │ POST /voice  (naam text only)
┌──────────────────────────▼───────────────────────────────────┐
│  voice-server/  Cloudflare Worker                            │
│    cache (KV) → ElevenLabs → Google Chirp 3 HD → on-device   │
│    per-device, per-IP and daily cost caps                    │
└──────────────────────────────────────────────────────────────┘
```

### Engineering highlights

- **Reliable background reminders on Android.** Exact alarms alone aren't dependable on many phones, so the app layers four mechanisms: a foreground service, an exact-alarm chain, a 2-minute in-process heartbeat, and a WorkManager watchdog that re-arms the chain if the OS killed it. Boot, quick-boot and package-replaced broadcasts restore state without resetting the countdown.
- **Custom WebGL rendering in a WebView.** The beads are shaded per pixel with 3D wood grain, clear-coat reflections and contact shadows. Frames run only while something moves, and the app respects reduced motion and battery saver.
- **API keys stay off the phone.** The app sends only the naam text to a small Cloudflare Worker, which holds the keys. Every voice it generates is cached in KV, so a common naam is generated once and served free after that. Rate limits and a daily spend cap keep costs bounded, and if every engine is unavailable the app falls back to on-device speech.
- **Permissions in context.** Notification, overlay and battery-optimization permissions are asked when the feature that needs them is first used, not on launch, and the app waits for the user's answer from each settings screen instead of polling.

## Tech stack

| Layer | Tools |
|---|---|
| App shell | Capacitor 8, Android (min SDK 24, target SDK 36) |
| UI | Vanilla JavaScript, HTML, CSS, WebGL, Canvas 2D |
| Native | Java: foreground service, AlarmManager, WorkManager, Play Core (updates, review) |
| Backend | Cloudflare Workers + KV, ElevenLabs, Google Cloud Text-to-Speech |

## Running it

```bash
npm install
npm run build        # copies the web app into www/
npm run sync         # npx cap sync android
npm run open         # opens the Android project in Android Studio
```

Tests for the counter styles and the opening animation:

```bash
npm run test:mala
npm run test:devotional
npm run test:splash
```

Release signing reads `android/keystore.properties`, which is not in the repo. Debug builds work without it. The voice server has its own setup guide in [`voice-server/README.md`](voice-server/README.md).

## Project layout

```
index.html, app.js, styles.css   main app
mala.js, mala.css, looks.js,     counter styles
devotional.js, splash.js
sw.js, manifest.json             offline / PWA support
assets/, fonts/, sounds/,        images, fonts, audio
festival-icons/, icons/
scripts/                         build script and tests
android/                         Capacitor Android project + native Java
voice-server/                    Cloudflare Worker for naam voices
docs/screenshots/                README images
```

## License

© 2026 Ishan. All rights reserved. This code is shared for viewing only and may not be copied, reused or published. See [LICENSE](LICENSE).
