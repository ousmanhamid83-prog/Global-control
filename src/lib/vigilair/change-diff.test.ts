import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allBlobs,
  blobStats,
  classerChangement,
  confirmerContreAvant,
  diffHeatmap,
  foregroundDiff,
  frameHeading,
  hectares,
  isGlobalChange,
  MARGE_NUAGE_PX,
  masqueComparaison,
  mergeNearbyBlobs,
  mesurerPassages,
  NDVI_SOL,
  ndviDuPixel,
  normaliserAvant,
  partQuiTient,
  presenceHint,
  reglageDiff,
  SEUIL_REFLECTANCE,
  seuilDuSite,
} from "./change-diff.ts";
import { createRing, medianBackground, pushLuma } from "./motion-bg.ts";

/** Fabrique une image RGBA pleine d'une couleur. */
function fill(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    a[i * 4] = r;
    a[i * 4 + 1] = g;
    a[i * 4 + 2] = b;
    a[i * 4 + 3] = 255;
  }
  return a;
}

test("images identiques : aucun changement", () => {
  const w = 8;
  const h = 8;
  const img = fill(w, h, 120, 110, 90);
  const res = diffHeatmap(img, fill(w, h, 120, 110, 90), w, h);
  assert.equal(res.changedFrac, 0);
  assert.equal(res.compared, w * h);
  assert.ok(res.overlay.every((v) => v === 0));
});

test("un bloc modifié est allumé, le reste non", () => {
  const w = 10;
  const h = 10;
  const before = fill(w, h, 100, 100, 100);
  const after = fill(w, h, 100, 100, 100);
  // modifie un carré 3×3 en haut à gauche (piste/engin apparu)
  let touched = 0;
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 3; x++) {
      const p = (y * w + x) * 4;
      after[p] = 220;
      after[p + 1] = 210;
      after[p + 2] = 190;
      touched++;
    }
  }
  const res = diffHeatmap(before, after, w, h, { threshold: 30 });
  assert.equal(res.compared, w * h);
  // exactement les 9 pixels du bloc sont marqués
  let lit = 0;
  for (let i = 0; i < w * h; i++) if (res.overlay[i * 4 + 3] > 0) lit++;
  assert.equal(lit, touched);
  assert.ok(Math.abs(res.changedFrac - 9 / 100) < 1e-9);
  // le pixel (0,0) est teinté, un pixel du fond (9,9) ne l'est pas
  assert.ok(res.overlay[3] > 0);
  assert.equal(res.overlay[(99 * 4) + 3], 0);
});

test("zone sans donnée (quasi-noir) jamais comptée comme changement", () => {
  const w = 4;
  const h = 4;
  // before tout noir (pas de passage), after lumineux → ce n'est PAS un changement, c'est une absence de donnée
  const before = fill(w, h, 0, 0, 0);
  const after = fill(w, h, 200, 200, 200);
  const res = diffHeatmap(before, after, w, h);
  assert.equal(res.compared, 0);
  assert.equal(res.changedFrac, 0);
  assert.ok(res.overlay.every((v) => v === 0));
});

test("différence sous le seuil ignorée (bruit d'illumination)", () => {
  const w = 6;
  const h = 6;
  const before = fill(w, h, 100, 100, 100);
  const after = fill(w, h, 110, 108, 112); // ~ +8/canal, sous le seuil 30
  const res = diffHeatmap(before, after, w, h, { threshold: 30 });
  assert.equal(res.changedFrac, 0);
});

/** Pose un rectangle « changé » (after ≠ before) dans un cadre uni. */
function withRect(w: number, h: number, x0: number, y0: number, rw: number, rh: number) {
  const before = fill(w, h, 100, 100, 100);
  const after = fill(w, h, 100, 100, 100);
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const p = (y * w + x) * 4;
      after[p] = 230;
      after[p + 1] = 220;
      after[p + 2] = 200;
    }
  }
  return { before, after };
}

