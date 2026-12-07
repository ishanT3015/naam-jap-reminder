/**
 * Naam Jap voice server — turns a custom naam into a short MP3, so the app
 * never carries an API key.
 *
 *   POST /voice  { "naam": "हरे कृष्ण", "voice": "maharaj", "device": "<random id>", "take": 0 }
 *                take — Redo's count: picks the next Google voice in the key's
 *                list (0 = the first). ElevenLabs ignores it.
 *   → 200 audio/mpeg            the spoken naam; X-Voice-Engine says who made it:
 *                               "eleven" (the cloned voices) or "google" (backup)
 *   → 400 { error: "bad_naam" } empty, too long, or not a name
 *   → 429 { error: "limit" }    this phone (or network) used today's new voices
 *   → 503 { error: "off" }      no engine could make it right now
 *
 * Where a voice comes from, in order:
 *   1. Saved copy — every voice made is kept in KV, so a naam said once (राधे
 *      राधे, हरे कृष्ण…) is served free and instantly to everyone after, in the
 *      same voice — and keeps working even if ElevenLabs is never renewed.
 *   2. ElevenLabs — the cloned voices, while the account works and the
 *      app-wide DAILY_CAP isn't used up.
 *   3. Google Cloud Text-to-Speech, Chirp 3 HD — a real Hindi male or female
 *      voice, inside Google's free monthly allowance; GOOGLE_DAILY_CAP keeps it
 *      there. Skipped when no GOOGLE_TTS_KEY is set.
 * When none can, the app makes the voice on the phone itself.
 *
 * Limits are counted per UTC day in KV, and only when a new voice was actually
 * made (saved copies are free): PER_DEVICE per phone, PER_IP per IP (so a
 * reinstall can't reset it), DAILY_CAP ElevenLabs voices across everyone (the
 * ceiling on what one day can cost) and GOOGLE_DAILY_CAP Google ones.
 *
 * Secrets / vars (see README.md):
 *   ELEVENLABS_API_KEY  secret — `npx wrangler secret put ELEVENLABS_API_KEY`
 *   GOOGLE_TTS_KEY      secret — `npx wrangler secret put GOOGLE_TTS_KEY` (optional)
 *   VOICES              var    — the ElevenLabs voices people can pick, as JSON
 *                                {"maharaj": "<voice id>", "devi": "<voice id>"};
 *                                the app sends a key, never an id, and the first
 *                                one is used when it sends none or an unknown one
 *   VOICE_ID            var    — older single-voice setting, used if VOICES is empty
 *   MODEL_ID            var    — eleven_v3, which follows the mood tags below
 *   VOICE_PROMPT        var    — how every naam is said; {naam} is replaced by
 *                                the naam, e.g. "[calm] [reverently] {naam}."
 *   VOICE_PROMPTS       var    — a voice's own tone, as JSON by voice key
 *                                {"devi": "[happily] [warmly] {naam}!"};
 *                                voices not listed use VOICE_PROMPT
 *   GOOGLE_VOICES       var    — the backup voices for each key, as JSON lists,
 *                                {"maharaj": ["hi-IN-Chirp3-HD-Charon", ...], ...};
 *                                the first is the usual one, Redo steps through
 *                                the rest and back round
 *   GOOGLE_RATES        var    — speaking rate per key (0.25–2.0), as JSON
 *   DAILY_CAP           var    — ElevenLabs voices per day for the whole app
 *   GOOGLE_DAILY_CAP    var    — Google voices per day for the whole app
 */

const DEFAULT_PROMPT = '[calm] [reverently] {naam}.';
const DEFAULT_GOOGLE = {
    maharaj: ['hi-IN-Chirp3-HD-Charon', 'hi-IN-Chirp3-HD-Orus', 'hi-IN-Chirp3-HD-Fenrir', 'hi-IN-Chirp3-HD-Puck'],
    devi: ['hi-IN-Chirp3-HD-Aoede', 'hi-IN-Chirp3-HD-Kore', 'hi-IN-Chirp3-HD-Leda', 'hi-IN-Chirp3-HD-Zephyr'],
};

