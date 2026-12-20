// A short glass chime. The upper partial fades faster than the body of each note.
function chime(context: AudioContext) {
  const now = context.currentTime;
  for (const [delay, hz, level, length] of [
    [0, 523.25, 0.21, 0.31],
    [0.078, 783.99, 0.165, 0.34],
    [0.158, 987.77, 0.135, 0.47],
  ]) {
    const start = now + delay;
    for (const [ratio, volume, duration] of [[1, level, length], [2.01, level * 0.16, 0.105]]) {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      tone.frequency.value = hz * ratio;
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(volume, start + 0.009);
      envelope.gain.exponentialRampToValueAtTime(0.00001, start + duration);
      tone.connect(envelope).connect(output(context));
      tone.start(start);
      tone.stop(start + duration);
    }
  }
}

let audio: AudioContext | undefined;
let master: GainNode | undefined;
let volume = 1;

export function setSoundVolume(percent: number) {
  volume = percent / 100;
  if (master) master.gain.setTargetAtTime(volume, master.context.currentTime, 0.005);
}

function output(context: AudioContext) {
  if (!master || master.context !== context) {
    master = context.createGain();
    master.gain.value = volume;
    master.connect(context.destination);
  }
  return master;
}

function withAudio(play?: (context: AudioContext) => void) {
  if (!window.AudioContext) return;
  try {
    const context = audio ??= new AudioContext();
    if (context.state === 'running') play?.(context);
    else void context.resume().then(() => play?.(context)).catch(() => {});
  } catch {
    // Audio may be unavailable on this device.
  }
}

export function previewChime() {
  withAudio(chime);
}

export function playSwitchSound(enabled: boolean) {
  withAudio(context => {
    const start = context.currentTime;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.frequency.setValueAtTime(enabled ? 520 : 660, start);
    tone.frequency.exponentialRampToValueAtTime(enabled ? 880 : 390, start + 0.045);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.144, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.00001, start + 0.088);
    tone.connect(gain).connect(output(context));
    tone.start(start);
    tone.stop(start + 0.09);
  });
}

export function listenForOutput() {

  // Unlock audio during the gesture, before asynchronous processing finishes.
  function prepare(event: Event) {
    if (!(event.target instanceof Element) || !event.target.closest('button')) return;
    if (audio?.state !== 'running') withAudio();
  }

  function play() {
    if (audio?.state === 'running') chime(audio);
  }

  document.addEventListener('click', prepare, true);
  window.addEventListener('opensuite:output-ready', play);
  return () => {
    document.removeEventListener('click', prepare, true);
    window.removeEventListener('opensuite:output-ready', play);
  };
}
