'use strict';

// Bead mala renderer tests (mala.js) — no browser or extra dependency needed.
// They check motion and lifecycle: idle costs nothing, a tap animates and
// settles exactly one bead on, fast taps share one loop, a finished mala
// shimmers and restarts from empty, and reduced motion, battery saver and a
// hidden page never animate. How it looks still needs a visual check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const TAU = Math.PI * 2;
const queue = new Map(), handlers = {};
const scene = { dataset: {} }, label = { textContent: '' };
let serial = 0, now = 1000, saver = false, dark = false;
const noop = () => {};
const gradient = () => ({ addColorStop: noop });

function makeCanvas() {
    const calls = [];
    const context = new Proxy({
        drawImage: (...args) => {
            assert(args.slice(1).every(Number.isFinite), 'drawImage bounds must be finite');
            calls.push(args);
        },
        createRadialGradient: gradient,
        createLinearGradient: gradient
    }, { get: (o, key) => key in o ? o[key] : noop });
    return { width: 300, height: 300, clientWidth: 312, getContext: () => context, closest: () => scene, calls };
}

const canvas = makeCanvas();
const media = { matches: false, addEventListener: (_, fn) => { media.change = fn; } };
const document = {
    hidden: false,
    body: { classList: { contains: name => (name === 'battery-saver' && saver) || (name === 'dark' && dark) } },
    createElement: makeCanvas,
    getElementById: () => label,
    querySelectorAll: () => [],
    addEventListener: (name, fn) => { handlers[name] = fn; }
};
const sandbox = {
    window: {}, document, devicePixelRatio: 2,
    matchMedia: () => media,
    requestAnimationFrame: fn => { queue.set(++serial, fn); return serial; },
    cancelAnimationFrame: id => queue.delete(id),
    ResizeObserver: class { observe() {} }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'mala.js'), 'utf8'), sandbox);
const mala = new sandbox.window.MalaExperience(canvas);
const { posOf, stepTo } = sandbox.window.MalaExperience;

