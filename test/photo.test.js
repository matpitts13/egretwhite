import { describe, expect, it } from "vitest";
import { checkImageBytes, checkImageName } from "../src/main/validate.js";
import { PRESETS, backdropColor, cleanPhoto, layout, outputName } from "../src/shared/photo.js";

/**
 * A w×h photo: backdrop color everywhere, with a product rectangle (and an
 * optional white patch inside it).
 */
function photo(w, h, bg, product, box, inner = null) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c = bg;
      if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) c = product;
      if (inner && x >= inner.x && x < inner.x + inner.w && y >= inner.y && y < inner.y + inner.h) c = [255, 255, 255];
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}
const px = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];

describe("cleanPhoto", () => {
  it("finds the backdrop color from the edges", () => {
    expect(backdropColor(photo(100, 80, [200, 190, 180], [200, 0, 0], { x: 30, y: 20, w: 40, h: 40 }))).toEqual({ r: 200, g: 190, b: 180 });
  });

  it("turns a light gray backdrop pure white and keeps the product", () => {
    const img = photo(200, 150, [205, 195, 180], [180, 30, 35], { x: 60, y: 40, w: 80, h: 70 });
    const r = cleanPhoto(img);
    expect(r.dark).toBe(false);
    expect(px(img, 2, 2)).toEqual([255, 255, 255]);
    expect(px(img, 199, 149)).toEqual([255, 255, 255]);
    const mid = px(img, 100, 75);
    expect(mid[0]).toBeGreaterThan(180); // still red, a little brighter
    expect(mid[1]).toBeLessThan(60);
    expect(r.bounds).toEqual({ x: 60, y: 40, w: 80, h: 70 });
    expect(r.whitened).toBeGreaterThan(0.7);
  });

  it("leaves white parts inside the product alone", () => {
    const img = photo(200, 150, [210, 210, 210], [40, 60, 160], { x: 50, y: 30, w: 100, h: 90 }, { x: 80, y: 60, w: 40, h: 20 });
    cleanPhoto(img);
    // The inner white patch isn't connected to the backdrop, so it isn't part of the "white" fill;
    // it stays white (it was already), and the blue around it stays blue.
    expect(px(img, 60, 40)[2]).toBeGreaterThan(150);
    expect(px(img, 100, 70)).toEqual([255, 255, 255]);
  });

  it("doesn't whiten a dark backdrop, but still finds the product", () => {
    const img = photo(200, 150, [40, 40, 46], [230, 200, 40], { x: 70, y: 50, w: 60, h: 50 });
    const r = cleanPhoto(img);
    expect(r.dark).toBe(true);
    expect(px(img, 2, 2)).toEqual([40, 40, 46]);
    expect(r.bounds).toEqual({ x: 70, y: 50, w: 60, h: 50 });
  });

  it("can skip whitening and color correction", () => {
    const img = photo(100, 100, [205, 195, 180], [180, 30, 35], { x: 30, y: 30, w: 40, h: 40 });
    cleanPhoto(img, { whiten: false, balance: false });
    expect(px(img, 2, 2)).toEqual([205, 195, 180]);
  });
});

describe("layout", () => {
  it("centers the product at the chosen fill on a square", () => {
    const L = layout({ x: 60, y: 40, w: 80, h: 70 }, 200, 150, "square2000", 0.85);
    expect([L.outW, L.outH]).toEqual([2000, 2000]);
    expect(L.dw).toBeCloseTo(1700, 5); // the wider side fills 85%
    expect(L.dx).toBe(150); // whole pixels, so the product's edge stays crisp
    expect(Math.abs(L.dy + L.dh / 2 - 1000)).toBeLessThanOrEqual(0.5);
    expect(L.upscale).toBe(true);
  });

  it("keeps the photo's own shape when asked", () => {
    const L = layout({ x: 0, y: 0, w: 400, h: 200 }, 400, 200, "original", 0.8);
    expect(Math.max(L.outW, L.outH)).toBe(2000);
    expect(L.outW / L.outH).toBeCloseTo(2, 2);
  });

  it("fits the whole photo when not cropping", () => {
    const L = layout({ x: 60, y: 40, w: 80, h: 70 }, 400, 300, "square1600", 0.85, false);
    expect([L.sx, L.sy, L.sw, L.sh]).toEqual([0, 0, 400, 300]);
    expect(L.dw).toBe(1600);
  });

  it("every preset has a label", () => {
    for (const p of Object.values(PRESETS)) expect(p.label.length).toBeGreaterThan(5);
  });
});

describe("file names", () => {
  it("makes safe output names that the main process accepts", () => {
    expect(outputName("IMG_2041.JPG", "jpg")).toBe("IMG_2041-white.jpg");
    expect(outputName("../../evil/thing.png", "png")).toBe("thing-white.png".replace("thing", "evil-thing"));
    expect(outputName("", "jpg")).toBe("photo-white.jpg");
    for (const n of ["IMG_2041-white.jpg", outputName("café mug (2).heic", "png")]) expect(checkImageName(n)).toBe(n);
    expect(() => checkImageName("../x-white.jpg")).toThrow();
    expect(() => checkImageName("x.exe")).toThrow();
  });

  it("only writes real JPG and PNG bytes", () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(checkImageBytes(jpg, "a-white.jpg")).toBe(jpg);
    expect(checkImageBytes(png, "a-white.png")).toBe(png);
    expect(() => checkImageBytes(png, "a-white.jpg")).toThrow();
    expect(() => checkImageBytes(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "a-white.png")).toThrow();
  });
});
