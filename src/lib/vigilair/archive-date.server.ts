/**
 * La VRAIE date de prise de l'imagerie d'archive Esri (World Imagery) à un lieu et à un niveau de
 * tuile, lue dans ses métadonnées publiques : la version la plus récente, que donne la
 * configuration Wayback d'Esri. Mesuré le 5 décembre 2026 (version du 18 novembre 2026) :
 * N'Djamena, prise du 12 janvier 2024 (Vantor, 0,46 m) ; Paris, 25 mars 2025 ; New York,
 * 14 mars 2024 (orthophoto de l'État, 0,15 m) ; Tokyo, 10 novembre 2025.
 */
import { UA_POSTE as UA } from "./agent-http.ts";
import type { DateArchive } from "./image-a-l-ecran.ts";

const CONFIG = "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json";
/** La version connue la plus récente, si la configuration ne répond pas. */
const METADONNEES_SECOURS =
  "https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2026_r11/MapServer";
const JOUR_MS = 24 * 60 * 60 * 1000;

const g = globalThis as unknown as {
  __afriArchiveMeta?: { url: string; at: number };
  __afriArchiveDates?: Map<string, { at: number; valeur: DateArchive | null }>;
};
const dates = (g.__afriArchiveDates ??= new Map());

async function lireJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: "application/json", "User-Agent": UA },
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Le service de métadonnées de la version la plus récente (titre « World Imagery (Wayback AAAA-MM-JJ) »). */
export function metadonneesRecentes(config: unknown): string | null {
  if (!config || typeof config !== "object") return null;
  let meilleur: { date: string; url: string } | null = null;
  for (const v of Object.values(config as Record<string, unknown>)) {
    const o = v as { itemTitle?: unknown; metadataLayerUrl?: unknown };
    const date =
      typeof o.itemTitle === "string" ? o.itemTitle.match(/\d{4}-\d{2}-\d{2}/)?.[0] : null;
    if (!date || typeof o.metadataLayerUrl !== "string") continue;
    if (!meilleur || date > meilleur.date) meilleur = { date, url: o.metadataLayerUrl };
  }
  return meilleur?.url ?? null;
}

async function serviceMetadonnees(): Promise<string> {
  const c = g.__afriArchiveMeta;
  if (c && Date.now() - c.at < JOUR_MS) return c.url;
  const url = metadonneesRecentes(await lireJson(CONFIG)) ?? c?.url ?? METADONNEES_SECOURS;
  g.__afriArchiveMeta = { url, at: Date.now() };
  return url;
}

/**
 * La couche de métadonnées qui décrit l'imagerie d'un niveau de tuile : Esri en a une par
 * résolution d'affichage, de 1,9 cm (couche 0) à 150 m (couche 13), chacune le double de la
 * précédente. Au niveau z, une tuile de 256 px couvre 156 543 / 2^z m par pixel à l'équateur.
 */
export function coucheMetadonnees(z: number): number {
  const resolution = 156_543.03 / 2 ** z;
  return Math.max(0, Math.min(13, Math.round(Math.log2(resolution / 0.0186))));
}

/**
 * Les attributs d'une prise (SRC_DATE en AAAAMMJJ, SRC_RES en m, NICE_DESC le fournisseur). Esri
 * ne date pas sa mosaïque Earthstar des zooms larges (SRC_DATE « Null ») : le fournisseur est dit,
 * sans date.
 */
export function datePrise(attributs: Record<string, unknown> | undefined): DateArchive | null {
  const brut = String(attributs?.SRC_DATE ?? "");
  const res = Number(attributs?.SRC_RES);
  const fournisseur = typeof attributs?.NICE_DESC === "string" ? attributs.NICE_DESC : null;
  const date = /^\d{8}$/.test(brut)
    ? `${brut.slice(0, 4)}-${brut.slice(4, 6)}-${brut.slice(6, 8)}`
    : null;
  if (!date && !fournisseur) return null;
  return {
    date,
    res: Number.isFinite(res) && res > 0 ? res : null,
    fournisseur: fournisseur || null,
  };
}

/** La date de prise de l'archive à ce lieu et à ce niveau de tuile ; null si on ne la sait pas. */
export async function dateArchive(
  lat: number,
  lon: number,
  z: number,
): Promise<DateArchive | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85) return null;
  const couche = coucheMetadonnees(z);
  const cle = `${couche}/${lat.toFixed(2)}/${lon.toFixed(2)}`;
  const vu = dates.get(cle);
  if (vu && Date.now() - vu.at < JOUR_MS) return vu.valeur;
  const service = await serviceMetadonnees();
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: "esriGeometryPoint",
    sr: "4326",
    layers: `all:${couche}`,
    tolerance: "0",
    mapExtent: `${lon - 0.01},${lat - 0.01},${lon + 0.01},${lat + 0.01}`,
    imageDisplay: "256,256,96",
    returnGeometry: "false",
    f: "json",
  });
  const rep = (await lireJson(`${service}/identify?${q}`)) as {
    results?: { attributes?: Record<string, unknown> }[];
  } | null;
  if (!rep) return vu?.valeur ?? null;
  const valeur = datePrise(rep.results?.[0]?.attributes);
  if (dates.size > 2000) dates.delete(dates.keys().next().value!);
  dates.set(cle, { at: Date.now(), valeur });
  return valeur;
}
