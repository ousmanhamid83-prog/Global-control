/**
 * PNG lu et écrit sans dépendance (zlib de Node) : assez pour les rendus Sentinel-2 du service
 * public (8 bits, gris, gris + alpha, RVB, RVBA, palette ; non entrelacés), qu'on assemble quand un
 * site tombe à la jonction de deux tuiles Sentinel-2.
 */
import { crc32, deflateSync, inflateSync } from "node:zlib";

export type Image = { largeur: number; hauteur: number; rgba: Uint8ClampedArray };

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Décode un PNG 8 bits non entrelacé en RVBA ; lève une erreur qui dit ce qui n'est pas géré. */
export function lirePng(octets: Uint8Array): Image {
  const b = Buffer.from(octets.buffer, octets.byteOffset, octets.byteLength);
  if (b.length < 8 || SIGNATURE.some((v, i) => b[i] !== v)) throw new Error("pas un PNG");
  let p = 8;
  let largeur = 0;
  let hauteur = 0;
  let prof = 0;
  let type = 0;
  let entrelace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (p + 8 <= b.length) {
    const n = b.readUInt32BE(p);
    const t = b.toString("ascii", p + 4, p + 8);
    const d = b.subarray(p + 8, p + 8 + n);
    if (t === "IHDR") {
      largeur = d.readUInt32BE(0);
      hauteur = d.readUInt32BE(4);
      prof = d[8]!;
      type = d[9]!;
      entrelace = d[12]!;
    } else if (t === "PLTE") palette = d;
    else if (t === "tRNS") trns = d;
    else if (t === "IDAT") idat.push(d);
    else if (t === "IEND") break;
    p += 12 + n;
  }
  const canaux = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (prof !== 8 || entrelace || !canaux || !largeur || !hauteur) {
    throw new Error(`PNG non géré (${prof} bits, type ${type}, entrelacé ${entrelace})`);
  }
  const brut = inflateSync(Buffer.concat(idat));
  const ligne = largeur * canaux;
  const px = new Uint8Array(hauteur * ligne);
  for (let y = 0; y < hauteur; y++) {
    const f = brut[y * (ligne + 1)];
    const src = y * (ligne + 1) + 1;
    for (let i = 0; i < ligne; i++) {
      const a = i >= canaux ? px[y * ligne + i - canaux]! : 0;
      const h = y ? px[(y - 1) * ligne + i]! : 0;
      const c = y && i >= canaux ? px[(y - 1) * ligne + i - canaux]! : 0;
      let v = brut[src + i]!;
      if (f === 1) v += a;
      else if (f === 2) v += h;
      else if (f === 3) v += (a + h) >> 1;
      else if (f === 4) {
        const pp = a + h - c;
        const [pa, pb, pc] = [Math.abs(pp - a), Math.abs(pp - h), Math.abs(pp - c)];
        v += pa <= pb && pa <= pc ? a : pb <= pc ? h : c;
      }
      px[y * ligne + i] = v & 255;
    }
  }
  const rgba = new Uint8ClampedArray(largeur * hauteur * 4);
  for (let i = 0; i < largeur * hauteur; i++) {
    const o = i * 4;
    if (canaux === 4) rgba.set(px.subarray(i * 4, i * 4 + 4), o);
    else if (canaux === 3) {
      rgba.set(px.subarray(i * 3, i * 3 + 3), o);
      rgba[o + 3] = 255;
    } else if (canaux === 2) {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = px[i * 2]!;
      rgba[o + 3] = px[i * 2 + 1]!;
    } else if (type === 3 && palette) {
      const k = px[i]!;
      rgba.set(palette.subarray(k * 3, k * 3 + 3), o);
      rgba[o + 3] = trns && k < trns.length ? trns[k]! : 255;
    } else {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = px[i]!;
      rgba[o + 3] = 255;
    }
  }
  return { largeur, hauteur, rgba };
}

function morceau(type: string, donnees: Uint8Array): Buffer {
  const t = Buffer.from(type, "ascii");
  const longueur = Buffer.alloc(4);
  longueur.writeUInt32BE(donnees.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, donnees])) >>> 0);
  return Buffer.concat([longueur, t, donnees, crc]);
}

/** Encode une image RVBA en PNG 8 bits (filtre « rien », compression zlib). */
export function ecrirePng(img: Image): Uint8Array {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.largeur, 0);
  ihdr.writeUInt32BE(img.hauteur, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const ligne = img.largeur * 4;
  const brut = Buffer.alloc(img.hauteur * (ligne + 1));
  for (let y = 0; y < img.hauteur; y++) {
    brut.set(img.rgba.subarray(y * ligne, (y + 1) * ligne), y * (ligne + 1) + 1);
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(SIGNATURE),
      morceau("IHDR", ihdr),
      morceau("IDAT", deflateSync(brut, { level: 6 })),
      morceau("IEND", new Uint8Array(0)),
    ]),
  );
}

/**
 * Les images d'un même passage, posées l'une sur l'autre sur le même cadre : là où la première n'a
 * pas de donnée (transparente), la suivante. Elles ont toutes la taille de la première.
 */
export function assembler(images: Image[]): Image {
  const [premiere, ...autres] = images;
  if (!premiere) throw new Error("aucune image à assembler");
  const rgba = premiere.rgba.slice();
  for (const img of autres) {
    if (img.largeur !== premiere.largeur || img.hauteur !== premiere.hauteur) {
      throw new Error("images de tailles différentes");
    }
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] === 0 && img.rgba[i + 3] !== 0) rgba.set(img.rgba.subarray(i, i + 4), i);
    }
  }
  return { largeur: premiere.largeur, hauteur: premiere.hauteur, rgba };
}
