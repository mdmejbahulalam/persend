// The notification chime. Generated here, so there is no audio file to load.
const KEY = "persend.sound";
let context: AudioContext | null = null;
let last = 0;

/** A choice for this device, on unless turned off. */
export function soundEnabled() {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage is blocked; the choice cannot be kept.
  }
}

/** Browsers keep audio silent until the person has clicked or typed, so call this from such an event. */
export function unlockSound() {
  if (typeof AudioContext === "undefined") return;
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume();
}

/** Two short notes. A burst of notifications makes one sound. */
export function playSound() {
  if (!soundEnabled() || context?.state !== "running" || Date.now() - last < 1500) return;
  last = Date.now();
  const start = context.currentTime;
  for (const [delay, frequency] of [[0, 880], [0.12, 1175]] as const) {
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, start + delay);
    volume.gain.exponentialRampToValueAtTime(0.15, start + delay + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + delay + 0.2);
    tone.connect(volume).connect(context.destination);
    tone.start(start + delay);
    tone.stop(start + delay + 0.22);
  }
}
