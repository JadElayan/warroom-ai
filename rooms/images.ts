export const imageLimit = 2 * 1024 * 1024;
export function imageType(bytes: Uint8Array) {
  const has = (pos: number, signature: number[]) => signature.every((byte, i) => bytes[pos + i] === byte);
  if (bytes.length > imageLimit || bytes.length < 12) return;
  if (has(0, [137, 80, 78, 71, 13, 10, 26, 10]) && has(12, [73, 72, 68, 82])) return "image/png";
  if (has(0, [255, 216, 255]) && has(bytes.length - 2, [255, 217])) return "image/jpeg";
  if (has(0, [82, 73, 70, 70]) && has(8, [87, 69, 66, 80])) return "image/webp";
  if (has(0, [71, 73, 70, 56]) && (bytes[4] === 57 || bytes[4] === 55) && bytes[5] === 97) return "image/gif";
}
