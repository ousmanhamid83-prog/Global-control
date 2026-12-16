/**
 * CE QUE MONTRE LA CARTE, dit par les tuiles elles-mêmes. Chaque tuile que sert le poste porte sa
 * source (en-tête X-AfriControl-Tile : « GEO », « VIIRS-NOAA20 », « ESRI »…) et l'heure de sa prise
 * (X-AfriControl-Sat). Avant, le crédit de la carte se déduisait du seul zoom : il pouvait annoncer
 * une image que la carte n'affichait pas, et ne datait jamais l'archive.
 */

export type Provenance = { via: string; prise: string };

/**
 * La prise de l'archive au centre de la carte (métadonnées Esri) : sa date, sa résolution, son
 * fournisseur. Sans date quand Esri n'en publie pas (sa mosaïque Earthstar de 15 m, aux zooms
 * larges, mêle des années de prises).
 */
export type DateArchive = { date: string | null; res: number | null; fournisseur: string | null };

/** Ce qu'on sait de la date de l'archive au centre : lue, en cours de lecture, ou inconnue. */
export type ArchiveAuCentre = DateArchive | "lecture" | null;

/**
 * Le zoom jusqu'où l'archive Esri a une image partout où on l'a mesurée. Au-delà, elle a des trous :
 * mesuré le 16 décembre 2026 sur les tuiles du poste, rien aux zooms 18 et 19 à Abéché,
 * Faya-Largeau, Komé, Mongo, Moundou, Zouar et au-dessus du golfe Persique, le zoom 17 partout ;
 * N'Djamena et Niamey ont le 19. La carte pose donc sous le visible la même imagerie plafonnée à ce
 * zoom, qu'elle agrandit : là où la tuile fine est vide, c'est elle qu'on voit. Avant, la vue
 * « ident » (zoom 19), celle qu'ouvre chaque capture, était vide sur presque tout le Tchad.
 */
export const ZOOM_SOUS_ARCHIVE = 17;

const SANS_IMAGE = /^(EMPTY|INJOIGNABLE)$/;
const sansImage = (p: Provenance | undefined) => !p || SANS_IMAGE.test(p.via.replace(/^HIT:/, ""));

/**
 * La tuile du visible dont l'image se voit vraiment en (z, x, y) : elle-même ; ou, quand elle est
 * vide ou pas encore reçue au-delà du zoom 17, son ancêtre du zoom 17, que la carte agrandit
 * dessous, s'il a une image. Le crédit et le pas au sol se lisent sur celle-là.
 */
export function tuileMontree(
  z: number,
  x: number,
  y: number,
  lire: (cle: string) => Provenance | undefined,
): { z: number; x: number; y: number; p: Provenance | undefined } {
  const p = lire(`vis/${z}/${x}/${y}`);
  if (z <= ZOOM_SOUS_ARCHIVE || !sansImage(p)) return { z, x, y, p };
  const f = 2 ** (z - ZOOM_SOUS_ARCHIVE);
  const [xm, ym] = [Math.floor(x / f), Math.floor(y / f)];
  const pm = lire(`vis/${ZOOM_SOUS_ARCHIVE}/${xm}/${ym}`);
  return sansImage(pm) ? { z, x, y, p } : { z: ZOOM_SOUS_ARCHIVE, x: xm, y: ym, p: pm };
}

/** La clé d'une tuile, sans le seau de fraîcheur : « couche/z/x/y ». */
export function cleProvenance(url: string): string | null {
  const q = url.split("?")[1];
  if (!q) return null;
  const p = new URLSearchParams(q);
  const [l, z, x, y] = ["l", "z", "x", "y"].map((k) => p.get(k));
  if (!l || !z || !x || !y) return null;
  return `${l}/${z}/${x}/${y}`;
}

const MOIS = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];