/** Run animation frames at 60fps until the loop stops (or give up). */
function settle(maxFrames = 400) {
    let frames = 0;
    while (queue.size && frames < maxFrames) {
        now += 1000 / 60; frames++;
        const batch = [...queue.values()]; queue.clear();
        batch.forEach(fn => fn(now));
    }
    return frames;
}
const close = (a, b, msg) => assert(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
// the strand: the sumeru and 107 beads, so the sumeru is under the thumb at 0 and back at 108
close(posOf(0), 0, 'the sumeru starts under the thumb');
close(posOf(108), 0, 'and is home again at 108');
let LENGTH = 0;
for (let c = 1; c <= 108; c++) LENGTH += stepTo(c);
close(LENGTH - posOf(107), stepTo(108), '108 taps take the whole strand once through the hand');
close(stepTo(5), stepTo(60), 'every bead is one even step');
assert(stepTo(1) > stepTo(5) && stepTo(108) > stepTo(5), 'the sumeru is bigger, with a knot each side: a wider step');

// style and first paint
mala.setStyle('beads', 7);
assert.equal(scene.dataset.malaStyle, 'beads');
mala.setActive(true);
assert.equal(canvas.width, 624, 'canvas matches its CSS size at device resolution');
const shown = mala.layout();
assert(shown.length >= 22 && shown.length <= 28, `big beads: only the part of the strand in the hand is in view (${shown.length})`);
assert(canvas.calls.length >= shown.length, 'every bead in view is drawn (2D fallback: no WebGL in node)');
assert.equal(queue.size, 0, 'idle costs nothing: no animation loop');
close(mala.pos, posOf(7), 'synced to the count');

// where the sumeru is: under the thumb at 0, going round and down into the hand,
// out of sight mid-mala, back up the other side and home at 108
const sumeruAt = c => { mala.sync(c); return mala.layout().find(b => b.sumeru) || null; };
close(sumeruAt(0).a, -Math.PI / 2, 'count 0: the sumeru is under the thumb');
assert(sumeruAt(6).x > sumeruAt(0).x, 'counting on, it goes round to the right');
assert.equal(sumeruAt(54), null, 'mid-mala it is down in the hand, out of sight');
assert(sumeruAt(100).x < sumeruAt(0).x, 'near the end it comes back up the left');
// still, every bead in view is whole: none ever rests half-faded at the bottom
for (let c = 0; c < 108; c++) {
    mala.sync(c);
    const ghost = mala.layout().find(b => b.alpha !== 1);
    assert(!ghost, `count ${c}: a still bead sits half-faded (alpha ${ghost && ghost.alpha})`);
}
mala.sync(7);

// one tap: animates, then lands exactly one bead on
mala.tap(8);
assert.equal(queue.size, 1, 'a tap starts the loop');
close(mala.target, posOf(8), 'the strand moves one bead');
const frames = settle();
assert(frames > 10 && frames < 150, `a tap — and the tassel's drag after it — settles within about two seconds (${frames} frames)`);
assert.equal(queue.size, 0, 'the loop stops once settled');
close(mala.pos, posOf(8), 'lands exactly on the bead');

// fast taps share one loop and land exactly
mala.tap(9); mala.tap(10); mala.tap(11);
assert.equal(queue.size, 1, 'rapid taps reuse the loop');
settle();
close(mala.pos, posOf(11), 'three fast taps land three beads on');
assert.equal(mala.count, 11);

// the slack: the pull reaches the far ends late; the tassel trails the sumeru
mala.sync(5);
mala.tap(6);
settle(4);
assert(mala.posAt(.08) < mala.pos, 'the far ends of the strand are still catching up');
assert(mala.swing > 0, 'the tassel trails behind as the sumeru is dragged round');
settle();
close(mala.posAt(.08), mala.pos, 'once settled the whole strand has caught up');
assert.equal(mala.swing, 0, 'and the tassel lies still');

// a count that jumps (reset, day change, another device) syncs without motion
mala.tap(500);
assert.equal(queue.size, 0, 'a jump does not animate');
close(mala.pos, posOf(500), 'a jump syncs the strand');
mala.sync(0);
close(mala.pos, 0, 'reset puts the sumeru home');

// finishing a mala: the sumeru comes home and a glint of gold runs once round
mala.sync(107);
mala.tap(108);
assert.equal(mala.shimmer, 0, 'a finished mala starts the shimmer');
settle(20);
assert(mala.layout().some(b => b.gild > .5), 'the beads catch the gold as it passes');
settle();
close(mala.pos, LENGTH, 'the sumeru is back under the thumb at 108');
assert.equal(mala.shimmer, null, 'the shimmer ends');
assert(mala.layout().every(b => b.gild === 0), 'and every bead is wood again');
assert.equal(queue.size, 0);

// battery saver, reduced motion and a hidden page never animate
saver = true;
mala.tap(109);
assert.equal(queue.size, 0, 'battery saver: no loop');
close(mala.pos, mala.target, 'battery saver: jumps straight to the end');
saver = false;
media.matches = true;
mala.tap(110);
assert.equal(queue.size, 0, 'reduced motion: no loop');
close(mala.pos, mala.target, 'reduced motion: jumps straight to the end');
media.matches = false;
mala.tap(111);
assert.equal(queue.size, 1);
document.hidden = true; handlers.visibilitychange();
assert.equal(queue.size, 0, 'hiding the page stops the loop');
close(mala.pos, mala.target, 'and finishes the motion');
document.hidden = false; handlers.visibilitychange();

// leaving the Counter stops everything; the Ring style never animates
mala.tap(112);
mala.setActive(false);
assert.equal(queue.size, 0, 'inactive: no loop');
mala.setActive(true);
mala.setStyle('simple', 112);
assert.equal(scene.dataset.malaStyle, 'simple');
mala.tap(113);
assert.equal(queue.size, 0, 'Ring: the canvas never animates');
mala.setStyle('wool', 113);
assert.equal(scene.dataset.malaStyle, 'beads', 'retired styles fall back to Beads');

// the theme rebuilds the bead sprites
const sprites = mala.sprites;
dark = true; mala.draw();
assert.notEqual(mala.sprites, sprites, 'dark mode re-renders the beads');
dark = false;

// a phone without WebGL: the 3D layer hides itself and the beads draw in 2D
const glCanvas = makeCanvas();          // its "webgl" context is the 2D mock: shaders never compile
const scene2 = { dataset: {}, querySelector: () => glCanvas };
const canvas2 = makeCanvas(); canvas2.closest = () => scene2;
const fallback = new sandbox.window.MalaExperience(canvas2);
assert.equal(fallback.usesGL, false, 'no WebGL: 2D beads');
assert.equal(glCanvas.hidden, true, 'no WebGL: the 3D layer is hidden');
fallback.setStyle('beads', 3); fallback.setActive(true);
assert(canvas2.calls.length >= 22, 'no WebGL: every bead in view still drawn');

// the Counter's style slot: looks register, are made when first chosen, and only one runs
const Stage = sandbox.window.CounterStage;
assert.deepEqual(Array.from(Stage.styles, s => s.id), ['simple', 'beads'], 'Ring first (the default), then Mala');
const stageCanvas = makeCanvas();
const stageScene = { dataset: {}, querySelector: sel => (sel === '#malaCanvas' ? stageCanvas : null) };
stageCanvas.closest = () => stageScene;
const stage = new Stage(stageScene);
stage.setActive(true);
stage.setStyle('simple', 5);
assert.equal(stageScene.dataset.malaStyle, 'simple');
assert.equal(stage.plugins.beads, undefined, 'the Ring never builds the bead renderer');
stage.tap(6);
assert.equal(queue.size, 0, 'Ring: nothing animates in canvas');
stage.setStyle('beads', 6);
assert.equal(stageScene.dataset.malaStyle, 'beads');
assert.ok(stage.plugins.beads, 'Mala builds its renderer when first chosen');
stage.tap(7);
assert.equal(queue.size, 1, 'Mala: a tap animates');
stage.setStyle('simple', 7);
assert.equal(queue.size, 0, 'switching away stops the old look at once');
stage.setStyle('nonsense', 7);
assert.equal(stageScene.dataset.malaStyle, 'simple', 'an unknown look falls back to the first: the Ring');
Stage.register({ id: 'diya', name: 'Diya', icon: 'i-diya', order: 3 });
Stage.register({ id: 'diya', name: 'Again', icon: 'i-x' });
assert.deepEqual(Array.from(Stage.styles, s => s.id), ['simple', 'beads', 'diya'], 'a new look slots in once, in order');
stage.setStyle('diya', 7);
assert.equal(stageScene.dataset.malaStyle, 'diya', 'a registered look can be chosen');
stage.setActive(false);

// looks that need what this phone lacks (Cloud and Water need WebGL) are never offered
Stage.register({ id: 'glass', name: 'Glass', icon: 'i-x', order: 5, available: () => false });
assert(!Array.from(Stage.styles, s => s.id).includes('glass'), 'a look this phone cannot show is not listed');
stage.setStyle('glass', 7);
assert.equal(stageScene.dataset.malaStyle, 'simple', 'and choosing it anyway falls back to the Ring');
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'looks.js'), 'utf8'), sandbox);
assert(!Array.from(Stage.styles, s => s.id).some(id => id === 'cloud' || id === 'water'), 'no WebGL (node): Cloud and Water stay out of the picker');

console.log('PASS mala: 108-bead strand in the hand (sumeru home at 0 and 108, out of sight mid-mala), idle cost, tap spring lands exactly, shared loop for fast taps, slack and tassel trail, jumps/reset, finishing glint, battery saver, reduced motion, hidden page, Ring style, theme, no-WebGL fallback, style slot, unavailable looks hidden.');
