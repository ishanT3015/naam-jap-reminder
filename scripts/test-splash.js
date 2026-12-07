'use strict';

// Exercise the real opening (splash.js) with a virtual clock: it must release
// Home promptly, fly into the header when handed over, always clear its cover,
// and stay usable with no motion, no foil files or no canvas.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'splash.js'), 'utf8');
const META = { frames: 48, cols: 8, w: 132, h: 140, open: { frames: 16, cols: 4, w: 300, h: 318, end: .75 } };

async function run(options = {}) {
    let now = 0, serial = 0, drawCalls = 0, removed = false;
    const timers = new Map();
    const flights = [];
    const ctx = new Proxy({}, {
        get: (t, key) => key in t ? t[key] : (...args) => {
            for (const n of args) if (typeof n === 'number') assert(Number.isFinite(n), 'finite canvas numbers');
            if (key === 'drawImage') drawCalls++;
        },
        set: (t, key, v) => { t[key] = v; return true; },
    });
    function element(rect = { left: 0, top: 0, width: 40, height: 40 }) {
        const classes = new Set();
        const el = {
            style: {}, dataset: {}, width: 0, height: 0, clientWidth: 390, clientHeight: 800,
            classList: { add: c => classes.add(c), contains: c => classes.has(c) },
            has: c => classes.has(c),
            getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
            getContext: () => options.noCanvas ? null : ctx,
            querySelector: () => null,
            remove() { if (el === root) removed = true; },
            animate(keyframes, timing = {}) {
                let resolve; const finished = new Promise(r => { resolve = r; });
                const a = { keyframes, timing, finished, el };
                flights.push(a);
                later(timing.duration || 0, resolve);
                return a;
            },
        };
        return el;
    }
    const root = element(), canvas = element(), name = element(), veil = element(), wm = element({ left: 100, top: 440, width: 180, height: 44 }),
        wmA = element({ left: 105, top: 445, width: 170, height: 40 }), rem = element();
    const mark = element({ left: 20, top: 30, width: 48, height: 51 }), word = element({ left: 80, top: 40, width: 100, height: 24 }),
        wordA = element({ left: 80, top: 40, width: 97, height: 23 });
    root.querySelector = s => s === '.open-veil' ? veil : null;
    name.querySelector = s => ({ '.wordmark': wm, '.open-rem': rem })[s] || null;
    wm.querySelector = s => s === '.wm-a' ? wmA : null;
    word.querySelector = s => s === '.wm-a' ? wordA : null;
    canvas.getBoundingClientRect = () => ({ left: 120, top: 240, width: 150, height: 159 });
    const nodes = options.noRoot ? {} : { loading: root, openMala: canvas, openName: name };
    const body = element();
    const saved = { batterySaver: !!options.saver, dark: !!options.dark };

    function later(ms, fn) { const id = ++serial; timers.set(id, { at: now + ms, fn }); return id; }
    class FakeImage {
        set src(v) { this._src = v; later(options.slowFoil ? 5000 : 5, () => (options.badImage ? this.onerror : this.onload)?.()); }
    }
    const sandbox = {
        window: {}, Image: FakeImage, innerWidth: 390, innerHeight: 800,
        document: {
            hidden: false, body,
            getElementById: id => nodes[id] || null,
            querySelector: s => ({ '.nav-head .brand-mark .holo-mala': mark, '#homePage .nav-head .wordmark': word })[s] || null,
        },
        localStorage: { getItem: k => k === 'naamjaap' ? JSON.stringify(saved) : null },
        matchMedia: () => ({ matches: !!options.reduced }),
        fetch: () => options.noFoil ? Promise.reject(new Error('offline')) : Promise.resolve({ json: () => Promise.resolve(META) }),
        setTimeout: (fn, ms) => later(ms || 0, fn),
        clearTimeout: id => timers.delete(id),
        requestAnimationFrame: fn => later(16, () => fn(now)),
        cancelAnimationFrame: id => timers.delete(id),
        performance: { now: () => now },
        Promise, Math, JSON, Number, Error, String,
    };
    sandbox.window = sandbox;
    if (options.noAnimate) root.animate = undefined;
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox);

    const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    async function advanceTo(t) {
        await flush();
        for (;;) {
            let next = null;
            for (const [id, x] of timers) if (x.at <= t && (!next || x.at < next[1].at)) next = [id, x];
            if (!next) break;
            timers.delete(next[0]);
            now = next[1].at;
            next[1].fn();
            await flush();
        }
        now = t;
    }

    let doneAt = null;
    sandbox.window.splashDone.then(() => { doneAt = now; });
    await advanceTo(3000);
    assert.ok(doneAt !== null, 'the opening releases Home');
    if (options.noRoot) return { doneAt };
    assert.equal(sandbox.window.holoMalaPhase, .75, 'the header loop picks up where the sweep ends');
    const handoff = sandbox.window.splashHandoff;
    assert.equal(typeof handoff, 'function', 'a handover for app.js');
    handoff();
    assert.equal(sandbox.window.splashHandoff, null, 'the handover runs once');
    await advanceTo(6000);
    assert.ok(removed || root.has('hide'), 'the cover is gone after the handover');
    assert.equal(mark.style.visibility || '', '', 'the header mala is shown again');
    assert.equal(word.style.visibility || '', '', 'the header name is shown again');
    return { doneAt, drawCalls, flights };
}

(async () => {
    const normal = await run();
    assert.ok(normal.doneAt >= 2400 && normal.doneAt < 3000, `lands, holds a beat, then releases Home (${normal.doneAt} ms)`);
    assert.ok(normal.drawCalls > 20, 'the foil sweep is drawn');
    const flight = normal.flights.find(f => f.el && String(f.keyframes[1]?.transform || '').includes('translate('));
    assert.ok(flight, 'the sticker and the name fly to the header');

    const saver = await run({ saver: true });
    assert.ok(saver.doneAt < 2500, 'battery saver opens without the motion');
    assert.ok(!saver.flights.some(f => String(f.keyframes[1]?.transform || '').includes('translate(')), 'battery saver does not fly');

    await run({ reduced: true });
    await run({ dark: true });
    const offline = await run({ noFoil: true });
    assert.ok(offline.doneAt < 3000, 'no foil files: the name alone opens');
    await run({ badImage: true });
    const slow = await run({ slowFoil: true });
    assert.ok(slow.doneAt < 3300, 'a slow disk does not hold the opening');
    await run({ noCanvas: true });
    await run({ noAnimate: true });
    await run({ noRoot: true });
    console.log('splash: all opening checks passed');
})().catch(e => { console.error(e); process.exit(1); });
