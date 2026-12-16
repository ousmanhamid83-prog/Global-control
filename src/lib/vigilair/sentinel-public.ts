/**
 * Sentinel-2 à 10 m SANS CLÉ : ce qu'il faut demander à l'API publique de Microsoft Planetary
 * Computer, et lire de ses réponses (fonctions pures, sentinel-public.server.ts les appelle).
 *
 * Une mosaïque des scènes Sentinel-2 L2A des 20 derniers jours, à moins de 30 % de nuages, la plus
 * récente dessus ; et, pour chaque tuile, la date de la scène qui couvre son centre (recherche STAC).
 * Mesuré le 16 décembre 2026 : N'Djamena, scène Sentinel-2B du 13 décembre 9 h 23 UTC, 0,003 % de
 * nuages ; une tuile du zoom 13 en JPEG, 30 ko, rendue en 1,4 à 3 s.
 */

import { SCL_MASQUEES } from "./change-diff.ts";

export const PC_API = "https://planetarycomputer.microsoft.com/api";
/**
 * Le zoom le plus large que sert la mosaïque publique : mesuré le 16 décembre 2026, le zoom 8 est
 * refusé (« Zoom level 8 is below the minimum zoom level 9 configured for collection
 * sentinel-2-l2a »). Plus large, seule la clé Copernicus sert Sentinel-2.
 */
export const ZOOM_MIN_PUBLIC = 9;
/** Les scènes des 20 derniers jours : Sentinel-2 repasse tous les 2 à 5 jours. */
export const FENETRE_JOURS = 20;
/** Au-delà de 30 % de nuages, la scène cache plus qu'elle ne montre. */
export const NUAGES_MAX = 30;

const JOUR_MS = 24 * 60 * 60 * 1000;

/** La fenêtre de dates STAC, des 20 derniers jours jusqu'à maintenant. */
export function fenetre(maintenant: number): string {
  const debut = new Date(maintenant - FENETRE_JOURS * JOUR_MS).toISOString();
  return `${debut.replace(/\.\d{3}Z$/, "Z")}/${new Date(maintenant).toISOString().replace(/\.\d{3}Z$/, "Z")}`;
}

/** La recherche à enregistrer pour la mosaïque : la scène la plus récente dessus. */
export function corpsMosaique(maintenant: number): Record<string, unknown> {
  return {
    collections: ["sentinel-2-l2a"],
    datetime: fenetre(maintenant),
    "filter-lang": "cql2-json",
    filter: { op: "<=", args: [{ property: "eo:cloud_cover" }, NUAGES_MAX] },
    sortby: [{ field: "datetime", direction: "desc" }],
  };
}

/** La recherche de la scène la plus récente qui couvre un point. */
export function corpsScene(lat: number, lon: number, maintenant: number): Record<string, unknown> {
  return {
    collections: ["sentinel-2-l2a"],
    intersects: { type: "Point", coordinates: [lon, lat] },
    datetime: fenetre(maintenant),
    query: { "eo:cloud_cover": { lte: NUAGES_MAX } },
    sortby: [{ field: "datetime", direction: "desc" }],
    limit: 1,
    fields: {
      include: ["properties.datetime", "properties.eo:cloud_cover", "properties.platform"],
      exclude: ["assets", "links", "geometry", "bbox"],
    },
  };
}

export type Scene = { prise: string; nuages: number | null; satellite: string | null };

/** Les propriétés STAC d'une scène, lues ; null si sa date est illisible. */
function sceneDesProprietes(p: Record<string, unknown> | undefined): Scene | null {
  const t = typeof p?.datetime === "string" ? Date.parse(p.datetime) : NaN;
  if (!Number.isFinite(t)) return null;
  const nuages = Number(p?.["eo:cloud_cover"]);
  return {
    prise: new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z"),
    nuages: Number.isFinite(nuages) ? nuages : null,
    // « sentinel-2b » → « Sentinel-2B ».
    satellite:
      typeof p?.platform === "string" && /^sentinel-/i.test(p.platform)
        ? `Sentinel-${p.platform.slice(9).toUpperCase()}`
        : null,
  };
}

/** La scène d'une réponse STAC ; null s'il n'y en a pas, ou si sa date est illisible. */
export function sceneDe(reponse: unknown): Scene | null {
  const f = (reponse as { features?: { properties?: Record<string, unknown> }[] } | null)
    ?.features?.[0];
  return sceneDesProprietes(f?.properties);
}

