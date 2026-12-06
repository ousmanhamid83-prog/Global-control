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