test("diffHeatmap renvoie un masque quand on le demande", () => {
  const { before, after } = withRect(10, 10, 1, 1, 3, 2);
  const res = diffHeatmap(before, after, 10, 10, { threshold: 30, mask: true });
  assert.ok(res.mask instanceof Uint8Array);
  assert.equal(res.mask!.reduce((s, v) => s + v, 0), 6); // 3×2 pixels changés
  // sans l'option, pas de masque
  assert.equal(diffHeatmap(before, after, 10, 10, { threshold: 30 }).mask, undefined);
});

test("blobStats regroupe une zone connexe et donne sa boîte + centre", () => {
  const { before, after } = withRect(12, 12, 2, 3, 4, 2); // 1 zone 4×2 = 8 px
  const { mask } = diffHeatmap(before, after, 12, 12, { threshold: 30, mask: true });
  const st = blobStats(mask!, 12, 12, 1);
  assert.equal(st.count, 1);
  assert.equal(st.totalChanged, 8);
  assert.ok(st.largest);
  assert.equal(st.largest!.area, 8);
  assert.equal(st.largest!.x0, 2);
  assert.equal(st.largest!.x1, 5);
  assert.equal(st.largest!.y0, 3);
  assert.equal(st.largest!.y1, 4);
});

test("blobStats sépare deux zones disjointes et garde la plus grande", () => {
  const before = fill(16, 16, 100, 100, 100);
  const after = fill(16, 16, 100, 100, 100);
  const paint = (x0: number, y0: number, rw: number, rh: number) => {
    for (let y = y0; y < y0 + rh; y++)
      for (let x = x0; x < x0 + rw; x++) {
        const p = (y * 16 + x) * 4;
        after[p] = 230; after[p + 1] = 220; after[p + 2] = 200;
      }
  };
  paint(1, 1, 2, 2); // 4 px
  paint(10, 10, 3, 3); // 9 px (plus grande)
  const { mask } = diffHeatmap(before, after, 16, 16, { threshold: 30, mask: true });
  const st = blobStats(mask!, 16, 16, 1);
  assert.equal(st.count, 2);
  assert.equal(st.totalChanged, 13);
  assert.equal(st.largest!.area, 9);
});

test("blobStats ignore les taches sous minArea (bruit)", () => {
  const before = fill(16, 16, 100, 100, 100);
  const after = fill(16, 16, 100, 100, 100);
  const p = (2 * 16 + 2) * 4; // 1 pixel isolé
  after[p] = 230; after[p + 1] = 220; after[p + 2] = 200;
  const { mask } = diffHeatmap(before, after, 16, 16, { threshold: 30, mask: true });
  assert.equal(blobStats(mask!, 16, 16, 4).count, 0); // sous minArea=4
  assert.equal(blobStats(mask!, 16, 16, 1).count, 1);
});

test("presenceHint : géométrie vers indice prudent, jamais une identité", () => {
  // zone large et allongée au centre-bas → indice « véhicule possible » (≥ 4 % du cadre)
  const wide = presenceHint({ area: 600, x0: 10, y0: 60, x1: 50, y1: 74, cx: 30, cy: 67 }, 100, 100);
  assert.ok(wide.aspect >= 1.3);
  assert.equal(wide.where, "bas-gauche");
  assert.match(wide.hint, /véhicule possible/);
  // zone minuscule → mouvement ténu
  assert.equal(presenceHint({ area: 20, x0: 0, y0: 0, x1: 4, y1: 4, cx: 2, cy: 2 }, 100, 100).hint, "mouvement ténu");
  // rien
  assert.equal(presenceHint(null, 100, 100).hint, "aucune zone nette");
});

test("allBlobs renvoie toutes les zones ≥ minArea", () => {
  const before = fill(16, 16, 100, 100, 100);
  const after = fill(16, 16, 100, 100, 100);
  const paint = (x0: number, y0: number, rw: number, rh: number) => {
    for (let y = y0; y < y0 + rh; y++)
      for (let x = x0; x < x0 + rw; x++) {
        const p = (y * 16 + x) * 4;
        after[p] = 230; after[p + 1] = 220; after[p + 2] = 200;
      }
  };
  paint(1, 1, 2, 2);
  paint(10, 10, 3, 3);
  const { mask } = diffHeatmap(before, after, 16, 16, { threshold: 30, mask: true });
  const blobs = allBlobs(mask!, 16, 16, 1);
  assert.equal(blobs.length, 2);
});

