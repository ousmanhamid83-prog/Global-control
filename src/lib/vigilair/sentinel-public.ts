/**
 * Sentinel-2 à 10 m SANS CLÉ : ce qu'il faut demander à l'API publique de Microsoft Planetary
 * Computer, et lire de ses réponses (fonctions pures, sentinel-public.server.ts les appelle).
 *
 * Une mosaïque des scènes Sentinel-2 L2A des 20 derniers jours, à moins de 30 % de nuages, la plus
 * récente dessus ; et, pour chaque tuile, la date de la scène qui couvre son centre (recherche STAC).
 * Mesuré le 16 décembre 2026 : N'Djamena, scène Sentinel-2B du 13 décembre 9 h 23 UTC, 0,003 % de
 * nuages ; une tuile du zoom 13 en JPEG, 30 ko, rendue en 1,4 à 3 s.
 */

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
/** Un passage du suivi a au plus 10 % de nuages : on compare deux images claires. */
export const NUAGES_SUIVI = 10;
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
    limit: 20,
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

export type Passage = Scene & { id: string; couvreTout: boolean };

/**
 * Le meilleur passage d'une réponse STAC pour un cadre : d'abord une scène qui le couvre en entier
 * (un cadre à cheval sur deux tuiles Sentinel-2 n'est souvent couvert que par l'une), puis la
 * moins nuageuse, puis la plus récente. null s'il n'y a aucune scène lisible.
 */
export function meilleurPassage(reponse: unknown, coins: [number, number][]): Passage | null {
  const passages = passagesDe(reponse, coins);
  passages.sort(
    (a, b) =>
      Number(b.couvreTout) - Number(a.couvreTout) ||
      (a.nuages ?? 100) - (b.nuages ?? 100) ||
      Date.parse(b.prise) - Date.parse(a.prise),
  );
  return passages[0] ?? null;
}

/**
 * Le passage le plus récent qui couvre TOUT le cadre ; null s'il n'y en a pas. Pour le suivi, un
 * cadre couvert à moitié ne se compare pas : la moitié sans image ne dirait rien.
 */
export function passageRecent(reponse: unknown, coins: [number, number][]): Passage | null {
  return (
    passagesDe(reponse, coins)
      .filter((p) => p.couvreTout)
      .sort((a, b) => Date.parse(b.prise) - Date.parse(a.prise))[0] ?? null
  );
}

/** Les passages lisibles d'une réponse STAC (identifiant et date), avec leur couverture du cadre. */
function passagesDe(reponse: unknown, coins: [number, number][]): Passage[] {
  const features = (reponse as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const passages: Passage[] = [];
  for (const f of features as {
    id?: unknown;
    geometry?: unknown;
    properties?: Record<string, unknown>;
  }[]) {
    const scene = sceneDesProprietes(f?.properties);
    if (!scene || typeof f.id !== "string" || !f.id) continue;
    passages.push({ ...scene, id: f.id, couvreTout: coins.every((c) => contient(f.geometry, c)) });
  }
  return passages;
}

/** L'image PNG d'un passage sur le cadre, en vraies couleurs, transparente hors de la scène. */
export function urlPassage(id: string, bbox: Cadre["bbox"], api = PC_API): string {
  return (
    `${api}/data/v1/item/bbox/${bbox.join(",")}/${PX_PAIRE}x${PX_PAIRE}.png` +
    `?collection=sentinel-2-l2a&item=${encodeURIComponent(id)}` +
    "&assets=visual&asset_bidx=visual%7C1%2C2%2C3&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0"
  );
}

/**
 * Le NDVI d'un passage sur le cadre : (B08 − B04) / (B08 + B04), rendu en gris de −1 (noir) à +1
 * (blanc), transparent hors de la scène. Il sépare la végétation du sol nu (change-diff.ts).
 */
export function urlNdvi(id: string, bbox: Cadre["bbox"], api = PC_API): string {
  return (
    `${api}/data/v1/item/bbox/${bbox.join(",")}/${PX_PAIRE}x${PX_PAIRE}.png` +
    `?collection=sentinel-2-l2a&item=${encodeURIComponent(id)}` +
    "&assets=B08&assets=B04&asset_as_band=true" +
    `&expression=${encodeURIComponent("(B08-B04)/(B08+B04)")}` +
    "&rescale=-1,1&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0"
  );
}

/** Ce que l'écran dit d'un passage : le satellite, l'heure de prise et les nuages de la scène. */
export function detailPassage(p: Scene): string {
  const quand = `${p.prise.slice(0, 10)} ${p.prise.slice(11, 16)} UTC`;
  // Sous 0,1 %, « 0 % » mentirait : la scène a quelques nuages, trop peu pour un chiffre.
  const nuages =
    p.nuages == null
      ? ""
      : p.nuages > 0 && p.nuages < 0.1
        ? " · nuages < 0,1 % sur la scène"
        : ` · nuages ${p.nuages.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % sur la scène`;
  return `${p.satellite ?? "Sentinel-2"} · prise le ${quand}${nuages}`;
}
