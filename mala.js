/* The Counter's mala: a strand of polished rosewood beads in the hand — the
   sumeru and 107 beads, the part of the loop you hold in view and the rest
   running down out of sight at the bottom, into the hand.
   Each bead is rendered as a real 3D sphere by a small WebGL shader — wood
   grain that runs through it in three dimensions and turns as the bead turns
   on its thread, a varnish clear-coat with a soft studio reflection, contact
   shadows — over a 2D layer that carries the knotted cord and the sumeru's
   silk tassel.
   Each tap pulls the strand one bead on a spring. The pull is felt at the
   thumb first and reaches the far ends a moment later, the way a loose strand
   moves; the bead under the thumb lifts. The sumeru starts under the thumb,
   goes round and down into the hand, and comes back up the other side to the
   thumb at 108, its tassel dragging behind it. A whole mala sends a glint of
   gold once round. Frames run only while something moves — idle costs
   nothing. Without WebGL the beads are drawn in 2D instead. Reduced motion and
   battery saver jump to the end state. */
(() => {
    'use strict';
    const TAU = Math.PI * 2;
    const BOX = 260;              // the scene, in logical units — the SVG ring's viewBox
    const PAD = 16;               // the canvases reach past it all round: the tassel lies outside the loop
    const VIEW = BOX + PAD * 2;
    const CX = VIEW / 2, CY = VIEW / 2;
    const N = 108;                // the strand: the sumeru and 107 beads — the sumeru is back at the thumb at 108
    const R = 103;                // the loop's radius
    const BR = 11.3;              // bead radius — big enough for the wood to read
    const PITCH = 24.9;           // bead to bead: a bead and a knot
    const SUMERU_R = 15.5;        // the sumeru, the head bead where the strand's two ends are tied
    const SUMERU_GAP = SUMERU_R + 4.6 + BR;                // its centre to its neighbours': a fatter knot each side
    const LENGTH = SUMERU_GAP * 2 + (N - 2) * PITCH;       // the whole strand, round to the sumeru again
    // At the bottom the strand drops away out of sight, into the hand. Over the
    // last SINK of the way there the beads shrink, darken and curl in a little;
    // only in the last FADE do they fade — a band no bead ever comes to rest in
    // (resting beads sit an even pitch apart, or 6.5 / 13 off it past the
    // sumeru's wider gaps, so the nearest to the bottom rest at 311.8 and 323.7),
    // so a still mala never shows a half-faded ghost of a bead.
    const SHOWN = Math.PI * R - 1;                        // how far along the strand, each way from the thumb, is in view
    const FADE = 8;
    const SINK = 80;
    const SINK_IN = 7;            // how far in toward the middle the strand curls as it drops away
    const SPIN = 1.25;            // how far a bead turns on its cord per radian the strand moves
    const LAG = .085;             // the slack: how late the far ends feel the pull
    const SHIMMER_LAP = 1.05, SHIMMER_END = SHIMMER_LAP * (1 + .8 / TAU);   // the finishing glint: once round, then gone
    const NECK = 8, TASSEL_L = 44, TASSEL_SCALE = .75, STRANDS = 110;
    const REST_NECK = .6, REST_TIP = 1.15;   // a tassel lying loose by the loop curls back along it
    const SPRITE_PAD = BR * .5;   // room round a 2D bead for its shadow
    const STYLES = ['beads', 'simple'];

    // the strand: the sumeru at 0, then beads 1..107, each further round counter-clockwise
    const slotArc = j => (j === 0 ? 0 : SUMERU_GAP + (j - 1) * PITCH);
    const slot = c => ((c % N) + N) % N;
    /** Where along the strand the thumb is at count c: on bead c — on the sumeru at 0 and 108. */
    const posOf = c => slotArc(slot(c));
    /** How far the tap to count c pulls the strand: one bead, or the wider gap round the sumeru. */
    const stepTo = c => {
        const j = slot(c);
        return (j === 0 ? LENGTH : slotArc(j)) - slotArc(slot(j - 1));
    };
    // the knots: one between every two beads, and one each side of the sumeru
    const KNOTS = [SUMERU_R + 2.3,
        ...Array.from({ length: N - 2 }, (_, j) => slotArc(j + 1) + PITCH / 2),
        LENGTH - SUMERU_R - 2.3];
    /** Along the strand, folded to -LENGTH/2..LENGTH/2: it is a loop. */
    const wrapS = s => s - LENGTH * Math.round(s / LENGTH);

    // The 2D layer's colours, and the 2D fallback beads. Light from the upper left.
    const PALETTES = {
        light: {
            wood: ['#F3CFA2', '#D99A5C', '#9C5527', '#622F12', '#3E1C0A'],
            rim: 'rgba(255, 214, 165, .34)', shadow: 'rgba(70, 35, 12, .30)',
            cord: '#6E1B14', cordHi: 'rgba(196, 92, 66, .7)', knot: '#4E120D',
            glow: [242, 186, 72], marker: '#D9A441', castAlpha: .22,
            silk: [[0, '#5A110D'], [.1, '#C8402E'], [.22, '#A82519'], [.6, '#861A13'], [1, '#5E100C']],
            silkSheen: 'rgba(236, 120, 92, .9)', tasselShadow: 'rgba(60, 25, 10, .1)',
            neck: [[0, '#4E0F0B'], [.45, '#B8342A'], [.62, '#9C2419'], [1, '#4A0E0A']], neckTurns: 'rgba(40, 6, 4, .45)'
        },
        dark: {
            wood: ['#FFE0B8', '#EBAE6E', '#B26A36', '#76401B', '#4F260E'],
            rim: 'rgba(255, 222, 178, .42)', shadow: 'rgba(0, 0, 0, .55)',
            cord: '#8E2A20', cordHi: 'rgba(230, 120, 92, .7)', knot: '#6E1E17',
            glow: [252, 206, 102], marker: '#F2C65A', castAlpha: .45,
            silk: [[0, '#6E1611'], [.1, '#E0523C'], [.22, '#C03022'], [.6, '#9E2219'], [1, '#701510']],
            silkSheen: 'rgba(255, 150, 120, .9)', tasselShadow: 'rgba(0, 0, 0, .3)',
            neck: [[0, '#5E140F'], [.45, '#D0443A'], [.62, '#B0301F'], [1, '#58120D']], neckTurns: 'rgba(30, 4, 2, .5)'
        }
    };
    const GOLD = ['#FFF6D2', '#F6CF62', '#CD962C', '#8E5F12', '#5C3C07'];

    const smooth = t => t * t * (3 - 2 * t);
    const seeded = i => { const s = Math.sin(i * 12.9898 + 4.1414) * 43758.5453; return s - Math.floor(s); };

    /* ---------- 3x3 rotations (row-major) for each bead's orientation ---------- */
    function axisAngle(x, y, z, a) {
        const len = Math.hypot(x, y, z) || 1;
        x /= len; y /= len; z /= len;
        const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
        return [
            t * x * x + c, t * x * y - s * z, t * x * z + s * y,
            t * x * y + s * z, t * y * y + c, t * y * z - s * x,
            t * x * z - s * y, t * y * z + s * x, t * z * z + c
        ];
    }
    function mul3(a, b) {
        const m = new Array(9);
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            m[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
        }
        return m;
    }

    /* ---------- WebGL: beads as lit 3D spheres ---------- */
    const VERT = `
        attribute vec2 aPos;
        uniform vec2 uCenter;
        uniform float uSize;
        uniform float uRadius;
        uniform vec2 uView;
        varying vec2 vUV;
        void main() {
            vec2 px = uCenter + aPos * uSize;
            vUV = aPos * (uSize / uRadius);
            vec2 clip = px / uView * 2.0 - 1.0;
            gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
        }`;

    // a soft cast shadow on the page, down and to the right of each bead
    const FRAG_SHADOW = `
        precision mediump float;
        varying vec2 vUV;
        uniform float uAlpha;
        void main() {
            float a = uAlpha * exp(-dot(vUV, vUV) * 1.7);
            gl_FragColor = vec4(0.0, 0.0, 0.0, a);
        }`;

    const FRAG_BEAD = `
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        varying vec2 vUV;
        uniform float uPx;        // one pixel, in bead radii — for a clean edge
        uniform mat3 uRot;        // view space -> the bead's own space
        uniform vec2 uTan;        // along the cord, on screen — neighbours sit that way
        uniform float uSeed;
        uniform float uGild;      // 0 wood .. 1 polished gold
        uniform float uFade;      // 1 in view .. 0 gone down into the hand
        uniform float uDim;       // how far into the hand's shadow

        float hash(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float noise(vec3 x) {
            vec3 i = floor(x), f = fract(x);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
                           mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                       mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                           mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
        float fbm(vec3 p) {
            float s = 0.0, a = 0.5;
            for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
            return s;
        }

        // The studio: one large soft box upper left — an area light, so what it
        // leaves in the varnish is a soft rounded window, never a pinpoint — a
        // thin strip light behind on the right for the rim, a warm floor below.
        const vec3 BOX = vec3(-0.53, 0.6, 0.6);
        vec3 env(vec3 r) {
            // the box hangs upright, so its reflection is an upright rounded window
            vec3 c = normalize(BOX);
            vec3 ax = normalize(cross(vec3(0.0, 1.0, 0.0), c));
            vec3 ay = cross(c, ax);
            float d = dot(r, c);
            vec2 q = vec2(dot(r, ax), dot(r, ay)) / max(d, 0.05);
            float box = (1.0 - smoothstep(0.2, 0.44, abs(q.x))) * (1.0 - smoothstep(0.3, 0.6, abs(q.y))) * step(0.0, d);
            float strip = smoothstep(0.93, 0.99, dot(r, normalize(vec3(0.9, -0.05, 0.42))));
            vec3 floorC = vec3(0.07, 0.045, 0.03), ceilC = vec3(0.34, 0.31, 0.28);
            vec3 base = mix(floorC, ceilC, smoothstep(-0.6, 0.9, r.y));
            return base + vec3(1.0, 0.96, 0.9) * box * 2.6 + vec3(0.86, 0.9, 1.0) * strip * 0.7;
        }
        vec3 schlick(vec3 f0, float c) { return f0 + (1.0 - f0) * pow(1.0 - c, 5.0); }
        vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

        void main() {
            float r = length(vUV);
            float edge = 1.0 - smoothstep(1.0 - uPx * 1.4, 1.0 + uPx * 0.4, r);
            if (edge <= 0.0) discard;
            vec3 n = normalize(vec3(vUV.x, -vUV.y, sqrt(max(0.0, 1.0 - r * r))));
            vec3 v = vec3(0.0, 0.0, 1.0);
            float NoV = max(n.z, 0.001);

            // Rosewood, as it reads at this size: each bead its own shade, a broad
            // quiet figure, a few soft growth bands and the faintest fibre — no
            // speckle, which at a few millimetres reads as noise, not wood.
            vec3 o = uRot * n;
            float along = o.y;
            float dist = length(o.xz);
            float figure = fbm(vec3(along * 1.1, o.x * 2.2, o.z * 2.2) + uSeed * 9.0);
            float rings = fract(dist * 2.6 + figure * 1.4 + uSeed * 5.0);
            float band = smoothstep(0.0, 0.3, rings) * (1.0 - smoothstep(0.5, 1.0, rings));
            float fibre = noise(vec3(along * 1.5, o.x * 24.0, o.z * 24.0));
            vec3 tone = mix(vec3(0.105, 0.036, 0.019), vec3(0.175, 0.062, 0.03), uSeed);
            vec3 albedo = tone * (1.0 - 0.26 * band - 0.06 * fibre) * (0.84 + 0.32 * figure);

            // light: the soft box falls off smoothly into a deep shadow side
            vec3 L = normalize(BOX);
            float lam = dot(n, L);
            float wrap = pow(clamp(lam * 0.5 + 0.5, 0.0, 1.0), 2.4);
            vec3 key = vec3(1.0, 0.94, 0.86) * 2.7 * mix(max(lam, 0.0), wrap, 0.55);
            vec3 sky = mix(vec3(0.16, 0.11, 0.08), vec3(0.42, 0.4, 0.38), n.y * 0.5 + 0.5) * 0.32;
            // where it touches its neighbours on the cord, the light can't reach
            float ao = 1.0 - 0.45 * smoothstep(0.45, 1.0, abs(dot(vUV, uTan))) * (1.0 - 0.5 * n.z);

            vec3 refl = reflect(-v, n);
            vec3 wood = albedo * (key + sky);
            wood += env(refl) * schlick(vec3(0.045), NoV);      // the varnish
            wood *= ao;

            // gold is a mirror of its room: in the wood's dim studio it read olive,
            // so the metal sees a warm room — but a dimmer window than the wood's,
            // or on a bead this small the window fills it and the gold reads cream
            vec3 goldF0 = vec3(1.0, 0.74, 0.3);
            vec3 room = env(refl) * 0.42 + vec3(0.62, 0.48, 0.32) * (0.5 + 0.5 * refl.y);
            vec3 gold = room * schlick(goldF0, NoV) + goldF0 * key * 0.12;
            gold *= ao;

            vec3 col = mix(wood, gold, uGild);
            col = aces(col);
            col = mix(vec3(dot(col, vec3(0.299, 0.587, 0.114))), col, 0.9);   // a photograph's restraint
            col = pow(col, vec3(1.0 / 2.2));
            col *= 1.0 - uDim;                    // sinking toward the hand, into its shadow
            gl_FragColor = vec4(col * edge, edge) * uFade;
        }`;

    class BeadGL {
        constructor(canvas) {
            this.canvas = canvas;
            this.ok = false;
            try { this.init(); } catch (e) { this.ok = false; }
            canvas.addEventListener?.('webglcontextlost', e => { e.preventDefault(); this.ok = false; });
            canvas.addEventListener?.('webglcontextrestored', () => { try { this.init(); } catch (e) { this.ok = false; } });
        }

        init() {
            const gl = this.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false })
                || this.canvas.getContext('experimental-webgl');
            if (!gl || typeof gl.createShader !== 'function') return;
            const shader = (type, src) => {
                const s = gl.createShader(type);
                gl.shaderSource(s, src);
                gl.compileShader(s);
                if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
                return s;
            };
            const program = frag => {
                const p = gl.createProgram();
                gl.attachShader(p, shader(gl.VERTEX_SHADER, VERT));
                gl.attachShader(p, shader(gl.FRAGMENT_SHADER, frag));
                gl.bindAttribLocation(p, 0, 'aPos');
                gl.linkProgram(p);
                if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
                const u = {};
                const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
                for (let i = 0; i < n; i++) {
                    const name = gl.getActiveUniform(p, i).name;
                    u[name] = gl.getUniformLocation(p, name);
                }
                return { p, u };
            };
            this.bead = program(FRAG_BEAD);
            this.shadow = program(FRAG_SHADOW);
            const quad = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, quad);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            this.gl = gl;
            this.ok = true;
        }

        /** beads: [{ x, y, r, seed, rot (row-major 3x3), tan:[x,y], gild, lift, fade }] in device px */
        render(beads, castAlpha) {
            const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
            gl.viewport(0, 0, w, h);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);

            const s = this.shadow;
            gl.useProgram(s.p);
            gl.uniform2f(s.u.uView, w, h);
            for (const b of beads) {
                // raised under the thumb, a bead's shadow falls further off, and softer
                const up = 1 + b.lift * 1.3, soft = 1 + b.lift * .12;
                gl.uniform1f(s.u.uAlpha, castAlpha * b.fade * (1 - b.lift * .2));
                gl.uniform2f(s.u.uCenter, b.x + b.r * .1 * up, b.y + b.r * .24 * up);
                gl.uniform1f(s.u.uRadius, b.r * 1.02 * soft);
                gl.uniform1f(s.u.uSize, b.r * 1.75 * soft);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }

            const p = this.bead;
            gl.useProgram(p.p);
            gl.uniform2f(p.u.uView, w, h);
            const m = new Float32Array(9);
            for (const b of beads) {
                const R = b.rot;
                // view -> bead space is the transpose of the bead's rotation; WebGL
                // takes column-major, so the row-major rotation goes in as-is
                m.set(R);
                gl.uniformMatrix3fv(p.u.uRot, false, m);
                gl.uniform2f(p.u.uCenter, b.x, b.y);
                gl.uniform1f(p.u.uRadius, b.r);
                gl.uniform1f(p.u.uSize, b.r * 1.08);
                gl.uniform1f(p.u.uPx, 1 / b.r);
                gl.uniform2f(p.u.uTan, b.tan[0], b.tan[1]);
                gl.uniform1f(p.u.uSeed, b.seed);
                gl.uniform1f(p.u.uGild, b.gild);
                gl.uniform1f(p.u.uFade, b.fade);
                gl.uniform1f(p.u.uDim, b.dim || 0);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
        }

        clear() {
            if (!this.ok) return;
            const gl = this.gl;
            gl.viewport(0, 0, this.canvas.width, this.canvas.height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
        }
    }

    /* ---------- 2D fallback beads (no WebGL) ---------- */
    function beadSprite(tones, palette, k) {
        const pad = SPRITE_PAD;
        const size = Math.ceil((BR + pad) * 2 * k);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const c = canvas.getContext('2d');
        c.scale(k, k);
        const x = BR + pad, y = BR + pad;
        c.save();
        c.shadowColor = palette.shadow; c.shadowBlur = BR * .3; c.shadowOffsetY = BR * .13;
        c.fillStyle = tones[3];
        c.beginPath(); c.arc(x, y, BR * .95, 0, TAU); c.fill();
        c.restore();
        const body = c.createRadialGradient(x - BR * .38, y - BR * .42, BR * .06, x, y, BR);
        body.addColorStop(0, tones[0]); body.addColorStop(.22, tones[1]); body.addColorStop(.62, tones[2]);
        body.addColorStop(.88, tones[3]); body.addColorStop(1, tones[4]);
        c.fillStyle = body;
        c.beginPath(); c.arc(x, y, BR, 0, TAU); c.fill();
        const sx = x - BR * .34, sy = y - BR * .42;
        const spec = c.createRadialGradient(sx, sy, 0, sx, sy, BR * .46);
        spec.addColorStop(0, 'rgba(255, 252, 244, .95)'); spec.addColorStop(.35, 'rgba(255, 246, 228, .5)');
        spec.addColorStop(1, 'rgba(255, 240, 215, 0)');
        c.fillStyle = spec;
        c.beginPath(); c.ellipse(sx, sy, BR * .46, BR * .32, -.62, 0, TAU); c.fill();
        return canvas;
    }

    function glowSprite(rgb, k) {
        const r = BR * 2.8;
        const size = Math.ceil(r * 2 * k);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const c = canvas.getContext('2d');
        c.scale(k, k);
        const g = c.createRadialGradient(r, r, 0, r, r, r);
        g.addColorStop(0, `rgba(${rgb}, .6)`);
        g.addColorStop(.4, `rgba(${rgb}, .22)`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        c.fillStyle = g;
        c.fillRect(0, 0, r * 2, r * 2);
        return canvas;
    }

    /* ---------- the experience ---------- */
    class MalaExperience {
        constructor(canvas) {
            this.canvas = canvas;
            this.ctx = canvas.getContext('2d');
            this.scene = canvas.closest('.mala');
            const glCanvas = this.scene?.querySelector?.('.mala-gl') || null;
            this.gl = glCanvas ? new BeadGL(glCanvas) : null;
            if (glCanvas) glCanvas.hidden = !this.gl.ok;
            this.style = 'beads';
            this.active = false;
            this.count = 0;
            // where along the strand the thumb is, its spring target and speed
            this.pos = 0; this.target = 0; this.velocity = 0;
            this.shimmer = null;
            // the slack: the strand's last few moves, which the far side is still catching up on
            this.clock = 0; this.hist = []; this.movedAt = -Infinity;
            // the tassel: its neck (swing) dragged round after the sumeru, its cut ends (tip) a beat behind that
            this.swing = 0; this.swingV = 0; this.tip = 0; this.tipV = 0; this.sumeruPos = 0;
            this.raf = null; this.last = null;
            this.k = 0; this.theme = null; this.sprites = null;
            // each bead's resting orientation, so no two show the same grain
            this.orient = Array.from({ length: N }, (_, i) =>
                axisAngle(seeded(i) - .5, seeded(i + 1000) - .5, seeded(i + 2000) - .5, seeded(i + 3000) * TAU));
            this.sumeruOrient = axisAngle(.3, 1, .2, 1.1);
            this.strands = Array.from({ length: STRANDS }, (_, j) => ({
                u: j / (STRANDS - 1) - .5 + (seeded(j + 500) - .5) * .02,
                len: 1 - seeded(j + 600) * .1,
                alpha: .72 + seeded(j + 700) * .28,
                sheen: seeded(j + 800) > .82,
                wob: seeded(j + 900) * 2 - 1
            }));

            this.motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
            this.motion.addEventListener?.('change', () => this.settle());
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) this.settle(false);
                else if (this.active) this.draw();
            });
            if (typeof ResizeObserver !== 'undefined') {
                new ResizeObserver(() => { if (this.active) this.draw(); }).observe(canvas);
            }
            this.frame = now => {
                this.raf = null;
                const dt = this.last === null ? 1 / 60 : Math.min(1 / 30, (now - this.last) / 1000);
                this.last = now;
                const moving = this.step(dt);
                this.draw();
                if (moving && this.canAnimate) this.raf = requestAnimationFrame(this.frame);
                else this.last = null;
            };
        }

        get still() { return this.motion.matches || document.body.classList.contains('battery-saver'); }
        get canAnimate() { return this.active && !document.hidden && !this.still && this.style === 'beads'; }
        get usesGL() { return Boolean(this.gl?.ok); }

        /* ---- the app's hooks ---- */

        setStyle(style, count) {
            this.style = STYLES.includes(style) ? style : 'beads';
            if (this.scene) this.scene.dataset.malaStyle = this.style;
            // the header switch: its pill follows .active
            document.querySelectorAll('[data-mala]').forEach(b => {
                const on = b.dataset.mala === this.style;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', String(on));
            });
            this.sync(count);
        }

        setActive(active) {
            this.active = active;
            if (!active) { this.settle(false); return; }
            this.draw();
        }

        /** Jump to a count with no motion — page switches, naam changes, reset. */
        sync(count) {
            this.cancel();
            this.count = count;
            this.pos = this.target = posOf(count);
            this.velocity = 0;
            this.shimmer = null;
            this.rest();
            if (this.active) this.draw();
        }

        /** One bead pulled: the strand slides one bead on its spring — past the sumeru, the wider gap round it. */
        tap(count) {
            const delta = count - this.count;
            if (delta !== 1) { this.sync(count); return; }
            this.count = count;
            const step = stepTo(count);
            this.target += step;
            // a whole mala: the sumeru is home, and gold runs once round the strand
            if (count > 0 && count % N === 0) this.shimmer = 0;
            if (!this.canAnimate) { this.settle(); return; }
            this.velocity += step * 2;
            // the pull jerks the strand: the tassel, lying loose, is left behind a moment
            this.swingV += 1.4 + seeded(count) * .5;
            if (!this.hist.length) this.hist.push(this.clock, this.pos);
            if (this.raf === null) this.raf = requestAnimationFrame(this.frame);
        }

        cancel() {
            if (this.raf !== null) cancelAnimationFrame(this.raf);
            this.raf = null;
            this.last = null;
        }

        settle(redraw = true) {
            this.cancel();
            this.pos = this.target; this.velocity = 0;
            this.shimmer = null;
            this.rest();
            if (redraw && this.active && !document.hidden) this.draw();
        }

        /** Strand, slack and tassel all still, wherever the strand is now. */
        rest() {
            this.hist.length = 0;
            this.movedAt = -Infinity;
            this.sumeruPos = this.pos;
            this.swing = this.swingV = this.tip = this.tipV = 0;
        }

        /* ---- motion ---- */

        /** Where the thumb was along the strand `lag` seconds ago. */
        posAt(lag) {
            const h = this.hist;
            if (!h.length || lag <= 0) return this.pos;
            const t = this.clock - lag;
            for (let n = h.length - 2; n >= 0; n -= 2) {
                if (h[n] <= t) {
                    if (n === h.length - 2) return h[n + 1];
                    const f = (t - h[n]) / ((h[n + 2] - h[n]) || 1);
                    return h[n + 1] + (h[n + 3] - h[n + 1]) * f;
                }
            }
            return h[1];
        }

        /** A strand pulled at the thumb moves there first: the further along from it, the later. */
        lagFor(along) { return LAG * Math.min(1, Math.abs(along) / (Math.PI * R)); }

        step(dt) {
            this.clock += dt;
            const was = this.pos;
            // a slightly under-damped spring: it overshoots a hair and settles
            const accel = 230 * (this.target - this.pos) - 21 * this.velocity;
            this.velocity += accel * dt;
            this.pos += this.velocity * dt;
            if (Math.abs(this.target - this.pos) < .01 && Math.abs(this.velocity) < .1) {
                this.pos = this.target; this.velocity = 0;
            }
            if (this.pos !== was) this.movedAt = this.clock;
            const h = this.hist;
            h.push(this.clock, this.pos);
            while (h.length > 4 && h[2] <= this.clock - LAG) h.splice(0, 2);

            if (this.shimmer !== null) {
                this.shimmer += dt;
                if (this.shimmer > SHIMMER_END) this.shimmer = null;
            }

            // the tassel lies on the cloth by the sumeru. Dragged round, it trails
            // further behind the faster the sumeru goes, then eases back and settles;
            // its cut ends follow the neck on a spring of their own, so the threads curve
            const sp = this.posAt(this.lagFor(wrapS(-this.pos)));
            const omega = (sp - this.sumeruPos) / dt / R;        // the sumeru's speed round the loop
            this.sumeruPos = sp;
            this.swingV += (70 * (omega * .3 - this.swing) - 9 * this.swingV) * dt;
            this.swing += this.swingV * dt;
            this.tipV += (130 * (this.swing - this.tip) - 12 * this.tipV) * dt;
            this.tip += this.tipV * dt;
            const tassel = Math.abs(this.swing) + Math.abs(this.swingV) + Math.abs(this.tip - this.swing) + Math.abs(this.tipV);
            if (tassel < 2e-3 && sp === this.pos) this.swing = this.swingV = this.tip = this.tipV = 0;

            const slack = this.clock - this.movedAt < LAG;
            return this.pos !== this.target || slack || this.shimmer !== null || tassel >= 2e-3;
        }

        /* ---- drawing ---- */

        prepare() {
            const css = this.canvas.clientWidth || VIEW;
            const dpr = Math.min(3, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
            const px = Math.max(VIEW, Math.round(css * dpr));
            for (const cv of this.usesGL ? [this.canvas, this.gl.canvas] : [this.canvas]) {
                if (cv.width !== px || cv.height !== px) cv.width = cv.height = px;
            }
            const k = px / VIEW;
            const theme = document.body.classList.contains('dark') ? 'dark' : 'light';
            if (k !== this.k || theme !== this.theme || !this.sprites) {
                this.k = k; this.theme = theme;
                const p = this.palette = PALETTES[theme];
                this.sprites = {
                    wood: beadSprite(p.wood, p, k),
                    gold: beadSprite(GOLD, p, k),
                    glow: glowSprite(p.glow.join(', '), k)
                };
            }
        }

        /**
         * Where a point on the strand (s, along it from the sumeru) is now — the far
         * side a moment late: its angle on the loop, how far it is from the thumb,
         * how far it has sunk toward the hand at the bottom (drawn smaller, darker
         * and a little inward, as the strand drops away) and, at the very end,
         * fading out. Null when out of sight.
         */
        place(s) {
            const p = this.posAt(this.lagFor(wrapS(s - this.pos)));
            const u = wrapS(s - p);                  // + ahead of the thumb (to come), - behind (counted)
            const far = Math.abs(u);
            if (far >= SHOWN) return null;
            const sink = smooth(Math.min(1, Math.max(0, (far - SHOWN + SINK) / SINK)));
            const alpha = 1 - smooth(Math.min(1, Math.max(0, (far - SHOWN + FADE) / FADE)));
            return { a: -Math.PI / 2 - u / R, u, p, sink, alpha, r: R - sink * SINK_IN };
        }

        /** Every bead in sight: where, how lifted under the thumb, how gilded by the finishing shimmer. */
        layout() {
            const head = this.shimmer === null ? null : this.shimmer / SHIMMER_LAP * TAU;
            const beads = [];
            for (let j = 0; j < N; j++) {
                const at = this.place(slotArc(j));
                if (!at) continue;
                const { a, u, p, sink, alpha } = at;
                const lift = smooth(Math.max(0, 1 - Math.abs(u) / (PITCH * 1.1)));
                let gild = 0;
                if (head !== null) {
                    // a glint of gold running once round from the thumb, a tail behind it
                    const e = head - (((a + Math.PI / 2) % TAU + TAU) % TAU);
                    gild = e >= 0 ? smooth(Math.max(0, 1 - e / .75)) : smooth(Math.max(0, 1 + e / .12));
                }
                const sumeru = j === 0;
                const r = at.r + lift * 1.6;
                const size = (sumeru ? SUMERU_R : BR * (.965 + seeded(j + 4000) * .07))
                    * (1 + lift * .08) * (1 - sink * .55);
                beads.push({
                    j, a, p, lift, gild, sumeru, sink, alpha, size,
                    x: CX + Math.cos(a) * r,
                    y: CY + Math.sin(a) * r
                });
            }
            // the bead under the thumb is drawn last, over its neighbours; the sumeru over its own
            const order = b => b.lift + (b.sumeru ? .5 : 0);
            beads.sort((p, q) => order(p) - order(q));
            return beads;
        }

        draw() {
            const c = this.ctx;
            if (this.style !== 'beads') {
                c.setTransform(1, 0, 0, 1, 0, 0);
                c.clearRect(0, 0, this.canvas.width, this.canvas.height);
                this.gl?.clear();
                return;
            }
            this.prepare();
            const k = this.k, p = this.palette;
            const beads = this.layout();
            c.setTransform(1, 0, 0, 1, 0, 0);
            c.clearRect(0, 0, this.canvas.width, this.canvas.height);
            c.setTransform(k, 0, 0, k, 0, 0);
            c.imageSmoothingEnabled = true;
            if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';

            this.drawCord();

            // a knot between every two beads, the way a hand-knotted mala is strung;
            // a fatter one each side of the sumeru, where the ends are tied
            c.fillStyle = p.knot;
            for (const s of KNOTS) {
                const at = this.place(s);
                if (!at) continue;
                const big = s < SUMERU_GAP || s > LENGTH - SUMERU_GAP;
                const shrink = 1 - at.sink * .55;
                c.globalAlpha = at.alpha;
                c.beginPath();
                c.ellipse(CX + Math.cos(at.a) * at.r, CY + Math.sin(at.a) * at.r,
                    (big ? 2.5 : 1.8) * shrink, (big ? 2 : 1.4) * shrink, at.a, 0, TAU);
                c.fill();
            }
            c.globalAlpha = 1;

            const sumeru = beads.find(b => b.sumeru);
            if (sumeru) this.drawTassel(sumeru);

            if (this.usesGL) this.drawGL(beads);
            else beads.forEach(b => this.bead2d(b));
        }

        /** The cord: a twisted cotton thread, its twist moving with the strand, curling in and fading where it drops into the hand. */
        drawCord() {
            const c = this.ctx, p = this.palette;
            const top = -Math.PI / 2, solid = (SHOWN - SINK) / R;
            c.lineCap = 'round';
            c.lineWidth = 1.7;
            c.strokeStyle = p.cord;
            c.beginPath(); c.arc(CX, CY, R, top - solid, top + solid); c.stroke();
            // the ends, as the beads on them: thinning and curling in, then gone
            const parts = 14;
            const at = (dir, t) => {
                const a = top + dir * (solid + SINK * t / R), r = R - smooth(t) * SINK_IN;
                return [CX + Math.cos(a) * r, CY + Math.sin(a) * r];
            };
            for (const dir of [-1, 1]) {
                for (let i = 0; i < parts; i++) {
                    const t = (i + .5) / parts;
                    c.globalAlpha = 1 - smooth(Math.min(1, Math.max(0, (t * SINK - SINK + FADE) / FADE)));
                    c.lineWidth = 1.7 * (1 - smooth(t) * .55);
                    c.beginPath(); c.moveTo(...at(dir, i / parts)); c.lineTo(...at(dir, (i + 1) / parts)); c.stroke();
                }
            }
            c.globalAlpha = 1;
            c.lineCap = 'butt';
            c.save();
            c.lineWidth = .6;
            c.strokeStyle = p.cordHi;
            c.setLineDash([1.5, 1.7]);
            c.lineDashOffset = -this.pos;
            c.beginPath(); c.arc(CX, CY, R - .25, top - solid, top + solid); c.stroke();
            c.restore();
        }

        /**
         * The dhaga: a fine gold band, a neck of wrapped silk, then silk threads
         * fanning out — lying on the cloth by the sumeru, curled back along the loop.
         * Dragged round, the neck trails further and eases back; the cut ends trail
         * the neck, so the threads curve. Drawn under the 3D layer, so it comes out
         * from under the sumeru.
         */
        drawTassel(s) {
            const c = this.ctx, p = this.palette;
            // how far each part lies back from straight out: at rest a gentle curl,
            // dragged further, but never folding back over the beads
            const give = (x, fwd, back) => (x >= 0 ? fwd * Math.tanh(x / fwd) : back * Math.tanh(x / back));
            const sw = REST_NECK + give(this.swing, .45, .15), tp = REST_TIP + give(this.tip, .4, .15);
            const turn = s.a - Math.PI / 2;                 // the tassel's frame: +y straight out from the loop
            const down = a => [Math.sin(a), Math.cos(a)];   // out, swung by a
            const side = a => [Math.cos(a), -Math.sin(a)];
            const [dx, dy] = down(sw), [sx, sy] = side(sw);
            const [ex, ey] = down(tp), [fx, fy] = side(tp);
            const mid = (sw + tp) / 2;
            const reach = NECK + TASSEL_L;
            c.save();
            c.translate(s.x, s.y);
            c.rotate(turn);
            c.translate(0, s.size * .84);
            c.scale(TASSEL_SCALE, TASSEL_SCALE);

            // its shadow: a soft smudge, offset down and right on the page like the
            // beads' — that offset turned into the tassel's frame
            const cos = Math.cos(turn), sin = Math.sin(turn);
            c.save();
            c.globalAlpha = s.alpha;
            c.translate(dx * reach * .55 + (1.2 * cos + 2 * sin) / TASSEL_SCALE,
                dy * reach * .55 + (2 * cos - 1.2 * sin) / TASSEL_SCALE);
            c.rotate(-mid);
            c.scale(1, 2.6);
            const sh = c.createRadialGradient(0, 0, 0, 0, 0, 11);
            sh.addColorStop(0, p.tasselShadow);
            sh.addColorStop(1, 'rgba(0, 0, 0, 0)');
            c.fillStyle = sh;
            c.beginPath(); c.arc(0, 0, 11, 0, TAU); c.fill();
            c.restore();

            // the threads: one gradient down the tassel — a band of silk sheen near
            // the top where the light catches it, deepening toward the cut ends.
            // They flare out as they go, each lying a little its own way.
            const g = c.createLinearGradient(0, 0, ex * reach, ey * reach);
            p.silk.forEach(([at, col]) => g.addColorStop(at, col));
            c.lineCap = 'round';
            c.lineWidth = .55;
            for (const t of this.strands) {
                const u = t.u, w = t.wob;
                const x0 = dx * NECK + sx * u * 6, y0 = dy * NECK + sy * u * 6;
                const m = NECK + TASSEL_L * .48;
                const cx = dx * m + sx * (u * 12.5 + w * 1.2);
                const cy = dy * m + sy * (u * 12.5 + w * 1.2);
                const len = NECK + TASSEL_L * t.len;
                const x1 = ex * len + fx * (u * 22 + w * 2.2), y1 = ey * len + fy * (u * 22 + w * 2.2);
                c.globalAlpha = t.alpha * s.alpha;
                c.strokeStyle = t.sheen ? p.silkSheen : g;
                c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(cx, cy, x1, y1); c.stroke();
            }

            // the head: silk wound into a rounded knob, shaded round, its turns showing,
            // a tie where the threads are let go, a fine gold band at the top
            c.globalAlpha = s.alpha;
            c.rotate(-sw);
            const head = c.createLinearGradient(-4.8, 0, 4.8, 0);
            p.neck.forEach(([at, col]) => head.addColorStop(at, col));
            c.fillStyle = head;
            c.beginPath();
            c.moveTo(-2.8, 0);
            c.quadraticCurveTo(-5.2, NECK * .45, -3.4, NECK);
            c.lineTo(3.4, NECK);
            c.quadraticCurveTo(5.2, NECK * .45, 2.8, 0);
            c.closePath();
            c.fill();
            c.save();
            c.clip();
            c.strokeStyle = p.neckTurns;
            c.lineWidth = .32;
            for (let y = 1; y < NECK - .8; y += .95) {
                c.beginPath(); c.moveTo(-6, y + .25); c.lineTo(6, y - .25); c.stroke();
            }
            c.restore();
            c.fillStyle = p.neckTurns;
            c.fillRect(-3.6, NECK - .9, 7.2, .9);
            const band = c.createLinearGradient(-3.4, 0, 3.4, 0);
            [[0, '#7A4E0C'], [.38, '#F7DA92'], [.62, '#C8962E'], [1, '#6E450A']].forEach(([at, col]) => band.addColorStop(at, col));
            c.fillStyle = band;
            c.fillRect(-3.1, -.5, 6.2, 1.7);
            c.restore();
        }

        drawGL(beads) {
            const k = this.k;
            this.gl.render(beads.map(b => {
                // turn on the cord: around the cord's direction at this point
                const tx = -Math.sin(b.a), ty = Math.cos(b.a);       // along the cord, on screen (y down)
                const turn = axisAngle(tx, -ty, 0, b.p / R * SPIN);   // the same axis in view space (y up)
                let rot = mul3(turn, b.sumeru ? this.sumeruOrient : this.orient[b.j]);   // bead -> view
                // the dragging tassel tugs the sumeru round a little
                if (b.sumeru) rot = mul3(axisAngle(0, 0, 1, -this.swing * .35), rot);
                return {
                    x: b.x * k, y: b.y * k, r: b.size * k,
                    seed: b.sumeru ? .42 : seeded(b.j + 5000), rot, tan: [tx, ty],
                    gild: b.gild, lift: b.lift, fade: b.alpha, dim: b.sink * .4
                };
            }), this.palette.castAlpha);
        }

        bead2d({ x, y, gild, size, alpha }) {
            const c = this.ctx, s = this.sprites;
            const half = (BR + SPRITE_PAD) * size / BR;
            c.globalAlpha = alpha;
            c.drawImage(s.wood, x - half, y - half, half * 2, half * 2);
            if (gild > .01) {
                c.globalAlpha = gild * alpha;
                c.drawImage(s.gold, x - half, y - half, half * 2, half * 2);
            }
            c.globalAlpha = 1;
        }
    }

    // the strand's geometry, for the tests
    MalaExperience.posOf = posOf;
    MalaExperience.stepTo = stepTo;
    window.MalaExperience = MalaExperience;

    /* ---------- the Counter's styles: one slot, any number of looks ----------
       Each look registers itself here with an id (what settings save), a name
       and an icon for the picker, and optionally create(scene), returning a
       plugin with setActive / sync / tap / draw / cancel. Plugins are created
       the first time their look is chosen — the Ring never starts WebGL — and
       only the chosen one ever runs. A look with no plugin (the Ring) is the
       SVG ring, which app.js always keeps current.
       Adding a look: its own file calling CounterStage.register({...}), loaded
       after this one. The picker, saving, haptics and battery saver are shared. */
    const REGISTRY = [];

    class CounterStage {
        static register(def) {
            if (!def?.id || REGISTRY.some(d => d.id === def.id)) return;
            REGISTRY.push(def);
            REGISTRY.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
        }

        /** Whether this phone can show a look: one may say it needs, say, WebGL. */
        static usable(def) {
            try { return def.available ? Boolean(def.available()) : true; } catch (e) { return false; }
        }

        /** What the picker shows: id, name, icon — of the looks this phone can show. */
        static get styles() {
            return REGISTRY.filter(CounterStage.usable).map(({ id, name, icon }) => ({ id, name, icon }));
        }

        constructor(scene) {
            this.scene = scene;
            this.active = false;
            this.count = 0;
            this.plugins = {};
            this.id = null;   // nothing is built until a look is chosen
        }

        plugin(id) {
            if (!(id in this.plugins)) {
                const def = REGISTRY.find(d => d.id === id);
                let made = null;
                try { made = def?.create ? def.create(this.scene) : null; } catch (e) { made = null; }
                this.plugins[id] = made;
            }
            return this.plugins[id];
        }

        get current() { return this.id ? this.plugin(this.id) : null; }

        setStyle(id, count) {
            if (!REGISTRY.some(d => d.id === id && CounterStage.usable(d))) id = REGISTRY.find(CounterStage.usable)?.id;
            if (id !== this.id) this.plugins[this.id]?.setActive(false);
            this.id = id;
            if (this.scene) this.scene.dataset.malaStyle = id;
            this.sync(count);
            this.current?.setActive(this.active);
        }

        setActive(active) { this.active = active; this.current?.setActive(active); }
        sync(count) { this.count = count; this.current?.sync(count); }
        tap(count) { this.count = count; this.current?.tap(count); }
        draw() { this.current?.draw(); }
        cancel() { this.current?.cancel?.(); }
    }

    CounterStage.register({
        id: 'beads', name: 'Mala', icon: 'i-beads', order: 2,
        create: scene => {
            const canvas = scene?.querySelector?.('#malaCanvas');
            return canvas ? new MalaExperience(canvas) : null;
        }
    });
    // the Ring is the default look: first in the picker, and where unknown looks fall back
    CounterStage.register({ id: 'simple', name: 'Ring', icon: 'i-ring', order: 1 });

    window.CounterStage = CounterStage;
})();
