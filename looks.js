/* The Counter's soft looks: Cloud and Water, drawn live in WebGL, each
   answering every tap.
   Cloud: a ring of 3D cotton puffs that fills in from the top as you count —
     sunlit tops, blue-grey undersides, a soft shadow on the page. Faint wisps
     trace the ring; with each count a new cloud billows up at the front and
     the ring nearby bobs after it. At 108 a golden-hour glow sweeps round and
     the clouds mist away for the next mala.
   Water: a round pond around the count, seen from above — a pale stone floor
     under clear water, the moving net of light a surface throws. Each tap
     drops a ripple near the middle that spreads to the rim, bending the floor
     and glinting as it goes; sunlight round the rim marks how far through the
     mala you are. At 108, one big slow wave.
   They plug into the Counter's style slot (mala.js) through a small shared
   base (Look). Frames run only while something moves; reduced motion and
   battery saver jump to the end. A phone without WebGL never lists them, and
   if one fails to draw, the Ring shows instead. */
(() => {
    'use strict';
    const Stage = window.CounterStage;
    if (!Stage) return;

    const TAU = Math.PI * 2;
    const BOX = 260, PAD = 14, VIEW = BOX + PAD * 2;    // logical units, like the mala's
    const CX = VIEW / 2, CY = VIEW / 2;
    const R = 104;                 // the ring's centre line
    const MALA = 108;
    const GROW = .32;              // radians: the soft front where the ring is filling in
    const GLOW_T = 1.2, CLEAR_T = 1.9;   // a finished mala: light goes round, then the ring clears

    const smooth = t => t * t * (3 - 2 * t);
    const clamp01 = t => Math.min(1, Math.max(0, t));
    const seeded = i => { const s = Math.sin(i * 12.9898 + 4.1414) * 43758.5453; return s - Math.floor(s); };
    const angDist = (a, b) => {
        let d = (a - b) % TAU;
        if (d > Math.PI) d -= TAU;
        if (d < -Math.PI) d += TAU;
        return d;
    };

    /* ---------- WebGL plumbing ---------- */
    function makeGL(canvas) {
        let gl = null;
        try { gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true }); } catch (e) { gl = null; }
        return gl && typeof gl.VERTEX_SHADER === 'number' ? gl : null;
    }

    let glChecked = null;
    /** Whether this phone can draw these looks at all — checked once. */
    function hasGL() {
        if (glChecked === null) {
            try {
                const gl = makeGL(document.createElement('canvas'));
                glChecked = Boolean(gl);
                gl?.getExtension('WEBGL_lose_context')?.loseContext();
            } catch (e) { glChecked = false; }
        }
        return glChecked;
    }

    function program(gl, vs, fs, attribs) {
        const shader = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
            return s;
        };
        const p = gl.createProgram();
        gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
        gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
        attribs.forEach((name, i) => gl.bindAttribLocation(p, i, name));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
        const u = {};
        for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
            const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
            u[name] = gl.getUniformLocation(p, name);
        }
        return { p, u };
    }

    function quadBuffer(gl) {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        return b;
    }

    // a quad of the given size round a centre, in device px; vUV runs -1..1 across it
    const QUAD_VS = `
        attribute vec2 aPos;
        uniform vec2 uCenter;
        uniform float uSize;
        uniform vec2 uView;
        varying vec2 vUV;
        void main() {
            vUV = aPos;
            vec2 px = uCenter + aPos * uSize;
            vec2 clip = px / uView * 2.0 - 1.0;
            gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
        }`;

    /* ---------- what both looks share: the fill, the frame loop, the hooks ---------- */
    class Look {
        constructor(scene, kind, maxDpr) {
            this.scene = scene;
            this.maxDpr = maxDpr;
            const cv = this.canvas = document.createElement('canvas');
            cv.className = `look-art look-${kind}`;
            cv.setAttribute('aria-hidden', 'true');
            scene.insertBefore(cv, scene.querySelector('.mala-core'));
            this.gl = makeGL(cv);
            try {
                if (!this.gl) throw new Error('no WebGL');
                this.init();
            } catch (e) {
                cv.remove();
                throw e;
            }
            this.active = false;
            this.count = 0;
            // how far round the ring has filled (0..1), its spring target and speed
            this.fill = 0; this.fillTarget = 0; this.fillV = 0;
            this.done = null;      // seconds into a finished mala's flourish
            this.clock = 0;
            this.raf = null; this.last = null; this.lost = false;
            this.k = 1; this.px = 0; this.dark = false;

            cv.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; this.cancel(); });
            cv.addEventListener('webglcontextrestored', () => {
                try { this.init(); this.lost = false; if (this.active) this.draw(); } catch (e) { this.live(false); }
            });
            this.motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
            this.motion.addEventListener?.('change', () => this.settle());
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) this.settle(false);
                else if (this.active) this.draw();
            });
            if (typeof ResizeObserver !== 'undefined') {
                new ResizeObserver(() => { if (this.active) this.draw(); }).observe(cv);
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
        get canAnimate() { return this.active && !document.hidden && !this.still; }

        /** How far round the front has come, in radians from the top — run on past the end so the last of the ring fills in full at 108. */
        get head() { return this.fill * (TAU + GROW); }
        /** A finished mala clearing away: 0 .. 1. */
        get clearing() { return this.done === null ? 0 : smooth(clamp01((this.done - GLOW_T) / (CLEAR_T - GLOW_T))); }
        /** Where the finishing light has got to, in radians from the top; null when there is none. */
        get sweep() { return this.done === null ? null : this.done / GLOW_T * (TAU + .8) - .4; }

        /** Drawing: the scene hides the SVG ring while a look is live — so if one ever fails, the Ring shows instead. */
        live(on) { this.scene.classList?.toggle('look-live', on); }

        /* ---- the Counter's hooks ---- */

        setActive(active) {
            this.active = active;
            if (!active) { this.settle(false); this.live(false); return; }
            this.draw();
        }

        sync(count) {
            this.cancel();
            this.count = count;
            this.fill = this.fillTarget = (count % MALA) / MALA;
            this.fillV = 0;
            this.done = null;
            this.rest();
            if (this.active) this.draw();
        }

        tap(count) {
            if (count - this.count !== 1) { this.sync(count); return; }
            this.count = count;
            const finished = count > 0 && count % MALA === 0;
            this.fillTarget = finished ? 1 : (count % MALA) / MALA;
            if (finished) this.done = 0;
            if (!this.canAnimate) { this.settle(); return; }
            this.fillV += 2.2 / MALA;          // a little push: the front swells past and settles back
            this.kick(count);
            if (this.raf === null) this.raf = requestAnimationFrame(this.frame);
        }

        cancel() {
            if (this.raf !== null) cancelAnimationFrame(this.raf);
            this.raf = null;
            this.last = null;
        }

        settle(redraw = true) {
            this.cancel();
            if (this.done !== null) { this.done = null; this.fillTarget = 0; }
            this.fill = this.fillTarget;
            this.fillV = 0;
            this.rest();
            if (redraw && this.active && !document.hidden) this.draw();
        }

        step(dt) {
            this.clock += dt;
            // a slightly under-damped spring: the front overshoots a hair and settles
            const accel = 170 * (this.fillTarget - this.fill) - 19 * this.fillV;
            this.fillV += accel * dt;
            this.fill += this.fillV * dt;
            if (Math.abs(this.fillTarget - this.fill) < 1e-5 && Math.abs(this.fillV) < 1e-4) {
                this.fill = this.fillTarget; this.fillV = 0;
            }
            if (this.done !== null) {
                this.done += dt;
                if (this.done >= CLEAR_T) { this.done = null; this.fill = this.fillTarget = 0; this.fillV = 0; }
            }
            const more = this.stepMore(dt);
            return more || this.fill !== this.fillTarget || this.done !== null;
        }

        prepare() {
            const css = this.canvas.clientWidth || VIEW;
            const dpr = Math.min(this.maxDpr, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
            const px = Math.max(VIEW, Math.round(css * dpr));
            if (this.canvas.width !== px || this.canvas.height !== px) this.canvas.width = this.canvas.height = px;
            this.px = px;
            this.k = px / VIEW;
            this.dark = document.body.classList.contains('dark');
        }

        draw() {
            if (this.lost) return;
            this.prepare();
            const gl = this.gl;
            gl.viewport(0, 0, this.px, this.px);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            this.render();
            this.live(true);
        }

        // each look's own parts
        init() {}
        rest() {}
        kick() {}
        stepMore() { return false; }
        render() {}
    }

    /* ---------- CLOUD ---------- */

    // a soft shadow on the page under each puff
    const SHADOW_FS = `
        precision mediump float;
        varying vec2 vUV;
        uniform float uAlpha;
        uniform vec3 uTint;
        void main() {
            float a = uAlpha * exp(-dot(vUV, vUV) * 3.2);
            gl_FragColor = vec4(uTint * a, a);
        }`;

    // one puff: a ball of cloud with a billowing outline and surface, lit from
    // the upper left — bright tops, blue-grey undersides, a silver lining
    const CLOUD_FS = `
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        varying vec2 vUV;
        uniform float uSeed;
        uniform float uAlpha;
        uniform float uGlow;
        uniform vec3 uLit;
        uniform vec3 uShade;
        uniform vec3 uWarm;

        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                       mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float fbm(vec2 p) {
            float s = 0.0, a = 0.5;
            for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec2(13.1, 7.7); a *= 0.5; }
            return s;
        }

        void main() {
            vec2 p = vUV * 1.35;                      // in puff radii: the quad leaves room for the billows
            float r = length(p);
            vec2 q = p * 1.7 + uSeed * 37.0;
            float lump = fbm(q);
            float edge = 0.78 + lump * 0.42;          // the outline swells in billows
            float a = 1.0 - smoothstep(edge - 0.24, edge + 0.02, r);
            if (a < 0.004) discard;
            // a billowy ball: the normal of a sphere, bent by the slope of the billows
            float e = 0.08;
            float gx = fbm(q + vec2(e, 0.0)) - lump;
            float gy = fbm(q + vec2(0.0, e)) - lump;
            float rr = min(r / edge, 0.98);
            vec3 n = normalize(vec3(p.x / edge, -p.y / edge, sqrt(1.0 - rr * rr)) - vec3(gx, -gy, 0.0) * 5.0);
            vec3 L = normalize(vec3(-0.5, 0.72, 0.5));
            // sunlit faces go white; light passes through a cloud, so its shadow side
            // still glows a little; the underside, where it rests on the puffs below,
            // is the deepest
            float lit = smoothstep(-0.45, 0.85, dot(n, L)) * (1.0 - 0.38 * smoothstep(0.0, 1.0, p.y));
            vec3 col = mix(uShade, uLit, lit);
            // the silver lining: thin edges toward the sun shine through
            float thin = smoothstep(0.6, 1.0, r / edge);
            float toward = clamp(dot(normalize(vec2(p.x, -p.y) + 1e-4), normalize(L.xy)), 0.0, 1.0);
            col += uLit * thin * toward * 0.22;
            col = mix(col, col * uWarm, uGlow);
            float alpha = a * uAlpha;
            gl_FragColor = vec4(col * alpha, alpha);
        }`;

    const CLOUD_LIGHT = { lit: [1, 1, .995], shade: [.66, .71, .8], warm: [1.1, .93, .72], tint: [.2, .24, .34], shadow: .16 };
    const CLOUD_DARK = { lit: [.96, .965, .98], shade: [.36, .4, .52], warm: [1.12, .9, .66], tint: [0, 0, 0], shadow: .45 };

    /** The puffs, laid out once: skirts inside and out, the body along the ring, smaller billows on top. */
    function cloudPuffs() {
        const list = [];
        const row = (n, layer, rho, rhoJ, size, sizeJ, seed) => {
            for (let i = 0; i < n; i++) {
                const s = seed + i * 7;
                list.push({
                    phi: ((i + .5 + (seeded(s) - .5) * .7) / n) * TAU,
                    rho: rho + (seeded(s + 1) - .5) * 2 * rhoJ,
                    size: size + seeded(s + 2) * sizeJ,
                    seed: seeded(s + 3),
                    layer
                });
            }
        };
        row(30, 0, 9.5, 2.5, 7.5, 3.5, 100);     // the outer skirt
        row(26, 0, -9.5, 2, 7, 3, 400);          // the inner skirt
        row(40, 1, 0, 3.5, 11, 5, 700);          // the body
        row(28, 2, -1, 4, 6.5, 3.5, 1000);       // billows on top
        // drawn bottom up: skirts, body, then the billows over them
        return list.sort((a, b) => a.layer - b.layer);
    }

    class CloudRing extends Look {
        constructor(scene) {
            super(scene, 'cloud', 2);   // soft: twice the CSS pixels is plenty
            this.pops = [];
        }

        init() {
            const gl = this.gl;
            this.quad = quadBuffer(gl);
            this.shadowProg = program(gl, QUAD_VS, SHADOW_FS, ['aPos']);
            this.puffProg = program(gl, QUAD_VS, CLOUD_FS, ['aPos']);
            this.puffs = this.puffs || cloudPuffs();
        }

        rest() { this.pops.length = 0; }

        /** A count: the new cloud at the front billows up, and the ring nearby bobs after it. */
        kick() {
            this.pops.push({ at: Math.min(TAU, this.fillTarget * (TAU + GROW)) - GROW * .5, t: this.clock });
            if (this.pops.length > 4) this.pops.shift();
        }

        stepMore() {
            this.pops = this.pops.filter(p => this.clock - p.t < 1.6);
            return this.pops.length > 0;
        }

        popAt(phi) {
            const bounce = a => (a <= 0 ? 0 : Math.exp(-a * 6) * Math.sin(a * 15));
            let s = 0;
            for (const p of this.pops) {
                const age = this.clock - p.t, d = Math.abs(angDist(phi, p.at));
                s += .26 * Math.exp(-((d / .2) ** 2)) * bounce(age) + .05 * Math.exp(-d * 1.1) * bounce(age - d / 3.5);
            }
            return s;
        }

        render() {
            const gl = this.gl, k = this.k, pal = this.dark ? CLOUD_DARK : CLOUD_LIGHT;
            const head = this.head, clear = this.clearing, sweep = this.sweep;
            const puffs = this.puffs.map(p => {
                const g = smooth(clamp01((head - p.phi) / GROW));
                const solid = g * (1 - clear);
                // grown, a full cloud; ahead of the front, a faint small wisp; clearing, it mists out
                const size = p.size * (.5 + .5 * solid) * (1 + .35 * g * Math.sin(Math.PI * clear)) * (1 + this.popAt(p.phi));
                let glow = 0;
                if (sweep !== null) {
                    const e = sweep - p.phi;
                    glow = (e < 0 ? Math.exp(-((e / .3) ** 2)) : Math.exp(-e * 1.1)) * g;
                }
                const r = R + p.rho;
                return {
                    x: (CX + Math.sin(p.phi) * r) * k, y: (CY - Math.cos(p.phi) * r) * k,
                    size: size * k, alpha: .16 + .84 * solid, glow, seed: p.seed, solid
                };
            });

            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

            // their shadows on the page: the clouds float a little above it
            const s = this.shadowProg;
            gl.useProgram(s.p);
            gl.uniform2f(s.u.uView, this.px, this.px);
            gl.uniform3fv(s.u.uTint, pal.tint);
            for (const p of puffs) {
                if (p.solid < .05) continue;
                gl.uniform2f(s.u.uCenter, p.x + 2.4 * k, p.y + 4.2 * k);
                gl.uniform1f(s.u.uSize, p.size * 1.7);
                gl.uniform1f(s.u.uAlpha, pal.shadow * p.solid);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }

            const c = this.puffProg;
            gl.useProgram(c.p);
            gl.uniform2f(c.u.uView, this.px, this.px);
            gl.uniform3fv(c.u.uLit, pal.lit);
            gl.uniform3fv(c.u.uShade, pal.shade);
            gl.uniform3fv(c.u.uWarm, pal.warm);
            for (const p of puffs) {
                gl.uniform2f(c.u.uCenter, p.x, p.y);
                gl.uniform1f(c.u.uSize, p.size * 1.35);
                gl.uniform1f(c.u.uSeed, p.seed);
                gl.uniform1f(c.u.uAlpha, p.alpha);
                gl.uniform1f(c.u.uGlow, p.glow);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
        }
    }

    /* ---------- WATER ---------- */

    // the whole canvas
    const FULL_VS = `
        attribute vec2 aPos;
        void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

    // A round pond seen from above: a pale stone floor under clear water, the
    // web of light a moving surface throws on it, ripples that bend the floor
    // as they pass and glint where they catch the light, a shaded lip where the
    // water meets the stone — and round the rim, the sunlight that marks how far
    // through the mala you are.
    const WATER_FS = `
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        uniform vec2 uView;
        uniform vec2 uCenter;
        uniform float uK;
        uniform float uPond;
        uniform float uTime;
        uniform vec4 uRip[6];       // each ripple: where the drop fell (x, y), its age, its strength (0: none)
        uniform vec4 uRipShape[6];  // and its shape: wave number, speed, the packet's width, how fast it dies
        uniform float uFill;
        uniform float uArcA;
        uniform float uGlow;
        uniform vec3 uFloor;
        uniform vec3 uShallow;
        uniform vec3 uDeep;
        uniform vec3 uCaustic;
        uniform float uCausticA;
        uniform vec3 uSheen;
        uniform vec3 uArc;
        uniform float uShadowA;
        const float TAU = 6.28318531;

        // caustics: the bright net of light a moving surface throws on the floor
        float caustic(vec2 p, float time) {
            vec2 i = p;
            float c = 1.0;
            for (int n = 0; n < 4; n++) {
                float t = time * (1.0 - 3.5 / float(n + 1));
                i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
                c += 1.0 / length(vec2(p.x / (sin(i.x + t) / 0.005), p.y / (cos(i.y + t) / 0.005)));
            }
            c /= 4.0;
            c = 1.17 - pow(c, 1.4);
            return pow(abs(c), 8.0);
        }

        // the surface's slope here, from every ripple still running
        vec2 slope(vec2 p) {
            vec2 g = vec2(0.0);
            for (int i = 0; i < 6; i++) {
                vec4 r = uRip[i];
                if (r.w > 0.0) {
                    vec4 s = uRipShape[i];
                    vec2 d = p - r.xy;
                    float dist = length(d) + 0.001;
                    float x = dist - s.y * r.z;          // behind (-) or ahead of (+) the wavefront
                    float env = exp(-(x * x) / (s.z * s.z)) * exp(-r.z * s.w) / sqrt(1.0 + dist * 0.05);
                    float dh = r.w * env * (s.x * cos(s.x * x) - 2.0 * x / (s.z * s.z) * sin(s.x * x));
                    g += dh * d / dist;
                }
            }
            return g;
        }

        void main() {
            vec2 px = vec2(gl_FragCoord.x, uView.y - gl_FragCoord.y);
            vec2 p = (px - uCenter) / uK;            // units from the pond's centre, y down
            float r = length(p);
            float aa = 1.4 / uK;
            float fromEdge = uPond - r;
            // outside: only the faint shadow of the stone lip on the page
            if (fromEdge < -aa) {
                float o = -fromEdge;
                float sh = uShadowA * exp(-o / 2.2) * 0.5;
                gl_FragColor = vec4(0.0, 0.0, 0.0, sh);
                return;
            }
            float inside = smoothstep(-aa, aa * 0.5, fromEdge);

            vec2 g = slope(p);
            vec3 n = normalize(vec3(-g.x, g.y, 1.0));     // y up, for the light
            vec3 L = normalize(vec3(-0.35, 0.45, 0.82));  // the sun, high over the upper left
            // looking down through moving water, the floor bends under each ripple
            vec2 q = p + g * 9.0;
            float depth = smoothstep(0.0, uPond, r);
            float c = caustic(q * (TAU / 70.0) - 250.0, uTime * 0.5 + 23.0);
            vec3 col = uFloor * (0.95 + 0.05 * sin(q.x * 0.09 + 1.3) * sin(q.y * 0.11));
            col += uCaustic * c * uCausticA * (1.0 - 0.45 * depth);
            col = mix(col, mix(uShallow, uDeep, depth), 0.22 + 0.45 * depth);
            // a ripple is rings of slopes: those tipped toward the sun bright, the far ones dim
            col *= 1.0 + (dot(n, L) - L.z) * 2.4;

            // the stone lip shades the water under it, most on the side away from the light
            vec2 dir = p / max(r, 0.001);
            float lee = 0.5 + 0.5 * dot(dir, vec2(-0.6, -0.8));
            col *= 1.0 - (0.18 + 0.22 * lee) * exp(-fromEdge / 5.0);

            // the sky in it: a soft window of light toward the upper left, and glints on the ripples
            vec3 rv = reflect(vec3(0.0, 0.0, -1.0), n);
            float fres = pow(1.0 - n.z, 5.0);
            vec2 w = (p - vec2(-42.0, -48.0)) / 66.0;
            float sheen = exp(-dot(w, w)) * 0.16;
            float spec = pow(max(dot(rv, L), 0.0), 36.0);
            col += uSheen * (sheen + fres * 0.9) + uSheen * spec * 0.7;
            // the water's edge catching the light
            float lip = exp(-((fromEdge - 1.1) * (fromEdge - 1.1)) / 0.7);
            col += uSheen * lip * (0.12 + 0.2 * (1.0 - lee));

            // how far through the mala: sunlight round the rim, from the top, clockwise
            float phi = atan(p.x, -p.y);
            if (phi < 0.0) phi += TAU;
            float head = uFill * TAU;
            float on = (1.0 - smoothstep(head - 0.03, head + 0.005, phi)) * step(0.0005, uFill);
            float band = exp(-((fromEdge - 4.2) * (fromEdge - 4.2)) / 1.6);
            float arc = band * on * uArcA;
            col = mix(col, uArc, arc * 0.9) + uArc * arc * uGlow * 0.5;

            gl_FragColor = vec4(col * inside, inside);
        }`;

    const WATER_LIGHT = {
        floor: [.95, .93, .885], shallow: [.6, .85, .87], deep: [.31, .63, .72],
        caustic: [1, 1, .96], causticA: .38, sheen: [1, 1, 1], arc: [1, .89, .62], shadow: .12
    };
    const WATER_DARK = {
        floor: [.11, .13, .15], shallow: [.07, .2, .25], deep: [.03, .1, .15],
        caustic: [.55, .78, .92], causticA: .22, sheen: [.72, .82, .95], arc: [1, .85, .56], shadow: .4
    };
    const POND = 118;

    class WaterPond extends Look {
        constructor(scene) {
            super(scene, 'water', 2);
            this.ripples = [];
            this.time = 0;             // how long the water has moved: the caustics drift only while it does
        }

        init() {
            const gl = this.gl;
            this.quad = quadBuffer(gl);
            this.prog = program(gl, FULL_VS, WATER_FS, ['aPos']);
        }

        rest() { this.ripples.length = 0; }

        /** A count: a drop falls near the middle, never twice in the same place; a whole mala, one big slow wave. */
        kick(count) {
            const near = n => (seeded(count * 7 + n) - .5) * 14;
            this.ripples.push(count % MALA === 0
                ? { x: 0, y: 0, t: this.clock, s: 1.5, k: TAU / 26, v: 34, w: 22, d: .32, life: 4.6 }
                : { x: near(1), y: near(2), t: this.clock, s: .75, k: TAU / 9, v: 58, w: 9, d: .9, life: 2.6 });
            if (this.ripples.length > 6) this.ripples.shift();
        }

        stepMore(dt) {
            this.time += dt;
            this.ripples = this.ripples.filter(r => this.clock - r.t < r.life);
            return this.ripples.length > 0;
        }

        render() {
            const gl = this.gl, k = this.k, pal = this.dark ? WATER_DARK : WATER_LIGHT;
            const u = this.prog.u;
            gl.useProgram(this.prog.p);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.uniform2f(u.uView, this.px, this.px);
            gl.uniform2f(u.uCenter, CX * k, CY * k);
            gl.uniform1f(u.uK, k);
            gl.uniform1f(u.uPond, POND);
            gl.uniform1f(u.uTime, this.time);
            const rip = new Float32Array(24), shape = new Float32Array(24);
            this.ripples.forEach((r, i) => {
                rip.set([r.x, r.y, this.clock - r.t, r.s], i * 4);
                shape.set([r.k, r.v, r.w, r.d], i * 4);
            });
            gl.uniform4fv(u.uRip, rip);
            gl.uniform4fv(u.uRipShape, shape);
            // the rim light: round to the count; a whole mala glows, then fades for the next
            const done = this.done;
            gl.uniform1f(u.uFill, this.fill);
            gl.uniform1f(u.uArcA, 1 - this.clearing);
            gl.uniform1f(u.uGlow, done === null ? 0 : Math.sin(Math.PI * clamp01(done / CLEAR_T)));
            gl.uniform3fv(u.uFloor, pal.floor);
            gl.uniform3fv(u.uShallow, pal.shallow);
            gl.uniform3fv(u.uDeep, pal.deep);
            gl.uniform3fv(u.uCaustic, pal.caustic);
            gl.uniform1f(u.uCausticA, pal.causticA);
            gl.uniform3fv(u.uSheen, pal.sheen);
            gl.uniform3fv(u.uArc, pal.arc);
            gl.uniform1f(u.uShadowA, pal.shadow);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    }

    Stage.register({ id: 'cloud', name: 'Cloud', icon: 'i-cloud', order: 5, available: hasGL, create: scene => new CloudRing(scene) });
    Stage.register({ id: 'water', name: 'Water', icon: 'i-water', order: 6, available: hasGL, create: scene => new WaterPond(scene) });
})();