test("mergeNearbyBlobs recolle deux bandes proches en une cible", () => {
  // deux bandes séparées de 3 px (départ + arrivée d'un même mobile) → une seule zone après fusion
  const bands = [
    { area: 30, x0: 10, y0: 40, x1: 15, y1: 65, cx: 12, cy: 52 },
    { area: 30, x0: 18, y0: 40, x1: 23, y1: 65, cx: 20, cy: 52 },
  ];
  assert.equal(mergeNearbyBlobs(bands, 4).length, 1);
  // avec un gap nul, elles restent séparées (écart de 3 px > 0)
  assert.equal(mergeNearbyBlobs(bands, 0).length, 2);
  // deux vraies cibles éloignées ne fusionnent pas
  const far = [
    { area: 30, x0: 5, y0: 5, x1: 10, y1: 10, cx: 7, cy: 7 },
    { area: 30, x0: 90, y0: 90, x1: 95, y1: 95, cx: 92, cy: 92 },
  ];
  assert.equal(mergeNearbyBlobs(far, 6).length, 2);
});

/** Scène sombre avec un carré clair à (sx,sy) de taille sz. */
function scene(w: number, h: number, sx: number, sy: number, sz: number): Uint8ClampedArray {
  const a = fill(w, h, 20, 20, 20);
  for (let y = sy; y < sy + sz; y++)
    for (let x = sx; x < sx + sz; x++) {
      const p = (y * w + x) * 4;
      a[p] = 235; a[p + 1] = 235; a[p + 2] = 235;
    }
  return a;
}

test("foregroundDiff : un objet absent du fond = UNE seule zone à sa position (pas deux bandes)", () => {
  const W = 40, H = 40;
  const empty = fill(W, H, 20, 20, 20);
  // Le fond comme le fait la console : la médiane des trames vues (ici, la scène vide).
  const anneau = createRing(W * H, 5);
  pushLuma(anneau, empty);
  const bg = medianBackground(anneau);
  const cur = scene(W, H, 10, 10, 8); // objet apparu
  const fg = foregroundDiff(bg, cur, W, H, { threshold: 30, mask: true });
  const st = blobStats(fg.mask!, W, H, 1);
  assert.equal(st.count, 1); // une seule zone, pas un départ + une arrivée
  assert.equal(st.largest!.area, 64); // 8×8, l'objet entier (pas une bande)
});

test("isGlobalChange distingue un basculement d'éclairage d'une intrusion locale", () => {
  assert.equal(isGlobalChange(0.6), true); // 60 % du cadre a changé → éclairage
  assert.equal(isGlobalChange(0.05), false); // 5 % → présence locale
  assert.equal(isGlobalChange(0.5, 0.45), true);
});

test("frameHeading : sens écran sur 8 secteurs, dy vers le bas", () => {
  assert.equal(frameHeading(0, 0), "immobile");
  assert.equal(frameHeading(5, 0), "droite"); // +x
  assert.equal(frameHeading(-5, 0), "gauche"); // -x
  assert.equal(frameHeading(0, -5), "haut"); // -y (image : vers le haut)
  assert.equal(frameHeading(0, 5), "bas"); // +y (vers le bas)
  assert.equal(frameHeading(5, -5), "haut-droite");
  assert.equal(frameHeading(-5, 5), "bas-gauche");
});

/** Une image NDVI rendue en gris (−1 → 0, +1 → 255), d'un NDVI uniforme. */
function ndviGris(w: number, h: number, ndvi: number, alpha = 255): Uint8ClampedArray {
  const v = Math.round(((ndvi + 1) / 2) * 255);
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v;
    a[i * 4 + 3] = alpha;
  }
  return a;
}

