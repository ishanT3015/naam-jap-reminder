/* Mandala and Lotus: Canvas 2D counter styles. Nothing animates at rest.
   The number remains DOM text; this canvas is decorative and never takes input. */
(() => {
    'use strict';
    const Stage = window.CounterStage;
    if (!Stage) return;
    const TAU = Math.PI * 2, SIZE = 288, MID = SIZE / 2;
    const clamp = n => Math.max(0, Math.min(1, n));
    const ease = n => { n = clamp(n); return n * n * (3 - 2 * n); };
    const progress = count => ((count % 108) + 108) % 108 / 108;
    const rgba = (rgb, a) => `rgba(${rgb},${clamp(a)})`;

    class DevotionalLook {
        constructor(scene, kind) {
            this.scene = scene;
            this.kind = kind;
            this.canvas = document.createElement('canvas');
            this.canvas.className = `spiritual-art spiritual-${kind}`;
            this.canvas.setAttribute('aria-hidden', 'true');
            this.ctx = this.canvas.getContext('2d');
            if (!this.ctx) throw new Error('Canvas 2D unavailable');
            scene.insertBefore(this.canvas, scene.querySelector('.mala-core'));
            this.active = false;
            this.count = 0;
            this.fill = this.target = 0;
            this.pulse = 0;
            this.finish = null;
            this.raf = null;
            this.last = null;
            this.motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
            this.motion.addEventListener?.('change', () => this.cancel());
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) this.cancel();
                else if (this.active) this.draw();
            });
            if (typeof ResizeObserver !== 'undefined') {
                this.resize = new ResizeObserver(() => { if (this.active) this.draw(); });
                this.resize.observe(this.canvas);
            }
            this.frame = now => {
                this.raf = null;
                if (!this.canAnimate) { this.cancel(); return; }
                const dt = this.last === null ? 1 / 60 : Math.min(.05, (now - this.last) / 1000);
                this.last = now;
                const moving = this.step(dt);
                this.draw();
                if (moving) this.raf = requestAnimationFrame(this.frame);
                else this.last = null;
            };
        }

        get canAnimate() {
            return this.active && !document.hidden && !this.motion.matches && !document.body.classList.contains('battery-saver');
        }
        stop() {
            if (this.raf !== null) cancelAnimationFrame(this.raf);
            this.raf = this.last = null;
        }
        // CounterStage.cancel is also called when battery saver is enabled.
        cancel() {
            this.stop();
            this.finish = null;
            this.fill = this.target = progress(this.count);
            this.pulse = 0;
            this.draw();
        }
        setActive(active) {
            this.active = active;
            if (!active) {
                this.cancel();
                this.scene.classList.remove('spiritual-live');
            } else this.draw();
        }
        sync(count) {
            this.count = count;
            this.cancel();
        }
        tap(count) {
            if (count - this.count !== 1) { this.sync(count); return; }
            // A tap after 108 starts the next bloom immediately, even mid-flourish.
            if (this.finish !== null) { this.finish = null; this.fill = 0; }
            this.count = count;
            const complete = count > 0 && count % 108 === 0;
            this.target = complete ? 1 : progress(count);
            this.finish = complete ? 0 : null;
            this.pulse = 1;
            if (!this.canAnimate) { this.cancel(); return; }
            if (this.raf === null) this.raf = requestAnimationFrame(this.frame);
        }
        step(dt) {
            this.fill += (this.target - this.fill) * (1 - Math.exp(-dt * 11));
            if (Math.abs(this.fill - this.target) < .0001) this.fill = this.target;
            this.pulse = Math.max(0, this.pulse - dt * 2.5);
            if (this.finish !== null) {
                this.finish += dt;
                // Hold the complete design before gently folding into the next cycle.
                if (this.finish >= 1.2) this.target = 0;
                if (this.finish >= 2.1) { this.finish = null; this.fill = this.target = 0; }
            }
            return this.fill !== this.target || this.pulse > 0 || this.finish !== null;
        }
        draw() {
            if (!this.active || document.hidden) return;
            const cv = this.canvas, c = this.ctx;
            const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
            const px = Math.max(SIZE, Math.round((cv.clientWidth || SIZE) * dpr));
            if (cv.width !== px || cv.height !== px) cv.width = cv.height = px;
            c.setTransform(px / SIZE, 0, 0, px / SIZE, 0, 0);
            c.clearRect(0, 0, SIZE, SIZE);
            this.dark = document.body.classList.contains('dark');
            c.lineCap = 'round'; c.lineJoin = 'round';
            if (this.kind === 'mandala') this.mandala();
            else this.lotus();
            this.scene.classList.add('spiritual-live');
        }

        radialPetal(inner, outer, width) {
            const c = this.ctx;
            c.beginPath(); c.moveTo(0, -inner);
            c.bezierCurveTo(-width, -inner - 9, -width, -outer + 13, 0, -outer);
            c.bezierCurveTo(width, -outer + 13, width, -inner - 9, 0, -inner);
            c.closePath();
        }
        mandala() {
            const c = this.ctx, gold = this.dark ? '220,187,127' : '163,122,58';
            const full = this.finish === null ? 0 : Math.sin(clamp(this.finish / 1.2) * Math.PI);
            c.save(); c.translate(MID, MID);
            // A clear inner space keeps even a multi-digit count legible.
            for (let i = 0; i < 18; i++) {
                const level = ease(this.fill * 18 - i);
                c.save(); c.rotate(i * TAU / 18);
                this.radialPetal(88, 127 + this.pulse * level * .8, 13);
                c.fillStyle = rgba(gold, .025 + level * .11 + full * .035); c.fill();
                c.strokeStyle = rgba(gold, .22 + level * .64); c.lineWidth = .85; c.stroke();
                // A second fine line gives the petal a carved, layered edge.
                this.radialPetal(94, 120, 6.7);
                c.strokeStyle = rgba(gold, .1 + level * .39); c.lineWidth = .55; c.stroke();
                c.rotate(TAU / 36);
                this.radialPetal(68, 105, 13.5);
                c.fillStyle = rgba(gold, .015 + level * .065); c.fill();
                c.strokeStyle = rgba(gold, .2 + level * .58); c.lineWidth = .85; c.stroke();
                c.restore();
            }
            for (const r of [65, 85]) {
                c.beginPath(); c.arc(0, 0, r, 0, TAU);
                c.strokeStyle = rgba(gold, .18); c.lineWidth = .65; c.stroke();
            }
            // Exactly 108 marks: one tiny illuminated point for every jaap.
            for (let i = 0; i < 108; i++) {
                const a = -Math.PI / 2 + i * TAU / 108;
                const lit = clamp(this.fill * 108 - i);
                c.beginPath(); c.arc(Math.cos(a) * 133, Math.sin(a) * 133, .72 + lit * .16, 0, TAU);
                c.fillStyle = rgba(gold, .18 + lit * .67); c.fill();
            }
            if (this.pulse > 0 || full > 0) {
                c.beginPath(); c.arc(0, 0, 65, -Math.PI / 2, -Math.PI / 2 + this.fill * TAU);
                c.strokeStyle = rgba(gold, this.pulse * .45 + full * .35); c.lineWidth = 1; c.stroke();
            }
            c.restore();
        }

        lotusPetal(x, y, width, front = false) {
            const c = this.ctx, bx = MID, by = 237;
            const dx = x - bx, dy = y - by, length = Math.hypot(dx, dy);
            const nx = -dy / length, ny = dx / length;
            c.beginPath(); c.moveTo(bx, by);
            c.bezierCurveTo(bx + dx * .2 - nx * width, by + dy * .2 - ny * width,
                x - nx * width * .75, y - ny * width * .75, x, y);
            c.bezierCurveTo(x + nx * width * .75, y + ny * width * .75,
                bx + dx * .2 + nx * width, by + dy * .2 + ny * width, bx, by);
            c.closePath();
            const grad = c.createLinearGradient(x - width * .4, y, bx + width * .5, by);
            grad.addColorStop(0, this.dark ? '#E4B5C0' : '#FFF0EB');
            grad.addColorStop(.38, this.dark ? (front ? '#B96A85' : '#A95F7D') : (front ? '#EDBDCA' : '#E2A7BB'));
            grad.addColorStop(1, this.dark ? '#63354F' : '#B77191');
            c.fillStyle = grad; c.fill();
            c.strokeStyle = this.dark ? 'rgba(241,189,205,.32)' : 'rgba(167,96,130,.28)';
            c.lineWidth = .7; c.stroke();
            c.beginPath(); c.moveTo(bx, by - 2);
            c.quadraticCurveTo(bx + dx * .58 + nx * width * .12, by + dy * .58 + ny * width * .12, x, y + 2);
            c.strokeStyle = this.dark ? 'rgba(255,217,222,.23)' : 'rgba(255,248,238,.63)';
            c.lineWidth = .7; c.stroke();
        }
        lotus() {
            const c = this.ctx, opening = ease(this.fill), pulse = Math.sin(this.pulse * Math.PI) * 1.5;
            // The flower sits below the count, on a small diffused shadow.
            c.save(); c.translate(MID, 246); c.scale(1, .13);
            const shadow = c.createRadialGradient(0, 0, 3, 0, 0, 103);
            shadow.addColorStop(0, this.dark ? 'rgba(0,0,0,.25)' : 'rgba(111,68,91,.10)');
            shadow.addColorStop(1, 'rgba(111,68,91,0)');
            c.fillStyle = shadow; c.fillRect(-108, -108, 216, 216); c.restore();
            // Back, middle, then front: a bud opens into a layered lotus over 108 taps.
            for (const side of [-1, 1]) {
                this.lotusPetal(MID + side * (28 + opening * 77), 207 - opening * 13 - pulse, 13 + opening * 7);
                this.lotusPetal(MID + side * (20 + opening * 60), 185 - opening * 20 - pulse, 17 + opening * 4);
                this.lotusPetal(MID + side * (12 + opening * 32), 160 - opening * 8 - pulse, 17 + opening * 3);
            }
            this.lotusPetal(MID, 148 - pulse, 22 + opening * 5);
            for (const side of [-1, 1]) {
                this.lotusPetal(MID + side * (21 + opening * 58), 218 - opening * 11, 12 + opening * 3, true);
                this.lotusPetal(MID + side * (9 + opening * 31), 192 - opening * 10 - pulse, 18 + opening * 3, true);
            }
            this.lotusPetal(MID, 181 - opening * 8 - pulse, 17 + opening * 4, true);
            // Three quiet gold dots form the receptacle, not another enclosing ring.
            c.fillStyle = this.dark ? '#D8B888' : '#B99A62';
            for (let i = -1; i <= 1; i++) {
                c.beginPath(); c.arc(MID + i * 4, 239, i === 0 ? 1.6 : 1, 0, TAU); c.fill();
            }
            if (this.finish !== null) {
                const glow = Math.sin(clamp(this.finish / 1.5) * Math.PI) * .16;
                const g = c.createRadialGradient(MID, 214, 0, MID, 214, 75);
                g.addColorStop(0, rgba('242,196,126', glow)); g.addColorStop(1, 'rgba(242,196,126,0)');
                c.fillStyle = g; c.fillRect(60, 130, 168, 130);
            }
        }
    }

    Stage.register({ id: 'mandala', name: 'Mandala', icon: 'i-mandala', order: 3, create: scene => new DevotionalLook(scene, 'mandala') });
    Stage.register({ id: 'lotus', name: 'Lotus', icon: 'i-lotus', order: 4, create: scene => new DevotionalLook(scene, 'lotus') });
})();
