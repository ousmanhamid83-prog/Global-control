import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { assembler, ecrirePng, lirePng, type Image } from "./png.ts";

const image = (l: number, h: number, f: (x: number, y: number) => number[]): Image => {
  const rgba = new Uint8ClampedArray(l * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) rgba.set(f(x, y), (y * l + x) * 4);
  return { largeur: l, hauteur: h, rgba };
};

describe("PNG sans dépendance", () => {
  it("écrit puis relit la même image, octet pour octet", () => {
    const img = image(7, 5, (x, y) => [x * 30, y * 40, (x + y) * 10, x === y ? 0 : 255]);
    const relue = lirePng(ecrirePng(img));
    assert.equal(relue.largeur, 7);
    assert.equal(relue.hauteur, 5);
    assert.deepEqual([...relue.rgba], [...img.rgba]);
  });

  it("lit les filtres Sub, Up, Average et Paeth d'un PNG gris + alpha (rendu NDVI, SCL)", () => {
    // 3 × 4 pixels gris + alpha, une ligne par filtre (1 à 4), valeurs choisies à la main.
    const lignes = [
      [1, 10, 255, 5, 0, 5, 0],
      [2, 1, 0, 2, 0, 3, 0],
      [3, 20, 255, 10, 0, 7, 0],
      [4, 0, 0, 1, 0, 1, 0],
    ];
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(3, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr[8] = 8;
    ihdr[9] = 4;
    const morceau = (t: string, d: Buffer) => {
      const n = Buffer.alloc(4);
      n.writeUInt32BE(d.length);
      const c = Buffer.alloc(4);
      c.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d])) >>> 0);
      return Buffer.concat([n, Buffer.from(t), d, c]);
    };
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      morceau("IHDR", ihdr),
      morceau("IDAT", deflateSync(Buffer.from(lignes.flat()))),
      morceau("IEND", Buffer.alloc(0)),
    ]);
    const { rgba } = lirePng(png);
    const gris = (x: number, y: number) => rgba[(y * 3 + x) * 4];
    const alpha = (x: number, y: number) => rgba[(y * 3 + x) * 4 + 3];
    // Ligne 0, Sub : 10, 10+5, 15+5.
    assert.deepEqual([gris(0, 0), gris(1, 0), gris(2, 0)], [10, 15, 20]);
    assert.deepEqual([alpha(0, 0), alpha(1, 0), alpha(2, 0)], [255, 255, 255]);
    // Ligne 1, Up : la ligne du dessus plus 1, 2, 3.
    assert.deepEqual([gris(0, 1), gris(1, 1), gris(2, 1)], [11, 17, 23]);
    // Ligne 2, Average : 20 + ⌊(0 + 11) / 2⌋ = 25 ; 10 + ⌊(25 + 17) / 2⌋ = 31 ; 7 + ⌊(31 + 23) / 2⌋ = 34.
    assert.deepEqual([gris(0, 2), gris(1, 2), gris(2, 2)], [25, 31, 34]);
    // Ligne 3, Paeth : prédit par le voisin le plus proche de a + b − c.
    assert.deepEqual([gris(0, 3), gris(1, 3), gris(2, 3)], [25, 32, 35]);
  });

  it("refuse ce qui n'est pas un PNG 8 bits non entrelacé, en le disant", () => {
    assert.throws(() => lirePng(new Uint8Array([1, 2, 3])), /pas un PNG/);
  });

  it("assemble un passage : la seconde scène comble là où la première n'a rien", () => {
    const ouest = image(4, 1, (x) => (x < 2 ? [100, 0, 0, 255] : [0, 0, 0, 0]));
    const est = image(4, 1, (x) => (x >= 1 ? [0, 200, 0, 255] : [0, 0, 0, 0]));
    const a = assembler([ouest, est]);
    assert.deepEqual([...a.rgba], [100, 0, 0, 255, 100, 0, 0, 255, 0, 200, 0, 255, 0, 200, 0, 255]);
    assert.deepEqual(
      [...ouest.rgba.subarray(8, 12)],
      [0, 0, 0, 0],
      "les images d'origine ne bougent pas",
    );
    assert.throws(() => assembler([]), /aucune image/);
    assert.throws(
      () => assembler([ouest, image(2, 1, () => [0, 0, 0, 255])]),
      /tailles différentes/,
    );
  });
});
