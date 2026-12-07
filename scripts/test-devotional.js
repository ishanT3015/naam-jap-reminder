'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const frames = new Map(), events = {}, media = [];
let serial = 0, now = 0, saver = false, dark = false, drawCalls = 0;
const finite = (...args) => { args.filter(a => typeof a === 'number').forEach(n => assert(Number.isFinite(n), 'finite canvas geometry')); drawCalls++; };
const gradient = () => ({ addColorStop: (n) => { assert(n >= 0 && n <= 1); } });
const context = new Proxy({ createLinearGradient: gradient, createRadialGradient: gradient }, { get: (o, key) => key in o ? o[key] : finite });
function canvas() { return { width: 288, height: 288, clientWidth: 360, setAttribute() {}, getContext: name => name === '2d' ? context : null }; }
function scene() {
    const classes = new Set();
    return { dataset: {}, classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) }, querySelector: () => null, insertBefore() {} };
}
const document = { hidden: false, body: { classList: { contains: c => c === 'battery-saver' ? saver : c === 'dark' && dark } }, createElement: canvas, addEventListener: (k, fn) => (events[k] ||= []).push(fn) };
const sandbox = { window: {}, document, devicePixelRatio: 2, matchMedia: () => { const m = { matches: false, addEventListener: (_, fn) => { m.change = fn; } }; media.push(m); return m; }, ResizeObserver: class { observe() {} }, requestAnimationFrame: fn => { frames.set(++serial, fn); return serial; }, cancelAnimationFrame: id => frames.delete(id) };
vm.createContext(sandbox);
for (const file of ['mala.js', 'looks.js', 'devotional.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), sandbox);
const Stage = sandbox.window.CounterStage;
assert.deepEqual(Array.from(Stage.styles, x => x.id), ['simple', 'beads', 'mandala', 'lotus'], 'new styles work without WebGL');
Stage.register({ id: 'cloud', name: 'Cloud', order: 5 }); // duplicate registration remains a no-op
assert.equal(Stage.styles.length, 4);
function settle(limit = 300) { let i = 0; while (frames.size && i++ < limit) { now += 1000 / 60; const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn(now)); } assert(i < limit, 'animation reaches rest'); }
const stage = new Stage(scene()); stage.setActive(true);
for (const id of ['mandala', 'lotus']) {
    stage.setStyle(id, 0);
    const look = stage.current;
    assert(look && look.ctx, 'created 2D renderer');
    assert.equal(frames.size, 0, 'no idle frames');
    assert(look.scene.classList.contains('spiritual-live'), 'fallback ring hidden only after drawing');
    const before = drawCalls;
    stage.tap(1); stage.tap(2); stage.tap(3);
    assert.equal(frames.size, 1, 'rapid taps share one animation'); settle();
    assert.equal(look.fill, 3 / 108); assert(drawCalls > before);
    stage.sync(107); stage.tap(108);
    assert.equal(look.target, 1, 'completion reveals entire design');
    for (let i = 0; i < 40; i++) { now += 1000 / 60; const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn(now)); }
    assert(look.fill > .99, 'full design shown before clearing');
    settle(); assert.equal(look.fill, 0); assert.equal(look.finish, null);
    stage.sync(107); stage.tap(108); stage.tap(109); settle();
    assert.equal(look.fill, 1 / 108, 'tap during completion starts next cycle');
    stage.tap(110); document.hidden = true; events.visibilitychange.forEach(fn => fn());
    assert.equal(frames.size, 0, 'hidden page cancels animation'); assert.equal(look.fill, 2 / 108);
    document.hidden = false; events.visibilitychange.forEach(fn => fn());
    saver = true; stage.tap(111); assert.equal(frames.size, 0); assert.equal(look.fill, 3 / 108);
    saver = false; stage.tap(112); saver = true; stage.cancel();
    assert.equal(frames.size, 0); assert.equal(look.fill, 4 / 108, 'battery saver settles in-flight progress'); saver = false;
    look.motion.matches = true; stage.tap(113); assert.equal(frames.size, 0); look.motion.matches = false;
    dark = true; stage.draw(); assert.equal(look.dark, true); dark = false;
    stage.tap(114); stage.setStyle('simple', 114); assert.equal(frames.size, 0); assert(!look.scene.classList.contains('spiritual-live'));
    stage.setStyle(id, 54); assert.equal(look.fill, .5, 'reselection restores progress');
    stage.sync(0); assert.equal(look.fill, 0); assert.equal(frames.size, 0);
}
stage.setActive(false);
console.log('PASS devotional: finite rendering, no-WebGL availability, idle, fast taps, 108 completion, immediate next cycle, reset, hidden page, reduced motion, battery saver, theme and style switching.');
