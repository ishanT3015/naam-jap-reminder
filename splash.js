/**
 * The opening. The holo mala sticker lands in the middle of the screen, like a
 * sticker pressed down, while one sweep of light turns across its foil; "Naam
 * Jap" rises in under it, with REMINDER below. When Home is up, the sticker and
 * the name fly into their own places in the header and the cover fades, so the
 * opening becomes the header. About 1.7 s from first frame to Home.
 *
 * Runs on its own, before app.js, from what's saved on the phone, so it starts
 * at once. app.js waits on window.splashDone (the landing is done), shows Home,
 * then calls window.splashHandoff() for the flight.
 *
 * The foil is baked (assets/holo-mala, see _holo-bake.html): sharp "open"
 * frames of the light's first three-quarter turn; the header's loop picks up
 * from there (window.holoMalaPhase). Battery saver and reduced motion: the
 * sticker and the name simply appear, and the cover fades. If the foil can't
 * load, the name carries the opening alone.
 */
(function () {
    const root = document.getElementById('loading');
    if (!root) { window.splashDone = Promise.resolve(); return; }

    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('naamjaap')) || {}; } catch (e) { }

    // dark from the first frame, not after app.js boots
    if (saved.dark) document.body.classList.add('dark');
    if (saved.batterySaver) document.body.classList.add('battery-saver');
    const dark = !!saved.dark;
    const still = !!saved.batterySaver || matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate = typeof root.animate === 'function';

    // the header's holo loop starts where the opening's sweep ends
    window.holoMalaPhase = .75;

    const cv = document.getElementById('openMala');
    const nameBox = document.getElementById('openName');
    const veil = root.querySelector('.open-veil');
    const wm = nameBox?.querySelector('.wordmark');
    const rem = nameBox?.querySelector('.open-rem');

    let resolveDone, done = false, raf = null;
    window.splashDone = new Promise(r => { resolveDone = r; });
    function finish() {
        if (done) return;
        done = true;
        clearTimeout(deadline);
        root.dataset.splashStage = 'ready';
        resolveDone();
    }
    // never hold the app hostage, whatever happens below
    const deadline = setTimeout(finish, 4000);

    const wait = ms => new Promise(r => setTimeout(r, ms));
    // a held beat once the sticker and the name are up, so the brand is seen
    const HOLD = 1500;
    const easeOut = p => 1 - Math.pow(1 - p, 3);
    const LAND = 'cubic-bezier(.2,.9,.3,1.2)', SOFT = 'cubic-bezier(.16,1,.3,1)', FLY = 'cubic-bezier(.65,0,.25,1)';
    const shadow = (y, b, a) => `drop-shadow(0 ${y}px ${b}px rgba(0,0,0,${a}))`;

    // ---- the foil: the sharp opening frames and their die-cut edge ----
    function loadFoil() {
        const dir = 'assets/holo-mala/';
        const img = n => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = dir + n; });
        const theme = dark ? 'dark' : 'light';
        const all = fetch(dir + 'holo-mala.json').then(r => r.json()).then(meta => {
            if (!meta.open) throw new Error('no opening frames');
            return Promise.all([img(`open-${theme}.webp`), img(`open-border-${theme}.png`)]).then(([sheet, edge]) => ({ meta, o: meta.open, sheet, edge }));
        });
        // a slow disk shouldn't hold the opening: without the foil, the name carries it
        return Promise.race([all, wait(700).then(() => null)]).catch(() => null);
    }

    let foil = null, ctx = null;
    function frame(f) {
        if (!ctx) return;
        const { o, sheet, edge } = foil;
        const i = Math.min(o.frames - 1, Math.floor(f)), k = Math.min(1, f - i), at = n => [(n % o.cols) * o.w, Math.floor(n / o.cols) * o.h];
        ctx.clearRect(0, 0, o.w, o.h);
        ctx.globalAlpha = 1;
        ctx.drawImage(edge, 0, 0);
        let [x, y] = at(i);
        ctx.drawImage(sheet, x, y, o.w, o.h, 0, 0, o.w, o.h);
        if (k > .002 && i < o.frames - 1) {
            [x, y] = at(i + 1);
            ctx.globalAlpha = k;
            ctx.drawImage(sheet, x, y, o.w, o.h, 0, 0, o.w, o.h);
            ctx.globalAlpha = 1;
        }
    }

    // the sticker sits at 40% down; the name just under it
    function layout() {
        const H = root.clientHeight || innerHeight;
        const cy = H * .4;
        if (foil) {
            const w = Math.min(150, (root.clientWidth || innerWidth) * .4), h = w * foil.o.h / foil.o.w;
            cv.style.width = w + 'px';
            cv.style.height = h + 'px';
            cv.style.left = `calc(50% - ${w / 2}px)`;   // not a transform: the landing and the flight use that
            cv.style.top = (cy - h / 2) + 'px';
            nameBox.style.top = (cy + h / 2 + 22) + 'px';
        } else {
            nameBox.style.top = (cy - 20) + 'px';
        }
    }

    async function run() {
        foil = await loadFoil();
        if (done) return;
        if (foil && cv) {
            cv.width = foil.o.w; cv.height = foil.o.h;
            ctx = cv.getContext('2d');
        }
        if (!ctx) foil = null;
        layout();

        if (still || !canAnimate) {
            // no motion: the sticker (where the sweep ends) and the name, then on
            if (foil) { frame(foil.o.frames - 1); cv.style.opacity = 1; }
            nameBox.style.opacity = 1;
            await wait(450 + HOLD);
            finish();
            return;
        }

        root.dataset.splashStage = 'landing';
        if (foil) {
            cv.animate([
                { opacity: 0, transform: 'scale(.55) rotate(-9deg)', filter: shadow(26, 30, 0), easing: LAND },
                { opacity: 1, transform: 'scale(1.04) rotate(2deg)', filter: shadow(16, 22, .22), offset: .62, easing: 'cubic-bezier(.3,0,.3,1)' },
                { opacity: 1, transform: 'none', filter: shadow(3, 6, .2) },
            ], { duration: 560, fill: 'forwards' });
            // one sweep of light across the foil while it lands
            // the light keeps turning through the held beat, easing to a stop
            const t0 = performance.now(), SWEEP = 1050 + HOLD, last = foil.o.frames - 1;
            const tick = now => {
                raf = null;
                const p = Math.min(1, Math.max(0, (now - t0 - 100) / SWEEP));
                frame(easeOut(p) * last);
                if (p < 1 && !document.hidden) raf = requestAnimationFrame(tick);
                else frame(last);
            };
            frame(0);
            raf = requestAnimationFrame(tick);
        }
        nameBox.style.opacity = 1;
        wm?.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
            { duration: 420, delay: foil ? 330 : 0, easing: SOFT, fill: 'both' });
        rem?.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
            { duration: 400, delay: foil ? 470 : 140, easing: SOFT, fill: 'both' });
        await wait((foil ? 900 : 700) + HOLD);
        finish();
    }

    // ---- the flight: app.js calls this once Home is shown under the cover ----
    function fadeOut() {
        root.classList.add('hide');
        setTimeout(() => root.remove(), 500);
    }
    window.splashHandoff = function () {
        window.splashHandoff = null;
        if (raf !== null) cancelAnimationFrame(raf);
        if (foil) frame(foil.o.frames - 1);
        const mark = document.querySelector('.nav-head .brand-mark .holo-mala') || document.querySelector('.nav-head .brand-mala');
        const word = document.querySelector('#homePage .nav-head .wordmark');
        if (still || !canAnimate || document.hidden || !mark || !word || !wm) { fadeOut(); return; }

        const fly = (el, to, extra = {}) => {
            const a = el.getBoundingClientRect(), b = to.getBoundingClientRect();
            if (!a.width || !b.width) return null;
            const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2);
            return el.animate([
                { transform: 'none', ...extra.from },
                { transform: `translate(${dx}px, ${dy}px) scale(${b.width / a.width})`, ...extra.to },
            ], { duration: 680, easing: FLY, fill: 'forwards' });
        };
        const hide = [mark, word];
        hide.forEach(e => { e.style.visibility = 'hidden'; });
        // the name flies text to text: the opening's "Naam Jap" onto the header's
        const flights = [
            foil ? fly(cv, mark, { from: { filter: shadow(3, 6, .2) }, to: { filter: shadow(0, 0, 0) } }) : null,
            fly(wm.querySelector('.wm-a') || wm, word.querySelector('.wm-a') || word),
        ];
        rem?.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 260, easing: 'ease-out', fill: 'forwards' });
        veil?.animate([{ opacity: 1 }, { opacity: 1, offset: .2, easing: 'ease-out' }, { opacity: 0 }], { duration: 680, fill: 'forwards' });
        const end = () => { hide.forEach(e => { e.style.visibility = ''; }); root.remove(); };
        const running = flights.filter(Boolean);
        if (!running.length) { end(); return; }
        Promise.all(running.map(f => f.finished)).then(end, end);
        setTimeout(end, 1200);   // a paused tab must not leave the header hidden
    };

    run().catch(finish);
})();
