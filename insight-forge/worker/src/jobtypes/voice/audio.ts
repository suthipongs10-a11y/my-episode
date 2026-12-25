/** Length of a voice line in seconds, read from the audio itself. */

/** Size of a leading ID3v2 tag, 0 if there is none. */
function id3Size(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0;
  const size = ((b[6]! & 0x7f) << 21) | ((b[7]! & 0x7f) << 14) | ((b[8]! & 0x7f) << 7) | (b[9]! & 0x7f);
  const footer = (b[5]! & 0x10) !== 0 ? 10 : 0;
  return Math.min(b.length, 10 + size + footer);
}

const round2 = (s: number) => Math.round(s * 100) / 100;

/** Constant bit rate mp3: audio bytes after the ID3 tag, over the bit rate. */
export function mp3Seconds(b: Uint8Array, bitRate: number): number | undefined {
  const audio = b.length - id3Size(b);
  return audio > 0 && bitRate > 0 ? round2((audio * 8) / bitRate) : undefined;
}

/**
 * RIFF/WAVE: the data chunk's length over the fmt chunk's byte rate. A
 * streamed WAV may carry a placeholder data length (0 or 0xFFFFFFFF); then
 * everything after the data header is audio.
 */
export function wavSeconds(b: Uint8Array): number | undefined {
  const ascii = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (b.length < 12 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return undefined;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let byteRate = 0;
  let o = 12;
  while (o + 8 <= b.length) {
    const id = ascii(o);
    const size = view.getUint32(o + 4, true);
    if (id === "fmt " && o + 20 <= b.length) byteRate = view.getUint32(o + 16, true);
    if (id === "data") {
      const rest = b.length - (o + 8);
      const data = size === 0 || size > rest ? rest : size;
      return byteRate > 0 ? round2(data / byteRate) : undefined;
    }
    o += 8 + size + (size % 2);
  }
  return undefined;
}

/** Seconds of a WAV of known format when only its size is known (header assumed 44 bytes). */
export function wavSecondsFromSize(bytes: number, byteRate: number): number | undefined {
  return bytes > 44 ? round2((bytes - 44) / byteRate) : undefined;
}

/** Seconds of a constant bit rate mp3 when only its size is known (tag included, so slightly long). */
export function mp3SecondsFromSize(bytes: number, bitRate: number): number | undefined {
  return bytes > 0 ? round2((bytes * 8) / bitRate) : undefined;
}
