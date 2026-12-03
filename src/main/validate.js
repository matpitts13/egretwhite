// Checks on everything the window sends to the main process. No Electron
// imports here, so the tests can load it directly.

export const MAX_IMAGE_BYTES = 80 * 1024 * 1024;

/**
 * Output names are always "<name>-white.jpg" or ".png", with ordinary
 * characters only (see shared/photo.js outputName): never a path.
 * @param {unknown} name
 */
export function checkImageName(name) {
  if (typeof name !== "string" || name.length > 120 || !/^[\p{L}\p{N} ._()-]+-white\.(jpg|png)$/u.test(name) || name.startsWith(".")) {
    throw new Error("Bad file name.");
  }
  return name;
}

/**
 * The bytes must really be the JPG or PNG the name says.
 * @param {unknown} bytes
 * @param {string} name
 * @returns {Uint8Array}
 */
export function checkImageBytes(bytes, name) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8 || bytes.length > MAX_IMAGE_BYTES) throw new Error("Bad image.");
  const jpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (name.endsWith(".jpg") ? !jpg : !png) throw new Error("Bad image.");
  return bytes;
}