/** L'adresse d'une tuile de la mosaïque enregistrée, en vraies couleurs, en JPEG. */
export function urlTuile(
  idRecherche: string,
  z: number,
  x: number,
  y: number,
  api = PC_API,
): string {
  return (
    `${api}/data/v1/mosaic/${encodeURIComponent(idRecherche)}/tiles/WebMercatorQuad/${z}/${x}/${y}@1x` +
    "?collection=sentinel-2-l2a&assets=visual&asset_bidx=visual%7C1%2C2%2C3&nodata=0&format=jpg"
  );
}

/*
 * Le comparateur avant/après : deux passages Sentinel-2 du même cadre, chacun une vraie scène
 * datée (jamais un composite sans date), la moins nuageuse de sa fenêtre.
 */

/** Côté de l'image d'un passage, en pixels. */
export const PX_PAIRE = 640;
/** Le passage ancien est pris dans une fenêtre de 20 jours qui finit 45 jours avant maintenant. */
export const ECART_JOURS = 45;
const RAYON_TERRE = 6378137;

export type Cadre = {
  /** L'emprise en mètres Web Mercator (EPSG:3857) : ouest, sud, est, nord. */
  bbox: [number, number, number, number];
  /** Ses quatre coins en longitude, latitude (sud-ouest, sud-est, nord-est, nord-ouest). */
  coins: [number, number][];
  /** Mètres au sol par pixel. */
  mpp: number;
};

/**
 * Le cadre carré centré sur un site : rayon borné à 2–8 km (6 à 25 m par pixel). En Web Mercator
 * le mètre s'étire de 1/cos(latitude) : le cadre est agrandi d'autant, pour que le rayon soit vrai
 * au sol à toutes les latitudes, pas seulement à l'équateur.
 */
export function cadrePaire(lat: number, lon: number, rayonKm: number): Cadre {
  const rSol = Math.min(Math.max(rayonKm, 2), 8) * 1000;
  const r = rSol / Math.cos((lat * Math.PI) / 180);
  const cx = ((lon * Math.PI) / 180) * RAYON_TERRE;
  const cy = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * RAYON_TERRE;
  const bbox: Cadre["bbox"] = [cx - r, cy - r, cx + r, cy + r];
  const ll = (x: number, y: number): [number, number] => [
    ((x / RAYON_TERRE) * 180) / Math.PI,
    ((2 * Math.atan(Math.exp(y / RAYON_TERRE)) - Math.PI / 2) * 180) / Math.PI,
  ];
  return {
    bbox,
    coins: [ll(bbox[0], bbox[1]), ll(bbox[2], bbox[1]), ll(bbox[2], bbox[3]), ll(bbox[0], bbox[3])],
    mpp: Math.round((2 * rSol) / PX_PAIRE),
  };
}

/** Les deux fenêtres de dates, en millisecondes : le passage récent et le passage ancien. */
export function fenetresPaire(maintenant: number): {
  recent: [number, number];
  ancien: [number, number];
} {
  const finAncien = maintenant - ECART_JOURS * JOUR_MS;
  return {
    recent: [maintenant - FENETRE_JOURS * JOUR_MS, maintenant],
    ancien: [finAncien - FENETRE_JOURS * JOUR_MS, finAncien],
  };
}

const isoS = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * L'écart entre les deux passages comparés. « suivant » : le dernier passage clair et le précédent,
 * à quelques jours ; la saison n'a presque pas bougé, une fosse neuve si (c'est ce que suit la
 * surveillance). « 45j » : le récent contre une fenêtre finissant 45 jours avant, pour l'analyste ;
 * la saison s'y mêle (mesuré à Komé : 19 % de « changement » de fin octobre à mi-décembre).
 */
export type Ecart = "suivant" | "45j";
/** Le passage précédent : au moins 4 jours avant le récent, au plus 30 jours. */
export const ECART_MIN_JOURS = 4;
export const RECUL_MAX_JOURS = 30;

/** La fenêtre où chercher le passage précédent d'un passage pris à `prise`. */
export function fenetrePrecedente(prise: string): [number, number] {
  const t = Date.parse(prise);
  return [t - RECUL_MAX_JOURS * JOUR_MS, t - ECART_MIN_JOURS * JOUR_MS];
}

