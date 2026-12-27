// Plays a crisp, unmistakable booking-open chime using Web Audio API.
function playChime(urgent = true) {
  const AudioCtx = self.AudioContext || self.webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  const now = ctx.currentTime;

  const notes = urgent
    ? [
        [587.33, 0.0, 0.14],   // D5
        [783.99, 0.14, 0.14],  // G5
        [987.77, 0.28, 0.18],  // B5
        [1174.66, 0.46, 0.34], // D6
        [987.77, 0.86, 0.14],  // B5
        [1174.66, 1.0, 0.4],   // D6
      ]
    : [
        [659.25, 0.0, 0.14],   // E5
        [880.0, 0.14, 0.24],   // A5
      ];

  for (const [freq, offset, dur] of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, now + offset);
    gain.gain.setValueAtTime(0.0001, now + offset);
    gain.gain.exponentialRampToValueAtTime(0.28, now + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + offset);
    osc.stop(now + offset + dur + 0.03);
  }

  setTimeout(() => ctx.close().catch(() => {}), 2000);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "PLAY_CHIME") {
    try {
      playChime(msg.urgent !== false);
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
    return true;
  }
});