test("NDVI d'une image grise : −1 à 0, +1 à 255, rien sans donnée", () => {
  const img = ndviGris(2, 1, 0.3);
  assert.ok(Math.abs(ndviDuPixel(img, 0)! - 0.3) < 0.005);
  assert.equal(ndviDuPixel(ndviGris(1, 1, 0.3, 0), 0), null);
  assert.equal(NDVI_SOL, 0.2);
});

test("le changement trié par NDVI : sol nu aux deux dates (sonne), végétation (saison)", () => {
  const w = 10;
  const h = 1;
  const avant = fill(w, h, 100, 100, 100);
  const apres = fill(w, h, 100, 100, 100);
  const nAvant = ndviGris(w, h, 0.1);
  const nApres = ndviGris(w, h, 0.1);
  const changer = (x: number) => {
    apres[x * 4] = 210;
    apres[x * 4 + 1] = 200;
    apres[x * 4 + 2] = 180;
  };
  const ndvi = (img: Uint8ClampedArray, x: number, v: number) => {
    img.set(ndviGris(1, 1, v).subarray(0, 4), x * 4);
  };
  // 0 : une piste neuve sur sol nu (0,1 → 0,08).
  changer(0);
  ndvi(nApres, 0, 0.08);
  // 1 : la savane qui sèche (0,32 → 0,12), comme à Komé de fin octobre à mi-décembre.
  changer(1);
  ndvi(nAvant, 1, 0.32);
  ndvi(nApres, 1, 0.12);
  // 2 : la végétation qui reverdit (0,1 → 0,35).
  changer(2);
  ndvi(nApres, 2, 0.35);
  // 3 : un défrichage (0,45 → 0,05) : la végétation d'abord, le jour où il a lieu.
  changer(3);
  ndvi(nAvant, 3, 0.45);
  ndvi(nApres, 3, 0.05);
  // 4 : un changement où le NDVI manque : rangé avec la végétation, pas de sonnerie sur un doute.
  changer(4);
  nApres[4 * 4 + 3] = 0;
  // 5 à 9 : rien ne change (même un NDVI qui baisse ne compte pas sans changement visible).
  ndvi(nApres, 7, -0.2);
  const r = classerChangement(avant, apres, nAvant, nApres, w, h, { threshold: 30 });
  assert.equal(r.compared, 10);
  assert.ok(Math.abs(r.changedFrac - 0.5) < 1e-9);
  assert.ok(Math.abs(r.solFrac - 0.1) < 1e-9, `sol ${r.solFrac}`);
  assert.ok(Math.abs(r.vegFrac - 0.4) < 1e-9, `végétation ${r.vegFrac}`);
  // Le calque : orange sur le sol nu, vert pâle sur la végétation, rien ailleurs.
  assert.deepEqual([...r.overlay.subarray(0, 4)], [255, 64, 0, 150]);
  assert.deepEqual([...r.overlay.subarray(4, 8)], [190, 220, 90, 70]);
  assert.equal(r.overlay[7 * 4 + 3], 0);
  assert.equal(r.mask, undefined, "pas de masque sans le demander");
  assert.equal(classerChangement(avant, apres, nAvant, nApres, w, h, { mask: true }).mask?.length, 10);
});

test("le changement trié : un pixel sans image à une date n'est ni compté ni coloré", () => {
  const avant = fill(2, 1, 100, 100, 100);
  const apres = fill(2, 1, 220, 210, 190);
  avant.set([0, 0, 0, 0], 0);
  const r = classerChangement(avant, apres, ndviGris(2, 1, 0.1), ndviGris(2, 1, 0.1), 2, 1);
  assert.equal(r.compared, 1);
  assert.equal(r.solFrac, 1);
  assert.equal(r.overlay[3], 0);
});