const PER_DEVICE_DEFAULT = 30;
const PER_IP_DEFAULT = 60;   // a home or office Wi-Fi is shared by a few phones
const GOOGLE_CAP_DEFAULT = 800;    // 800 × 40 chars (the longest naam) × 31 days < 1M free a month
const MAX_LEN = 40;   // same as the app's input maxlength

// letters and combining marks from any script, plus spaces and a little
// punctuation people put in naams (श्री-राम, Hare-Krishna, राधे.राधे)
const NAAM_OK = /^[\p{L}\p{M}][\p{L}\p{M}\s'.\-]*$/u;

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    // the app reads these from another origin (Capacitor's https://localhost)
    'Access-Control-Expose-Headers': 'X-Voice-Engine, X-Voices-Left',
    'Access-Control-Max-Age': '86400',
};

const json = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
});

const parse = (raw, fallback) => {
    try { const v = JSON.parse(raw || ''); return v && typeof v === 'object' ? v : fallback; }
    catch { return fallback; }
};

async function sha(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

const audio = (body, engine, left) => new Response(body, {
    headers: {
        ...CORS,
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
        'X-Voice-Engine': engine,
        ...(left != null ? { 'X-Voices-Left': String(left) } : {}),
    },
});

/** ElevenLabs: the cloned voice, or null if it couldn't (account off, out of credits, down). */
async function elevenLabs(env, voiceId, model, text) {
    if (!env.ELEVENLABS_API_KEY || !voiceId) return null;
    // v3 takes stability only as 0 / 0.5 / 1 — 0.5 ("Natural") follows the
    // tags while keeping the voice the same from naam to naam
    const voice_settings = model.startsWith('eleven_v3')
        ? { stability: 0.5, similarity_boost: 0.8 }
        : { stability: 0.6, similarity_boost: 0.8 };
    try {
        const res = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_64`,
            {
                method: 'POST',
                headers: { 'xi-api-key': env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
                body: JSON.stringify({ text, model_id: model, voice_settings }),
            });
        if (!res.ok) {
            console.log('ElevenLabs error', res.status, (await res.text()).slice(0, 300));
            return null;
        }
        return await res.arrayBuffer();
    } catch (e) {
        console.log('ElevenLabs unreachable', String(e));
        return null;
    }
}

/** Google Chirp 3 HD: a real Hindi voice, or null if it couldn't. */
async function google(env, voiceName, rate, text) {
    if (!env.GOOGLE_TTS_KEY || !voiceName) return null;
    try {
        const res = await fetch(
            `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(env.GOOGLE_TTS_KEY)}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    input: { text },
                    voice: { languageCode: voiceName.split('-').slice(0, 2).join('-'), name: voiceName },
                    audioConfig: { audioEncoding: 'MP3', speakingRate: rate },
                }),
            });
        if (!res.ok) {
            console.log('Google TTS error', res.status, (await res.text()).slice(0, 300));
            return null;
        }
        const { audioContent } = await res.json();
        if (!audioContent) return null;
        return Uint8Array.from(atob(audioContent), c => c.charCodeAt(0)).buffer;
    } catch (e) {
        console.log('Google TTS unreachable', String(e));
        return null;
    }
}

