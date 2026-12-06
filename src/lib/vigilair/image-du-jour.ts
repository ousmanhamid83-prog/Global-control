/**
 * L'image du JOUR des satellites polaires (VIIRS de NOAA-20 et de NOAA-21, MODIS d'Aqua), par la
 * NASA (GIBS) : 250 à 375 m, partout sur Terre, de jour, un passage par jour vers 13 h 30 à l'heure
 * solaire du lieu. C'est la seule imagerie gratuite de moins de 24 h qui couvre tous les continents
 * à cette finesse ; le géostationnaire (10 min) est plus frais mais à 1 ou 2 km, et ne voit pas
 * les pôles.
 *
 * GIBS date ses tuiles du jour solaire LOCAL. Mesuré le 5 décembre 2026 à 22 h 20 UTC : Honolulu
 * (157,8° O) n'avait encore rien pour le 5, son passage du 5 tombant le 6 vers 0 h UTC, et avait
 * le 4 ; Paris, New York, Tokyo, Sydney et N'Djamena avaient le 5. L'heure du passage s'en déduit
 * à la longitude, à une heure près (le bord de la fauchée).
 */

/** Heure solaire locale du passage de jour (nœud ascendant), en heures. */
export const PASSAGE_HEURE_SOLAIRE = 13.5;

/** Délai de mise en ligne d'un passage par la NASA (temps quasi réel) : on ne le demande pas avant. */
export const DELAI_MISE_EN_LIGNE_H = 2;

/**
 * Les satellites, du premier essayé au dernier. Terra (MODIS) ne répondait plus le 5 décembre
 * 2026 (404 sur trois jours) ; Suomi-NPP ne servait plus que le 2 novembre : écartés.
 */
export const POLAIRES = [
  {
    couche: "VIIRS_NOAA20_CorrectedReflectance_TrueColor",
    via: "VIIRS-NOAA20",
    nom: "VIIRS NOAA-20",
  },
  {
    couche: "VIIRS_NOAA21_CorrectedReflectance_TrueColor",
    via: "VIIRS-NOAA21",
    nom: "VIIRS NOAA-21",
  },
  { couche: "MODIS_Aqua_CorrectedReflectance_TrueColor", via: "MODIS-AQUA", nom: "MODIS Aqua" },
] as const;

/** Leur niveau le plus fin chez GIBS (GoogleMapsCompatible_Level9, ~300 m par pixel). */
export const ZOOM_MAX_POLAIRE = 9;

const HEURE_MS = 3_600_000;

/** Heure UTC (ms) du passage de jour du jour solaire `date` (AAAA-MM-JJ) à cette longitude. */
export function heurePassage(date: string, lon: number): number {
  return Date.parse(`${date}T00:00:00Z`) + (PASSAGE_HEURE_SOLAIRE - lon / 15) * HEURE_MS;
}

/**
 * Les jours solaires à demander, du plus récent au plus ancien : ceux dont le passage a eu lieu et
 * est en ligne, deux au plus. Le premier a donc au plus 24 h de plus que le délai de mise en ligne.
 */
export function joursPolaires(
  maintenant: number,
  lon: number,
): { date: string; passage: number }[] {
  // L'heure solaire du lieu, pour savoir quel jour il y est.
  const local = new Date(maintenant + (lon / 15) * HEURE_MS);
  const out: { date: string; passage: number }[] = [];
  for (let recul = 0; recul <= 2 && out.length < 2; recul++) {
    const jour = new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - recul),
    );
    const date = jour.toISOString().slice(0, 10);
    const passage = heurePassage(date, lon);
    if (passage <= maintenant - DELAI_MISE_EN_LIGNE_H * HEURE_MS) out.push({ date, passage });
  }
  return out;
}

/**
 * Hauteur du soleil (degrés) à ce lieu et à cet instant, formule de position solaire à quelques
 * dixièmes de degré près, assez pour dire jour ou nuit.
 */
export function hauteurSoleil(lat: number, lon: number, instant: number): number {
  const rad = Math.PI / 180;
  const d = (instant - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ad = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const tsg = 18.697374558 + 24.06570982441908 * d;
  const h = ((tsg * 15 + lon) * rad - ad) % (2 * Math.PI);
  const phi = lat * rad;
  const s = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h);
  return Math.asin(Math.max(-1, Math.min(1, s))) / rad;
}

/**
 * Au-dessous de cette hauteur du soleil, l'image visible de l'heure est sombre ou noire : la carte
 * prend alors le dernier passage de jour, de moins de 24 h. Mesuré le 5 décembre 2026 : Himawari
 * noir sur Tokyo à 7 h locales, et encore trop sombre pour lire le sol à 22 h 40 UTC, le soleil à
 * 10° (avec un seuil à 5°, l'écran radar de Tokyo en était à moitié noir).
 */
export const SOLEIL_MIN_VISIBLE = 15;

/**
 * La tuile que GIBS rend là où il n'a pas de donnée (pas encore de passage, nuit polaire) : un
 * JPEG noir de 1 665 octets, toujours le même (mesuré sur trois couches, trois jours, deux zooms).
 * Au-dessus du seuil de 1 500 octets qui écarte les tuiles vides : il fallait la reconnaître à son
 * empreinte, sinon un carré noir passait pour une image du jour.
 */
export const EMPREINTE_TUILE_VIDE_GIBS =
  "1e66d737e7fa11a9d5a0e02832431ac06f4fa5dda6f4a17f729a3ded152d8eb0";
export const TAILLE_TUILE_VIDE_GIBS = 1665;