test("les zones de sol nu changé, de la plus grande à la plus petite, et leur surface en hectares", () => {
  const w = 12;
  const h = 6;
  const avant = fill(w, h, 100, 100, 100);
  const apres = fill(w, h, 100, 100, 100);
  const nAvant = ndviGris(w, h, 0.1);
  const nApres = ndviGris(w, h, 0.1);
  const peindre = (x0: number, y0: number, l: number, hh: number) => {
    for (let y = y0; y < y0 + hh; y++)
      for (let x = x0; x < x0 + l; x++) apres.set([220, 205, 180, 255], (y * w + x) * 4);
  };
  peindre(0, 0, 2, 2); // 4 px : une petite zone
  peindre(5, 1, 3, 3); // 9 px : la plus grande
  peindre(10, 5, 1, 1); // 1 px : sous les 4 px, pas une zone
  const r = classerChangement(avant, apres, nAvant, nApres, w, h, { threshold: 30 });
  assert.deepEqual(
    r.zonesSol.map((z) => z.area),
    [9, 4],
  );
  // À 25 m par pixel (cadre de 16 km sur 640 px), 9 px = 0,5625 ha ; 320 px = 20 ha.
  assert.equal(hectares(9, 25), 0.5625);
  assert.equal(hectares(320, 25), 20);
});

/** Une classification de scène rendue en gris : la classe, alpha 0 pour « sans donnée ». */
function scl(w: number, h: number, classe: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) a.set([classe, classe, classe, classe === 0 ? 0 : 255], i * 4);
  return a;
}

test("la classification de l'ESA masque nuages, ombres et neige, et reconnaît la végétation", () => {
  // Une ligne de 24 pixels : le nuage et son ombre à gauche (0–1), leur marge de 4 px (2–5), la
  // neige (8), une zone sombre (10), un vide (12) ; plus loin, la végétation (16), le sol (18–19).
  const w = 24;
  const h = 1;
  const avant = fill(w, h, 100, 100, 100);
  const apres = fill(w, h, 100, 100, 100);
  for (const x of [0, 1, 2, 3, 4, 5, 8, 10, 12, 16, 18, 19]) apres.set([210, 200, 180, 255], x * 4);
  const nAvant = ndviGris(w, h, 0.05);
  const nApres = ndviGris(w, h, 0.05);
  const sA = scl(w, h, 5);
  const sB = scl(w, h, 5);
  sA.set([9, 9, 9, 255], 0); // nuage dense au premier passage
  sB.set([3, 3, 3, 255], 4); // ombre de nuage au second
  sB.set([11, 11, 11, 255], 8 * 4); // neige
  sA.set([2, 2, 2, 255], 10 * 4); // zone sombre (ombre du relief)
  sA.set([0, 0, 0, 0], 12 * 4); // sans donnée dans la classification
  sB.set([4, 4, 4, 255], 16 * 4); // végétation selon l'ESA, même si le NDVI dit sol
  const r = classerChangement(avant, apres, nAvant, nApres, w, h, {
    threshold: 30,
    sclAvant: sA,
    sclApres: sB,
    margeNuage: 4,
  });
  assert.equal(r.compared, 24);
  // Masqués : 0–5 (nuage, ombre et leur marge de 4 px), 8, 10, 12 : 9 pixels.
  assert.equal(r.masqueFrac, 9 / 24);
  assert.equal(r.solFrac, 2 / 15, "18 et 19, sol nu aux deux dates, sur 15 comparables");
  assert.equal(r.vegFrac, 1 / 15, "16, végétation selon l'ESA");
  for (const x of [0, 1, 2, 3, 4, 5, 8, 10, 12]) assert.equal(r.overlay[x * 4 + 3], 0, `${x} éteint`);
  assert.equal(r.overlay[16 * 4 + 3], 70, "végétation en vert pâle");
  assert.equal(r.overlay[18 * 4 + 3], 150, "sol nu en orange");
});