/** « 5 déc. » */
function jourCourt(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MOIS[d.getUTCMonth()]}`;
}

/** « 13 h 20 » (UTC) */
function hm(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCHours()} h ${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** « 5 déc. 13 h 20 UTC » */
export function heureUtc(ms: number): string {
  return `${jourCourt(ms)} ${hm(ms)} UTC`;
}

/** « 12 janv. 2024 » */
export function dateJour(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${MOIS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** « il y a 9 h 50 », « il y a 3 jours », « il y a 1 an et 10 mois » */
export function ageLibelle(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 10) return `il y a ${h} h ${String(min % 60).padStart(2, "0")}`;
  if (h < 48) return `il y a ${h} h`;
  const j = Math.floor(h / 24);
  if (j < 60) return `il y a ${j} jours`;
  const mois = Math.floor(j / 30.44);
  if (mois < 24) return `il y a ${mois} mois`;
  const ans = Math.floor(mois / 12);
  const reste = mois % 12;
  return `il y a ${ans} ans${reste ? ` et ${reste} mois` : ""}`;
}

const NOMS: Record<string, string> = {
  GEO: "géostationnaire",
  "VIIRS-NOAA20": "VIIRS NOAA-20",
  "VIIRS-NOAA21": "VIIRS NOAA-21",
  "MODIS-AQUA": "MODIS Aqua",
  ESRI: "archive Esri",
  CLARITY: "archive Esri Clarity",
  S2PUB: "Sentinel-2",
  S2LIVE: "Sentinel-2 Copernicus, mosaïque la moins nuageuse des 20 derniers jours",
  S2LOCAL: "mosaïque Sentinel-2 locale, hors ligne, non datée",
};

/** Les satellites polaires : l'heure de leur passage est estimée (image-du-jour), pas lue. */
const POLAIRE = /^(VIIRS|MODIS)/;
const DIX_MIN = 10 * 60_000;

/**
 * L'heure d'un passage polaire, estimée à 13 h 30 solaires à la longitude de la tuile : un lieu
 * vu au bord de la fauchée (3 000 km) l'est jusqu'à une heure plus tôt ou plus tard. Dite à
 * dix minutes près, « vers », avec sa marge.
 */
function passages(t: number[], maintenant: number): string {
  const recent = Math.round(Math.max(...t) / DIX_MIN) * DIX_MIN;
  const ancien = Math.round(Math.min(...t) / DIX_MIN) * DIX_MIN;
  const age = `${ageLibelle(maintenant - recent).replace("il y a ", "il y a environ ")}`;
  if (recent === ancien)
    return `passage du ${jourCourt(recent)} vers ${hm(recent)} UTC ±1 h (${age})`;
  const quand =
    jourCourt(ancien) === jourCourt(recent)
      ? `du ${jourCourt(recent)} vers ${hm(ancien)} à ${hm(recent)} UTC`
      : `du ${heureUtc(ancien)} au ${heureUtc(recent)}`;
  return `passages ${quand} ±1 h (le dernier ${age})`;
}

/**
 * Le résumé de ce que montrent les tuiles à l'écran : chaque source, sa part, et l'heure de sa
 * prise. L'archive est datée par ses métadonnées au centre ; sans elles, elle le dit.
 */
export function resumeImagerie(
  provs: readonly Provenance[],
  maintenant: number,
  archive: ArchiveAuCentre,
): string {
  const groupes = new Map<string, number[]>();
  const comptes = new Map<string, number>();
  for (const p of provs) {
    const via = p.via.replace(/^HIT:/, "");
    comptes.set(via, (comptes.get(via) ?? 0) + 1);
    const t = Date.parse(p.prise);
    if (!groupes.has(via)) groupes.set(via, []);
    if (Number.isFinite(t)) groupes.get(via)!.push(t);
  }
  if (comptes.size === 0) return "";
  const plusieurs = comptes.size > 1;
  const parts = [...comptes.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([via, n]) => {
      const part = plusieurs ? ` (${n} tuile${n > 1 ? "s" : ""})` : "";
      if (via === "EMPTY") return `sans image${part}`;
      if (via === "INJOIGNABLE") return `source injoignable${part}`;
      const nom = NOMS[via] ?? via;
      if (via === "ESRI" || via === "CLARITY") {
        if (archive === "lecture") return `${nom}, date de prise en lecture${part}`;
        if (!archive) return `${nom}, date de prise inconnue${part}`;
        const res = archive.res ? `, ${String(archive.res).replace(".", ",")} m` : "";
        if (!archive.date) {
          const qui = archive.fournisseur ? ` (${archive.fournisseur}${res})` : "";
          return `${nom}${qui}, date de prise non publiée par Esri${part}`;
        }
        const quand = ageLibelle(maintenant - Date.parse(`${archive.date}T00:00:00Z`));
        return `${nom} prise le ${dateJour(archive.date)} au centre (${quand}${res})${part}`;
      }
      const t = groupes.get(via) ?? [];
      // Ces deux-là disent leur date dans leur nom (une fenêtre, ou aucune).
      if (via === "S2LIVE" || via === "S2LOCAL") return `${nom}${part}`;
      if (!t.length) return `${nom}, sans date${part}`;
      if (POLAIRE.test(via)) return `${nom}, ${passages(t, maintenant)}${part}`;
      const recent = Math.max(...t);
      const ancien = Math.min(...t);
      const memeJour = jourCourt(ancien) === jourCourt(recent);
      const quand =
        recent - ancien <= 30 * 60_000
          ? `prise le ${heureUtc(recent)}`
          : memeJour
            ? `prises le ${jourCourt(recent)} de ${hm(ancien)} à ${hm(recent)} UTC`
            : `prises du ${heureUtc(ancien)} au ${heureUtc(recent)}`;
      return `${nom}, ${quand} (${ageLibelle(maintenant - recent)})${part}`;
    });
  return `Image à l'écran : ${parts.join(" · ")}`;
}

