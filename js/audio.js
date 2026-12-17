window.eldenAudio = (function () {
    let audioCtx = null;
    let isMuted = false;
    let masterVolume = 0.3;
    const muteKey = 'teamarena.effects.muted';
    try { isMuted = localStorage.getItem(muteKey) === 'true'; } catch { }
    let ambientGain = null;
    let ambientSource = null;

    function canPlay() {
        // Don't queue hover tones while the browser is waiting for a first gesture.
        return !isMuted && !document.hidden &&
            (!navigator.userActivation || navigator.userActivation.hasBeenActive);
    }

    function getContext() {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        return audioCtx;
    }

    function playTone(freq, duration, type, volume, fadeIn, fadeOut) {
        if (!canPlay()) return;
        try {
            const ctx = getContext();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.type = type || 'sine';
            osc.frequency.setValueAtTime(freq, ctx.currentTime);

            const vol = (volume || 0.1) * masterVolume;
            gain.gain.setValueAtTime(0, ctx.currentTime);
            gain.gain.linearRampToValueAtTime(vol, ctx.currentTime + (fadeIn || 0.02));
            gain.gain.linearRampToValueAtTime(0, ctx.currentTime + duration - (fadeOut || 0.05));

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + duration);
        } catch (e) { }
    }

    function playChord(freqs, duration, type, volume) {
        freqs.forEach(function (f) {
            playTone(f, duration, type, (volume || 0.05) / freqs.length);
        });
    }

    document.addEventListener('visibilitychange', () => {
        if (!audioCtx) return;
        if (document.hidden && audioCtx.state === 'running') audioCtx.suspend().catch(() => {});
        else if (!document.hidden && ambientSource && !isMuted) audioCtx.resume().catch(() => {});
    });

    return {
        // The context is only created on demand, never during page startup.
        init: function () { return isMuted; },

        playCard: function (sound) {
            if (!canPlay()) return false;
            const notes = {bell:[659,988], harp:[392,494,587,784], anthem:[330,494,659,784,988]}[sound];
            if (!Array.isArray(notes)) return false;
            notes.forEach((hz,i)=>setTimeout(()=>playTone(hz,.36,'sine',.09,.015,.07),i*95));
            return true;
        },

        playHover: function () {
            if (!canPlay()) return;
            playTone(800, 0.08, 'sine', 0.04, 0.01, 0.03);
            playTone(1200, 0.06, 'sine', 0.02, 0.01, 0.02);
        },

        playClick: function () {
            if (!canPlay()) return;
            playTone(220, 0.15, 'triangle', 0.08, 0.01, 0.08);
            playTone(330, 0.12, 'sine', 0.04, 0.02, 0.06);
        },

        playTransition: function () {
            if (!canPlay()) return;
            try {
                const ctx = getContext();
                const dur = 0.4;
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();

                osc.type = 'sine';
                osc.frequency.setValueAtTime(300, ctx.currentTime);
                osc.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + dur);

                gain.gain.setValueAtTime(0, ctx.currentTime);
                gain.gain.linearRampToValueAtTime(0.06 * masterVolume, ctx.currentTime + 0.05);
                gain.gain.linearRampToValueAtTime(0, ctx.currentTime + dur);

                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(ctx.currentTime);
                osc.stop(ctx.currentTime + dur);
            } catch (e) { }
        },

        playTriumph: function () {
            if (!canPlay()) return;
            playChord([523, 659, 784, 1047], 0.5, 'sine', 0.12);
        },

        playAffirm: function () {
            if (!canPlay()) return;
            playTone(660, 0.2, 'sine', 0.08, 0.02, 0.06);
            playTone(880, 0.15, 'sine', 0.05, 0.05, 0.05);
        },

        playNeutral: function () {
            if (!canPlay()) return;
            playTone(440, 0.25, 'sine', 0.06, 0.03, 0.08);
        },

        playConcern: function () {
            if (!canPlay()) return;
            playTone(180, 0.3, 'triangle', 0.1, 0.02, 0.1);
            playTone(140, 0.35, 'triangle', 0.07, 0.08, 0.12);
        },

        playFinaleHigh: function () {
            if (!canPlay()) return;
            playChord([392, 494, 587, 740], 0.7, 'sine', 0.14);
            setTimeout(function () {
                playChord([523, 659, 784], 0.5, 'sine', 0.1);
            }, 350);
        },

        playFinaleLow: function () {
            if (!canPlay()) return;
            playTone(220, 0.5, 'sine', 0.08, 0.05, 0.2);
            playTone(165, 0.6, 'triangle', 0.06, 0.1, 0.25);
        },

        startAmbient: function () {
            if (!canPlay()) return false;
            if (ambientSource) return true;
            try {
                const ctx = getContext();
                ambientGain = ctx.createGain();
                ambientGain.gain.setValueAtTime(0, ctx.currentTime);
                ambientGain.gain.linearRampToValueAtTime(0.015 * masterVolume, ctx.currentTime + 3);
                ambientGain.connect(ctx.destination);

                // Layered drone: low fundamental + fifth + octave
                var freqs = [55, 82.5, 110];
                freqs.forEach(function (f) {
                    var osc = ctx.createOscillator();
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(f, ctx.currentTime);
                    var oscGain = ctx.createGain();
                    oscGain.gain.setValueAtTime(f === 55 ? 1.0 : 0.4, ctx.currentTime);
                    osc.connect(oscGain);
                    oscGain.connect(ambientGain);
                    osc.start();
                    if (!ambientSource) ambientSource = [];
                    ambientSource.push(osc);
                });
                return true;
            } catch {
                this.stopAmbient();
                return false;
            }
        },

        stopAmbient: function () {
            if (ambientSource) {
                ambientSource.forEach(function (osc) {
                    try { osc.stop(); osc.disconnect(); } catch { }
                });
                ambientSource = null;
            }
            if (ambientGain) {
                ambientGain.disconnect();
                ambientGain = null;
            }
        },

        toggleMute: function () {
            isMuted = !isMuted;
            try { localStorage.setItem(muteKey, String(isMuted)); } catch { }
            if (isMuted) this.stopAmbient();
            return isMuted;
        },

        isMuted: function () {
            return isMuted;
        },

        setVolume: function (vol) {
            masterVolume = Math.max(0, Math.min(1, vol));
        }
    };
})();