test("la marge autour des nuages et des ombres : carrée, pas autour de la neige ; 500 m par défaut", () => {
  const w = 15;
  const h = 15;
  const sA = scl(w, h, 5);
  const sB = scl(w, h, 5);
  sA.set([8, 8, 8, 255], (7 * w + 7) * 4); // un nuage au centre
  sB.set([11, 11, 11, 255], 0); // de la neige dans un coin : masquée, sans marge
  const m = masqueComparaison(sA, sB, w, h, 4);
  const masque = (x: number, y: number) => m[y * w + x];
  assert.equal(masque(7, 7), 1);
  assert.equal(masque(3, 7), 1);
  assert.equal(masque(11, 11), 1, "la marge est carrée");
  assert.equal(masque(2, 7), 0, "à 5 px, hors de la marge");
  assert.equal(masque(0, 0), 1, "la neige elle-même");
  assert.equal(masque(1, 0), 0, "pas de marge autour de la neige");
  assert.equal(MARGE_NUAGE_PX, 20, "20 px de 25 m : 500 m");
  assert.equal(masqueComparaison(sA, sB, w, h)[0 * w + 14], 1, "par défaut, tout le petit cadre");
  assert.equal(masqueComparaison(sA, sB, w, h, 0)[3 * w + 7], 0, "marge 0 : le nuage seul");
});

test("un voile de poussière sur tout le cadre disparaît, la fosse locale reste", () => {
  // Une scène texturée (la roche), puis la même sous un voile : contraste divisé par 2, teinte
  // décalée vers le bleu (mesuré en Arabie, bleu moyen de 63 à 105) ; et une fosse claire de 6 × 6.
  const w = 40;
  const h = 40;
  const roche = (x: number, y: number) => 60 + ((x * 37 + y * 91) % 120);
  const avant = new Uint8ClampedArray(w * h * 4);
  const apres = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = roche(x, y);
      avant.set([v + 40, v, v - 40, 255], (y * w + x) * 4);
      const voile = (u: number) => Math.round(u / 2 + 70);
      apres.set([voile(v + 40), voile(v) + 10, voile(v - 40) + 40, 255], (y * w + x) * 4);
    }
  }
  for (let y = 10; y < 16; y++) for (let x = 10; x < 16; x++) apres.set([255, 250, 240, 255], (y * w + x) * 4);
  const nGris = ndviGris(w, h, 0.05);
  const r = classerChangement(avant, apres, nGris, nGris, w, h, { threshold: 34 });
  assert.deepEqual(
    r.zonesSol.map((z) => z.area),
    [36],
    "la fosse seule : 6 × 6 pixels",
  );
  // Sans normalisation, le voile seul aurait allumé une large part du cadre.
  const brut = diffHeatmap(avant, apres, w, h, { threshold: 34 });
  assert.ok(brut.changedFrac > 0.3, `brut ${brut.changedFrac}`);
  // L'avant normalisé a la médiane et l'écart de l'après, bande par bande.
  const norm = normaliserAvant(avant, apres, null, w, h);
  assert.ok(Math.abs(norm[(20 * w + 20) * 4]! - apres[(20 * w + 20) * 4]!) <= 3);
});

test("tout masqué (un cadre sous la neige) : aucune part inventée", () => {
  const r = classerChangement(
    fill(2, 2, 100, 100, 100),
    fill(2, 2, 220, 220, 220),
    ndviGris(2, 2, 0),
    ndviGris(2, 2, 0),
    2,
    2,
    { sclAvant: scl(2, 2, 11), sclApres: scl(2, 2, 11) },
  );
  assert.equal(r.masqueFrac, 1);
  assert.equal(r.solFrac, 0);
  assert.equal(r.vegFrac, 0);
  assert.equal(r.changedFrac, 0);
});

test("le seuil d'un site : le réglage, puis deux fois sa médiane habituelle dès trois passages", () => {
  // Un site calme (Komé, mesuré : 10,6 ha au plus) garde le seuil réglé.
  assert.equal(seuilDuSite(20, []), 20);
  assert.equal(seuilDuSite(20, [10.6, 4.8]), 20, "moins de trois passages : le réglage");
  assert.equal(seuilDuSite(20, [10.6, 4.8, 4.8]), 20);
  // Une mine qui travaille (Tasiast, mesuré : 79,8 ha en sept jours) : deux fois sa médiane.
  assert.equal(seuilDuSite(20, [79.8, 60, 70]), 140);
  assert.equal(seuilDuSite(20, [50, 60, 70, 80]), 130, "médiane d'un nombre pair");
  assert.equal(seuilDuSite(150, [50, 60, 70]), 150, "jamais sous le réglage du chef");
});

