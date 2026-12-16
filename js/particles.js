window.eldenParticles = (function () {
    // Keep all motion in viewport coordinates. Zoom and display density must
    // never determine particle positions, lifetimes, or how many we create.
    const MAX_PIXELS = 1440000;
    const FRAME_MS = 1000 / 30;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let canvas, ctx, frame, width, height, lastTime;
    let count = 52;
    let particles = [];
    let sprites = [];

    // Bake the small gold halo and occasional ring once instead of blurring
    // every particle on every frame.
    function sprite(size) {
        const image = document.createElement('canvas');
        image.width = image.height = 48;
        const brush = image.getContext('2d');
        brush.translate(24, 24);
        brush.fillStyle = '#c8a94e';
        brush.shadowColor = 'rgba(200,169,78,0.6)';
        brush.shadowBlur = size * 4;
        brush.beginPath();
        brush.arc(0, 0, size, 0, Math.PI * 2);
        brush.fill();
        if (size > 2.3) {
            brush.strokeStyle = 'rgba(232,210,130,0.24)';
            brush.lineWidth = 0.6;
            brush.beginPath();
            brush.arc(0, 0, size * 2, 0, Math.PI * 2);
            brush.stroke();
        }
        return image;
    }

    function spawn(p, initial) {
        p.x = Math.random();
        p.y = Math.random();
        p.image = sprites[Math.floor(Math.random() * sprites.length)];
        p.speedY = 7 + Math.random() * 23;
        p.speedX = (Math.random() - 0.5) * 13;
        p.opacity = 0.18 + Math.random() * 0.42;
        p.lifetime = 7 + Math.random() * 12;
        p.age = initial ? Math.random() * p.lifetime : 0;
        p.phase = Math.random() * Math.PI * 2;
        p.flicker = 0.6 + Math.random() * 1.2;
        p.drift = 3.6 + Math.random() * 11;
        return p;
    }

    function populate() {
        while (particles.length < count) particles.push(spawn({}, true));
        particles.length = count;
    }

    function resize() {
        width = Math.max(1, window.innerWidth);
        height = Math.max(1, window.innerHeight);
        const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)), 2560 / Math.max(width, height));
        const w = Math.max(1, Math.floor(width * scale));
        const h = Math.max(1, Math.floor(height * scale));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    }

    function animate(now) {
        if (!canvas.isConnected) { stop(); return; }
        frame = requestAnimationFrame(animate);
        if (lastTime != null && now - lastTime < FRAME_MS - 0.5) return;
        const dt = lastTime == null ? 0 : Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;
        // A resize can leave old pixels behind when the drawing transform
        // changes. Clear the entire backing store in its own coordinate space.
        ctx.resetTransform();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
        for (const p of particles) {
            p.age += dt;
            if (p.age >= p.lifetime) spawn(p, false);
            p.phase += dt * p.flicker;
            const wave = Math.sin(p.phase);
            p.x += (p.speedX + wave * p.drift) * dt / width;
            p.y -= p.speedY * dt / height;
            if (p.y * height < -24 || p.x * width < -24 || p.x * width > width + 24) {
                spawn(p, false);
                continue;
            }
            const life = p.age / p.lifetime;
            const fade = Math.min(1, life / 0.15, (1 - life) / 0.3);
            ctx.globalAlpha = p.opacity * fade * (0.7 + wave * 0.3);
            ctx.drawImage(p.image, p.x * width - 24, p.y * height - 24);
        }
    }

    function sync() {
        if (frame != null) cancelAnimationFrame(frame);
        frame = lastTime = null;
        if (document.hidden || motion.matches || count === 0) {
            ctx.resetTransform();
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            return;
        }
        resize();
        if (!sprites.length) sprites = Array.from({length: 10}, (_, i) => sprite(0.6 + i / 3));
        populate();
        frame = requestAnimationFrame(animate);
    }

    function stop() {
        if (frame != null) cancelAnimationFrame(frame);
        window.removeEventListener('resize', onResize);
        document.removeEventListener('visibilitychange', sync);
        motion.removeEventListener('change', sync);
        if (ctx) {
            ctx.resetTransform();
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        canvas = ctx = frame = lastTime = null;
        particles = [];
    }

    function onResize() {
        if (frame != null) resize();
    }

    return {
        init(canvasId) {
            const next = document.getElementById(canvasId);
            if (canvas && canvas === next) return;
            stop();
            if (!next || !(ctx = next.getContext('2d'))) return;
            canvas = next;
            canvas.style.width = canvas.style.height = '100%';
            window.addEventListener('resize', onResize);
            document.addEventListener('visibilitychange', sync);
            motion.addEventListener('change', sync);
            sync();
        },
        stop,
        setCount(value) {
            if (!Number.isFinite(value)) return;
            count = Math.max(0, Math.min(70, Math.floor(value)));
            if (canvas) sync();
        }
    };
})();
