// 16-bit mono PCM WAV from float samples: the one encoder the app uses (the briefing queue,
// the voice spike, the speech-test route, the audio unlock and the voice preview).

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** One float sample as the 16-bit value written to a WAV file: clipped, NaN as silence. */
export function toPcm16(sample: number): number {
  const s = Math.max(-1, Math.min(1, Number.isFinite(sample) ? sample : 0));
  return Math.round(s * 32767);
}

/** Float samples to 16-bit PCM values, written into `out` at `offset` (a new array by default). */
export function floatToPcm16(samples: Float32Array): Int16Array<ArrayBuffer>;
export function floatToPcm16<T extends ArrayBufferLike>(samples: Float32Array, out: Int16Array<T>, offset?: number): Int16Array<T>;
export function floatToPcm16(samples: Float32Array, out: Int16Array = new Int16Array(samples.length), offset = 0): Int16Array {
  for (let i = 0; i < samples.length; i++) out[offset + i] = toPcm16(samples[i]);
  return out;
}

/** 16-bit PCM values back to floats; floatToPcm16 of the result gives the same values. */
export function pcm16ToFloat(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32767;
  return out;
}

/**
 * A 16-bit mono PCM WAV file of `frames` frames, silent except where `place` writes.
 * `place` gets the samples as one Int16Array (little-endian, as WAV stores them) and fills it
 * in bulk; on the rare big-endian machine it is byte-swapped afterwards.
 */
export function writeWav(frames: number, sampleRate: number, place: (samples: Int16Array<ArrayBuffer>) => void): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + frames * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, frames * 2, true);
  const samples = new Int16Array(bytes.buffer, 44, frames);
  place(samples);
  if (!LITTLE_ENDIAN) for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, samples[i], true);
  return bytes;
}

/** The parts played back to back, as one WAV file. */
export function encodeWav(parts: Float32Array[], sampleRate: number): ArrayBuffer {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  return writeWav(length, sampleRate, (samples) => {
    let offset = 0;
    for (const part of parts) {
      floatToPcm16(part, samples, offset);
      offset += part.length;
    }
  }).buffer;
}

export type DecodedWav = { samples: Float32Array; sampleRate: number };

/** Reads a 16-bit PCM WAV file (any channel count, mixed down to mono). */
export function decodeWav(bytes: ArrayBuffer): DecodedWav {
  const view = new DataView(bytes);
  const text = (offset: number) =>
    String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (bytes.byteLength < 12 || text(0) !== "RIFF" || text(8) !== "WAVE") throw new Error("not a WAV file");
  let format: { channels: number; sampleRate: number; bits: number; audioFormat: number } | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = text(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      format = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (!format) throw new Error("WAV data chunk before fmt chunk");
      // 1 is PCM; 0xfffe (extensible) is accepted when the samples are 16-bit.
      if ((format.audioFormat !== 1 && format.audioFormat !== 0xfffe) || format.bits !== 16) {
        throw new Error(`only 16-bit PCM WAV is supported (format ${format.audioFormat}, ${format.bits}-bit)`);
      }
      const frames = Math.floor(Math.min(size, bytes.byteLength - body) / (2 * format.channels));
      const samples = new Float32Array(frames);
      for (let frame = 0; frame < frames; frame++) {
        let sum = 0;
        for (let channel = 0; channel < format.channels; channel++) {
          sum += view.getInt16(body + (frame * format.channels + channel) * 2, true) / 32768;
        }
        samples[frame] = sum / format.channels;
      }
      return { samples, sampleRate: format.sampleRate };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("WAV file has no data chunk");
}