/**
 * La résolution native des sources du visible, en mètres : une tuile agrandie ne montre jamais
 * mieux. Géostationnaire : 1 km au nadir (Meteosat MTG, GOES GeoColor) ; VIIRS : 375 m (bandes I) ;
 * MODIS : 250 m. L'archive : la résolution que ses métadonnées donnent au centre (SRC_RES).
 */
const NATIF_VIS_M: Record<string, number> = {
  GEO: 1000,
  "VIIRS-NOAA20": 375,
  "VIIRS-NOAA21": 375,
  "MODIS-AQUA": 250,
  S2PUB: 10,
  S2LIVE: 10,
  S2LOCAL: 10,
};

/**
 * Le pas au sol réellement montré par la tuile du centre : le plus grossier du pas de la tuile et
 * de la résolution native de sa source. Tuile pas encore reçue : aux zooms de l'image du jour,
 * le kilomètre du géostationnaire (le pire cas) ; aux zooms de l'archive, le pas de la tuile.
 * Sans image (tuile vide, source injoignable) : aucun pas, l'infini — pas de pixel sur rien.
 */
export function pasAuSol(
  via: string | undefined,
  tuileM: number,
  archiveDuJour: boolean,
  resolutionArchive: number | null,
): number {
  const v = via?.replace(/^HIT:/, "");
  if (v === "EMPTY" || v === "INJOIGNABLE") return Infinity;
  const natif =
    v === "ESRI" || v === "CLARITY"
      ? (resolutionArchive ?? 0)
      : v
        ? (NATIF_VIS_M[v] ?? 0)
        : archiveDuJour
          ? 1000
          : 0;
  return Math.max(tuileM, natif);
}

/**
 * L'âge en minutes de l'image d'une tuile, d'après sa prise ; null si elle n'a pas d'image datée à
 * l'heure près (vide, injoignable, archive). C'est ce que lit la règle « Photo ≤ 60 min ».
 */
export function ageImageMin(p: Provenance | null | undefined, maintenant: number): number | null {
  if (!p) return null;
  const via = p.via.replace(/^HIT:/, "");
  if (via === "EMPTY" || via === "INJOIGNABLE" || via === "ESRI" || via === "CLARITY") return null;
  const t = Date.parse(p.prise);
  return Number.isFinite(t) ? Math.max(0, Math.round((maintenant - t) / 60_000)) : null;
}