test("le réglage de la différence sur la réflectance : le même écart physique que 34 sur l'image « visual » de l'ESA", () => {
  // Mesuré : image « visual » ≈ 0,1007 par compte, soit 1007 par unité de réflectance ;
  // l'image d'analyse rend 0 à 0,65 sur 0 à 255, soit 392,3 par unité.
  const visuel = 34 / 1007;
  const analyse = SEUIL_REFLECTANCE / (255 / 0.65);
  assert.ok(Math.abs(analyse - visuel) / visuel < 0.03, `${analyse} contre ${visuel}`);
  assert.deepEqual(reglageDiff(true), { threshold: 13, noData: 3 });
  assert.deepEqual(reglageDiff(false), { threshold: 34, noData: 24 });
});

test("le sable clair, invisible sur une image saturée, se voit en réflectance", () => {
  // Deux pixels de sable : rouge 0,48 puis 0,40 de réflectance (une piste qui fonce). Sur l'image
  // « visual », tout ce qui dépasse 0,25 vaut 255 : aucune différence. En réflectance : 31 sur 255.
  const visuel = (r: number) => Math.min(255, Math.round(r * 1007 + 4));
  const analyse = (r: number) => Math.round((r / 0.65) * 255);
  const px = (v: number) => new Uint8ClampedArray([v, v, v, 255]);
  const avantV = px(visuel(0.48));
  const apresV = px(visuel(0.4));
  assert.equal(diffHeatmap(avantV, apresV, 1, 1, reglageDiff(false)).changedFrac, 0);
  const avantA = px(analyse(0.48));
  const apresA = px(analyse(0.4));
  assert.equal(diffHeatmap(avantA, apresA, 1, 1, reglageDiff(true)).changedFrac, 1);
});

// Trois passages d'un cadre de sable clair 20 × 20 (réflectance de Kouri : 188, 135, 88 sur 255).
// Une tache sombre (ombre, sable mouillé) en haut à gauche, une fosse en bas à droite.
const COTE = 20;
const SABLE = [188, 135, 88];
function passage(taches: { x0: number; y0: number; couleur: number[] }[]) {
  const rgba = new Uint8ClampedArray(COTE * COTE * 4);
  for (let i = 0; i < COTE * COTE; i++) rgba.set([...SABLE, 255], i * 4);
  for (const t of taches)
    for (let y = t.y0; y < t.y0 + 3; y++)
      for (let x = t.x0; x < t.x0 + 3; x++) rgba.set([...t.couleur, 255], (y * COTE + x) * 4);
  return rgba;
}
const OMBRE = { x0: 2, y0: 2, couleur: [100, 70, 45] };
const FOSSE = { x0: 14, y0: 14, couleur: [90, 80, 70] };
const solNu = () => {
  const g = new Uint8ClampedArray(COTE * COTE * 4);
  for (let i = 0; i < COTE * COTE; i++) g.set([134, 134, 134, 255], i * 4); // NDVI 0,05
  return g;
};
const scl5 = () => {
  const g = new Uint8ClampedArray(COTE * COTE * 4);
  for (let i = 0; i < COTE * COTE; i++) g.set([5, 5, 5, 255], i * 4); // sol nu, d'après l'ESA
  return g;
};
const classer = (avant: Uint8ClampedArray, apres: Uint8ClampedArray) =>
  classerChangement(avant, apres, solNu(), solNu(), COTE, COTE, {
    ...reglageDiff(true),
    sclAvant: scl5(),
    sclApres: scl5(),
  });