/**
 * La recherche des scènes qui touchent le cadre dans une fenêtre : les moins nuageuses d'abord, ou
 * les plus récentes d'abord (« date »), à `nuagesMax` % de nuages au plus si on le donne.
 */
export function corpsPassages(
  coins: [number, number][],
  [debut, fin]: [number, number],
  tri: "nuages" | "date" = "nuages",
  nuagesMax?: number,
): Record<string, unknown> {
  return {
    collections: ["sentinel-2-l2a"],
    intersects: { type: "Polygon", coordinates: [[...coins, coins[0]]] },
    datetime: `${isoS(debut)}/${isoS(fin)}`,
    ...(nuagesMax == null ? {} : { query: { "eo:cloud_cover": { lte: nuagesMax } } }),
    sortby: [
      tri === "date"
        ? { field: "datetime", direction: "desc" }
        : { field: "eo:cloud_cover", direction: "asc" },
    ],
    limit: 100,
    fields: {
      include: [
        "id",
        "geometry",
        "properties.datetime",
        "properties.eo:cloud_cover",
        "properties.platform",
      ],
      exclude: ["assets", "links", "bbox"],
    },
  };
}

type Anneau = [number, number][];

/** Un point dans un anneau, par un rayon horizontal ; un point pile sur le bord peut tomber d'un côté ou de l'autre. */
function dansAnneau([x, y]: [number, number], anneau: Anneau): boolean {
  let dedans = false;
  for (let i = 0, j = anneau.length - 1; i < anneau.length; j = i++) {
    const [xi, yi] = anneau[i]!;
    const [xj, yj] = anneau[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

/** Un point dans l'emprise d'une scène (Polygon ou MultiPolygon GeoJSON, trous compris). */
export function contient(geometrie: unknown, point: [number, number]): boolean {
  const g = geometrie as { type?: unknown; coordinates?: unknown } | null;
  const polygones =
    g?.type === "Polygon"
      ? [g.coordinates as Anneau[]]
      : g?.type === "MultiPolygon"
        ? (g.coordinates as Anneau[][])
        : [];
  return polygones.some(
    (anneaux) =>
      Array.isArray(anneaux) &&
      anneaux.length > 0 &&
      dansAnneau(point, anneaux[0]!) &&
      !anneaux.slice(1).some((trou) => dansAnneau(point, trou)),
  );
}

/*
 * Les bandes brutes des scènes L2A sont des comptes : réflectance = compte × 0,0001 − 0,1 (les
 * « raster:bands » de chaque scène, scale 0.0001 et offset −0.1 ; depuis la version de traitement
 * 04.00 du 25 janvier 2022, toutes les scènes portent ce décalage de 1000). L'image « visual » (TCI)
 * que l'ESA publie en vraies couleurs, elle, s'arrête à 0,25 de réflectance (mesuré sur la scène de
 * Komé du 15 décembre 2026 : TCI ≈ 0,1007 × compte − 96,6). Le sable clair la dépasse : mesuré le
 * 16 décembre 2026, 100 % des pixels saturés à Kouri Bougoudi (rouge médian 0,485), 97 % à
 * Escondida, 85 % à Tasiast, 22 % à Essakane, 0,5 % à Komé. Deux images blanches ne diffèrent en
 * rien : la détection était aveugle au désert. On compare donc les bandes elles-mêmes, de 0 à 0,65 de
 * réflectance (le 99,9e centile du rouge à Escondida, le plus clair des sites mesurés).
 */
/** La réflectance que l'image d'analyse rend en 255 (0 en 0). */
export const REFLECTANCE_MAX = 0.65;
const COMPTE = (r: number) => Math.round(r * 10000 + 1000);

/**
 * L'image d'ANALYSE d'un passage sur le cadre : rouge, vert, bleu (B04, B03, B02) en réflectance
 * linéaire de 0 à REFLECTANCE_MAX, transparente hors de la scène. Ni saturée au désert, ni retouchée :
 * le seuil de différence y est une réflectance (change-diff.ts, SEUIL_REFLECTANCE).
 */
export function urlReflectance(id: string, bbox: Cadre["bbox"], api = PC_API): string {
  return (
    `${api}/data/v1/item/bbox/${bbox.join(",")}/${PX_PAIRE}x${PX_PAIRE}.png` +
    `?collection=sentinel-2-l2a&item=${encodeURIComponent(id)}` +
    `&assets=B04&assets=B03&assets=B02&rescale=${COMPTE(0)},${COMPTE(REFLECTANCE_MAX)}` +
    "&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0"
  );
}

/**
 * L'étirement d'affichage commun aux images d'une paire : du 1er au 99e centile des trois canaux,
 * sur les pixels nets (couverts, ni nuage, ni ombre, ni neige) de toutes les images, pour que
 * l'avant et l'après se voient avec la même échelle. Trop peu de pixels nets, ou une plage trop
 * étroite : de 0 à 0,25 de réflectance, l'échelle de l'image « visual » de l'ESA.
 */
export function etirementCommun(images: { rgba: Uint8ClampedArray; scl?: Uint8ClampedArray }[]): {
  bas: number;
  haut: number;
} {
  const histo = new Float64Array(256);
  let n = 0;
  for (const { rgba, scl } of images) {
    for (let i = 0; i < rgba.length / 4; i++) {
      if (rgba[i * 4 + 3] === 0) continue;
      if (scl && (scl[i * 4 + 3] === 0 || CLASSES_MASQUEES.has(scl[i * 4]!))) continue;
      for (let k = 0; k < 3; k++) histo[rgba[i * 4 + k]!]++;
      n += 3;
    }
  }
  const defaut = { bas: 0, haut: Math.round((0.25 / REFLECTANCE_MAX) * 255) };
  if (n < 3000) return defaut;
  const centile = (q: number) => {
    let cumul = 0;
    for (let v = 0; v < 256; v++) {
      cumul += histo[v]!;
      if (cumul >= q * n) return v;
    }
    return 255;
  };
  const bas = centile(0.01);
  const haut = centile(0.99);
  return haut - bas < 10 ? defaut : { bas, haut };
}

/** L'image étirée pour l'œil : [bas, haut] ramené sur [0, 255], la transparence gardée. */
export function etirer(
  img: { largeur: number; hauteur: number; rgba: Uint8ClampedArray },
  { bas, haut }: { bas: number; haut: number },
): { largeur: number; hauteur: number; rgba: Uint8ClampedArray } {
  const rgba = new Uint8ClampedArray(img.rgba.length);
  const k = 255 / (haut - bas);
  for (let i = 0; i < img.rgba.length; i += 4) {
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round((img.rgba[i + c]! - bas) * k);
    rgba[i + 3] = img.rgba[i + 3]!;
  }
  return { largeur: img.largeur, hauteur: img.hauteur, rgba };
}

/*
 * Un PASSAGE est l'ensemble des scènes d'un même satellite le même jour : un site à la jonction de
 * deux tuiles Sentinel-2 n'est couvert que par leur réunion. Mesuré le 16 décembre 2026 : au
 * Tibesti, à Essakane, au Super Pit et à Bingham Canyon, aucune scène seule ne couvrait le cadre
 * (9 à 20 points sur 25), leur réunion du même jour, si (25 sur 25). Exiger une scène entière
 * laissait ces sites sans aucune comparaison.
 */

/** Plafond de nuages d'une SCÈNE pour la retenir : il vaut pour toute la tuile de 110 km, pas
 * pour le site ; les nuages du site se lisent pixel par pixel dans la classification (SCL). */
export const NUAGES_SCENE_MAX = 50;
/** Part du cadre qui doit être nette (ni nuage, ni ombre, ni neige) pour comparer un passage. */
export const PART_NETTE_MIN = 0.7;
/** Les classes de la classification de scène (SCL) qu'on ne compare pas : voir change-diff.ts. */
export const CLASSES_MASQUEES = SCL_MASQUEES;

export type SceneCadre = Scene & { id: string; geometry: unknown };
export type PassageCadre = {
  /** Le jour (UTC) et le satellite du passage. */
  jour: string;
  satellite: string | null;
  /** La prise la plus tôt de ses scènes (elles sont prises à la même minute, ou presque). */
  prise: string;
  /** Les nuages de sa scène la plus nuageuse (pour toute la tuile, pas le site). */
  nuages: number | null;
  /** Ses scènes, de celle qui couvre le plus du cadre à celle qui en couvre le moins. */
  scenes: SceneCadre[];
};

/** 25 points répartis sur le cadre, bords compris : ce qu'une scène doit couvrir. */
export function grilleDuCadre(coins: [number, number][]): [number, number][] {
  const [o, s] = coins[0]!;
  const [e, n] = coins[2]!;
  const points: [number, number][] = [];
  for (let i = 0; i <= 4; i++) {
    for (let k = 0; k <= 4; k++) points.push([o + ((e - o) * k) / 4, s + ((n - s) * i) / 4]);
  }
  return points;
}

/**
 * Les passages d'une réponse STAC qui couvrent TOUT le cadre par la réunion de leurs scènes, du plus
 * récent au plus ancien. Les scènes sans identifiant ou sans date lisible sont écartées.
 */
export function passagesDuCadre(reponse: unknown, coins: [number, number][]): PassageCadre[] {
  const features = (reponse as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const grille = grilleDuCadre(coins);
  const groupes = new Map<string, SceneCadre[]>();
  for (const f of features as {
    id?: unknown;
    geometry?: unknown;
    properties?: Record<string, unknown>;
  }[]) {
    const scene = sceneDesProprietes(f?.properties);
    if (!scene || typeof f.id !== "string" || !f.id) continue;
    const cle = `${scene.prise.slice(0, 10)}|${scene.satellite ?? ""}`;
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle)!.push({ ...scene, id: f.id, geometry: f.geometry });
  }
  const passages: PassageCadre[] = [];
  for (const scenes of groupes.values()) {
    const couvre = (sc: SceneCadre) => grille.filter((p) => contient(sc.geometry, p)).length;
    if (!grille.every((p) => scenes.some((sc) => contient(sc.geometry, p)))) continue;
    const triees = [...scenes].sort((a, b) => couvre(b) - couvre(a));
    const nuages = scenes.map((sc) => sc.nuages).filter((v): v is number => v != null);
    passages.push({
      jour: triees[0]!.prise.slice(0, 10),
      satellite: triees[0]!.satellite,
      prise: scenes.map((sc) => sc.prise).sort()[0]!,
      nuages: nuages.length ? Math.max(...nuages) : null,
      scenes: triees,
    });
  }
  return passages.sort((a, b) => Date.parse(b.prise) - Date.parse(a.prise));
}

/** La part nette d'une classification de scène rendue (classe en gris, alpha 0 sans donnée). */
export function partNette(scl: Uint8ClampedArray | Uint8Array): number {
  let nets = 0;
  const n = scl.length / 4;
  for (let i = 0; i < n; i++) {
    if (scl[i * 4 + 3] !== 0 && !CLASSES_MASQUEES.has(scl[i * 4]!)) nets++;
  }
  return n ? nets / n : 0;
}

/** La classification de scène (SCL, 20 m) d'une scène sur le cadre, classes brutes, sans lissage. */
export function urlScl(id: string, bbox: Cadre["bbox"], api = PC_API): string {
  return (
    `${api}/data/v1/item/bbox/${bbox.join(",")}/${PX_PAIRE}x${PX_PAIRE}.png` +
    `?collection=sentinel-2-l2a&item=${encodeURIComponent(id)}` +
    "&assets=SCL&asset_bidx=SCL%7C1&nodata=0&resampling=nearest" +
    "&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857"
  );
}

/**
 * Le NDVI d'un passage sur le cadre, en réflectances : (B08 − B04) / (B08 + B04 − 2000) en comptes,
 * le décalage de 1000 de chaque bande retiré du dénominateur (il s'annule au numérateur). Sans ce
 * retrait, le NDVI était tiré vers zéro : 0,54 au lieu de 0,78 pour un couvert vert (rouge 0,05,
 * proche infrarouge 0,40), 0,18 au lieu de 0,30 pour une savane sèche. Rendu en gris de −1 (noir) à
 * +1 (blanc), transparent hors de la scène. Il sépare la végétation du sol nu (change-diff.ts).
 */
export function urlNdvi(id: string, bbox: Cadre["bbox"], api = PC_API): string {
  return (
    `${api}/data/v1/item/bbox/${bbox.join(",")}/${PX_PAIRE}x${PX_PAIRE}.png` +
    `?collection=sentinel-2-l2a&item=${encodeURIComponent(id)}` +
    "&assets=B08&assets=B04&asset_as_band=true" +
    `&expression=${encodeURIComponent("(B08-B04)/(B08+B04-2000)")}` +
    "&rescale=-1,1&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0"
  );
}