export default {
    async fetch(request, env) {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
        const url = new URL(request.url);
        if (request.method !== 'POST' || url.pathname !== '/voice') return json(404, { error: 'not_found' });

        let body;
        try { body = await request.json(); } catch { return json(400, { error: 'bad_request' }); }

        const naam = String(body?.naam ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
        const device = String(body?.device ?? '').slice(0, 64);
        if (!naam || naam.length > MAX_LEN || !NAAM_OK.test(naam)) return json(400, { error: 'bad_naam' });
        if (!/^[\w-]{8,64}$/.test(device)) return json(400, { error: 'bad_request' });

        // only voices listed here can be used — a phone picks one by its key
        let voices = parse(env.VOICES, {});
        if (!Object.keys(voices).length && env.VOICE_ID) voices = { default: env.VOICE_ID };
        const googleVoices = { ...DEFAULT_GOOGLE, ...parse(env.GOOGLE_VOICES, {}) };
        const keysList = Object.keys(voices).length ? Object.keys(voices) : Object.keys(googleVoices);
        const voiceKey = keysList.includes(body?.voice) ? body.voice : keysList[0];

        // what each engine would say — the mood is set per voice; v3 reads the
        // [tags] as how to say it, not as words. The naam's own trailing dots
        // would fight the prompt's ending, so they go. Google gets the bare naam:
        // it would speak the tags aloud.
        const said = naam.replace(/[.\s]+$/, '');
        const model = env.MODEL_ID || 'eleven_v3';
        const prompts = parse(env.VOICE_PROMPTS, {});
        const prompt = (Object.hasOwn(prompts, voiceKey) && prompts[voiceKey]) || env.VOICE_PROMPT || DEFAULT_PROMPT;
        const elevenText = prompt.includes('{naam}') ? prompt.split('{naam}').join(said) : `${prompt} ${said}`;
        const elevenId = voices[voiceKey];
        // Redo steps through the key's list; a single name still works as a list of one
        const googleList = [].concat(googleVoices[voiceKey] || []).filter(Boolean);
        const take = Math.max(0, Math.floor(Number(body?.take) || 0));
        const googleName = googleList.length ? googleList[take % googleList.length] : null;
        const rates = parse(env.GOOGLE_RATES, {});
        const googleRate = Math.min(2, Math.max(0.25, Number(rates[voiceKey]) || 0.9));

        // 1. saved copies: the cloned voice first, then the backup
        const savedKey = {
            eleven: `c:e:${await sha(`${elevenId}|${model}|${elevenText}`)}`,
            google: `c:g:${await sha(`${googleName}|${googleRate}|${said}`)}`,
        };
        if (elevenId) {
            const hit = await env.LIMITS.get(savedKey.eleven, 'arrayBuffer');
            if (hit) return audio(hit, 'eleven');
        }

        const day = new Date().toISOString().slice(0, 10);
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        const keys = {
            device: `d:${day}:${device}`,
            ip: `i:${day}:${ip}`,
            eleven: `a:${day}`,
            google: `g:${day}`,
        };
        const [byDevice, byIp, elevenToday, googleToday] = await Promise.all(
            [keys.device, keys.ip, keys.eleven, keys.google].map(async k => Number(await env.LIMITS.get(k)) || 0));
        const perDevice = Number(env.PER_DEVICE) || PER_DEVICE_DEFAULT;
        const perIp = Number(env.PER_IP) || PER_IP_DEFAULT;
        const overLimit = byDevice >= perDevice || byIp >= perIp;

        // 2. ElevenLabs, for a new naam
        let made = null, engine = null;
        if (!overLimit && elevenId && elevenToday < Number(env.DAILY_CAP || 300)) {
            made = await elevenLabs(env, elevenId, model, elevenText);
            if (made) engine = 'eleven';
        }

        // 3. Google — its saved copy first (free), then a new one
        if (!made && googleName) {
            const hit = await env.LIMITS.get(savedKey.google, 'arrayBuffer');
            if (hit) return audio(hit, 'google');
            if (!overLimit && googleToday < (Number(env.GOOGLE_DAILY_CAP) || GOOGLE_CAP_DEFAULT)) {
                made = await google(env, googleName, googleRate, said);
                if (made) engine = 'google';
            }
        }

        if (!made) return json(overLimit ? 429 : 503, { error: overLimit ? 'limit' : 'off' });

        // keep it for everyone after; count only voices that were made, kept two
        // days so the day rolls cleanly
        const ttl = { expirationTtl: 60 * 60 * 48 };
        await Promise.all([
            env.LIMITS.put(savedKey[engine], made),
            env.LIMITS.put(keys.device, String(byDevice + 1), ttl),
            env.LIMITS.put(keys.ip, String(byIp + 1), ttl),
            engine === 'eleven'
                ? env.LIMITS.put(keys.eleven, String(elevenToday + 1), ttl)
                : env.LIMITS.put(keys.google, String(googleToday + 1), ttl),
        ]);

        return audio(made, engine, Math.max(0, perDevice - byDevice - 1));
    },
};