test("confirmé contre le passage d'avant : la fosse compte, l'ombre du passage précédent est passagère", () => {
  const p2 = passage([]);
  const p1 = passage([OMBRE]); // l'image anormale (Kouri, 1er décembre 2026)
  const p0 = passage([FOSSE]);
  const recent = classer(p1, p0);
  assert.equal(recent.zonesSol.length, 2, "sans confirmation : l'ombre et la fosse");
  const c = confirmerContreAvant(recent, classer(p2, p0), COTE, COTE);
  assert.equal(c.zonesSol.length, 1);
  assert.equal(c.zonesSol[0]!.area, 9);
  assert.ok(c.zonesSol[0]!.x0 >= 14, "la zone qui reste est la fosse");
  assert.equal(c.solFrac, 9 / 400);
  assert.equal(c.passagersFrac, 9 / 400);
  // L'ombre est teintée bleu-gris, la fosse reste orange.
  assert.deepEqual([...c.overlay.slice((3 * COTE + 3) * 4, (3 * COTE + 3) * 4 + 4)], [150, 175, 215, 120]);
  assert.deepEqual([...c.overlay.slice((15 * COTE + 15) * 4, (15 * COTE + 15) * 4 + 4)], [255, 64, 0, 150]);
});

test("confirmé contre le passage d'avant : un pixel qu'on ne peut pas juger (nuage avant) compte", () => {
  const p2 = passage([]);
  const p0 = passage([FOSSE]);
  const sclNuage = scl5();
  for (let y = 10; y < COTE; y++) for (let x = 10; x < COTE; x++) sclNuage.set([9, 9, 9, 255], (y * COTE + x) * 4);
  const avant = classerChangement(p2, p0, solNu(), solNu(), COTE, COTE, {
    ...reglageDiff(true),
    sclAvant: sclNuage,
    sclApres: scl5(),
    margeNuage: 0,
  });
  assert.equal(avant.comparable[15 * COTE + 15], 0, "la fosse était sous un nuage au passage d'avant");
  const c = confirmerContreAvant(classer(passage([]), p0), avant, COTE, COTE);
  assert.equal(c.zonesSol[0]?.area, 9, "faute de pouvoir la juger, elle compte");
});

test("au passage suivant : une fosse apparue tient, une ombre se lève", () => {
  const p2 = passage([]);
  // La fosse est apparue au passage précédent et tient au récent.
  const fosse = partQuiTient(classer(p2, passage([FOSSE])), classer(p2, passage([FOSSE])), { x0: 14, y0: 14, x1: 16, y1: 16 }, COTE);
  assert.deepEqual(fosse, { part: 1, jugeable: 1 });
  // L'ombre du passage précédent a disparu au récent.
  const ombre = partQuiTient(classer(p2, passage([OMBRE])), classer(p2, passage([])), { x0: 2, y0: 2, x1: 4, y1: 4 }, COTE);
  assert.deepEqual(ombre, { part: 0, jugeable: 1 });
});

test("la mesure d'un site : confirmée s'il y a un passage d'avant, brute sans NDVI", () => {
  const vu = (img: Uint8ClampedArray) => ({ img, ndvi: solNu(), scl: scl5() });
  const p2 = vu(passage([]));
  const p1 = vu(passage([OMBRE]));
  const p0 = vu(passage([FOSSE]));
  const seule = mesurerPassages(p1, p0, null, COTE, COTE, true);
  assert.equal(seule.classe!.zonesSol.length, 2, "sans passage d'avant, rien n'est confirmé");
  assert.equal(seule.classe!.passagersFrac, 0);
  assert.equal(seule.contreAvant, null);
  const trois = mesurerPassages(p1, p0, p2, COTE, COTE, true);
  assert.equal(trois.classe!.zonesSol.length, 1);
  assert.equal(trois.classe!.zonesSol[0]!.area, 9);
  assert.ok(trois.contreAvant);
  const sansNdvi = mesurerPassages({ img: p1.img, ndvi: null }, { img: p0.img, ndvi: null }, null, COTE, COTE, true);
  assert.equal(sansNdvi.classe, null);
  assert.equal(allBlobs(sansNdvi.brut.mask!, COTE, COTE, 4).length, 2);
});
