/**
 * L'écran radar du poste, en clair : les pistes reçues dans la portée choisie, de la plus proche à
 * la plus lointaine, avec ce que l'aéronef a réellement émis (altitude, vitesse) et ce qu'on sait
 * de sa position. Il remplace la coupe altitude/distance dessinée, qui plafonnait l'échelle à
 * 8 km : un avion de ligne au FL350 (10,7 km) y était peint à 8 km, sans le dire.
 */
import { haversineKm, headingBetween } from "./geo.ts";
import { totalUncertaintyKm } from "./integrity.ts";
import type { Track } from "./types.ts";

export type LignePortee = {
  id: string;
  indicatif: string;
  /** Distance au sol depuis l'antenne, en km. */
  km: number;
  /** Relèvement depuis l'antenne, en degrés : vrai, ou magnétique si la déclinaison est connue. */
  releve: number;
  magnetique: boolean;
  /** Altitude émise par l'aéronef (m) et son niveau de vol. */
  altM: number;
  fl: string;
  kmh: number;
  /** Ce qui a reçu la piste : l'antenne du poste, le relevé réseau, un rejeu ou un exercice. */
  recu: string;
  /** Ce qu'on sait de la position : émise, calculée, extrapolée, ou son incertitude. */
  position: string;
  /** La piste fait partie d'un raid (au moins trois pistes groupées, raid.ts). */
  raid: boolean;
};

/** « FL350 » ; sous le niveau de la mer, FL000. */
export function niveauVol(altM: number): string {
  return `FL${String(Math.max(0, Math.round(altM / 30.48))).padStart(3, "0")}`;
}

/** La piste dite par sa source : l'antenne du poste d'abord, le relevé réseau sinon. */
function recuPar(t: Track): string {
  if (t.feed === "rejeu") return "rejeu";
  if (t.feed === "exercice" || t.exercice) return "exercice";
  return t.sensors.includes("antenne") ? "antenne" : "réseau";
}

/** Émise (ADS-B), calculée (MLAT), extrapolée (MÉM), ou son rayon s'il compte (≥ 1 km). */
function positionDe(t: Track): string {
  if (t.coast) return `MÉM ${t.coast.silentS} s`;
  const inc = totalUncertaintyKm(t.posRcKm ?? null, null);
  const nature = t.posSource === "mlat" ? "MLAT" : t.posSource === "modes" ? "Mode S" : "ADS-B";
  return inc >= 1 ? `${nature} ±${inc.toFixed(1).replace(".", ",")} km` : nature;
}

/**
 * Les pistes dans la portée, de la plus proche à la plus lointaine. Le relèvement est magnétique
 * si on le demande et si la déclinaison du lieu est connue (WMM2025) ; vrai sinon, et c'est dit.
 */
export function lignesPortee(
  pistes: readonly Track[],
  antenne: { lat: number; lon: number },
  porteeKm: number,
  declinaison: number | null,
  nordVrai: boolean,
  raid: ReadonlySet<string> = new Set(),
): LignePortee[] {
  const magnetique = !nordVrai && declinaison !== null;
  const lignes: LignePortee[] = [];
  for (const t of pistes) {
    const km = haversineKm(antenne.lat, antenne.lon, t.lat, t.lon);
    if (km > porteeKm) continue;
    const vrai = headingBetween(antenne.lat, antenne.lon, t.lat, t.lon);
    lignes.push({
      id: t.id,
      indicatif: t.callsign || t.id,
      km,
      releve: magnetique ? (((vrai - declinaison) % 360) + 360) % 360 : vrai,
      magnetique,
      altM: t.altM,
      fl: niveauVol(t.altM),
      kmh: t.speedKmh,
      recu: recuPar(t),
      position: positionDe(t),
      raid: raid.has(t.id),
    });
  }
  return lignes.sort((a, b) => a.km - b.km);
}
