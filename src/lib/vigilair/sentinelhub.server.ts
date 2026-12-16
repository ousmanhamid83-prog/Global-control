/**
 * Imagerie Sentinel-2 fraîche via Sentinel Hub — réel, gratuit, daté honnêtement. Le poste ne
 * possède pas de satellite : il interroge l'API Copernicus avec le compte GRATUIT de l'opérateur
 * (Copernicus Data Space Ecosystem, CDSE). Résolution native 10 m : on lit une piste, un bâtiment,
 * un convoi — pas une voiture isolée. Aucune imagerie n'est inventée ; le crédit dit la source.
 *
 *   AFRICONTROL_SENTINEL_ID=<client id>       identifiants OAuth du compte CDSE gratuit
 *   AFRICONTROL_SENTINEL_SECRET=<client secret>
 *   (optionnel, pour un compte Sentinel Hub commercial au lieu du CDSE gratuit :)
 *   AFRICONTROL_SENTINEL_TOKEN=<url token>  AFRICONTROL_SENTINEL_API=<url process>
 *
 * Réception / lecture seule : le poste lit des images publiques, il ne commande aucun satellite.
 */

import { env } from "@/lib/env.server";
import {
  CDSE_JETON,
  CDSE_PROCESS,
  corpsProcess,
  tuile3857,
} from "../../../scripts/sentinel-rendu.mjs";

function creds(): { id: string; secret: string } | null {
  const id = env("AFRICONTROL_SENTINEL_ID");
  const secret = env("AFRICONTROL_SENTINEL_SECRET");
  return id && secret ? { id, secret } : null;
}

export function sentinelConfigured(): boolean {
  return creds() != null;
}

function tokenUrl(): string {
  return env("AFRICONTROL_SENTINEL_TOKEN") ?? CDSE_JETON;
}
function apiUrl(): string {
  return env("AFRICONTROL_SENTINEL_API") ?? CDSE_PROCESS;
}

const g = globalThis as unknown as { __afriSHToken?: { token: string; exp: number } };

async function token(): Promise<string | null> {
  const c = creds();
  if (!c) return null;
  const cached = g.__afriSHToken;
  if (cached && Date.now() < cached.exp - 60_000) return cached.token;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: c.id,
    client_secret: c.secret,
  });
  const res = await fetch(tokenUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`OAuth ${res.status}`);
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new Error("OAuth sans jeton");
  g.__afriSHToken = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

/** Vérifie que la clé de l'opérateur obtient bien un jeton (bouton « Tester la clé »). */
export async function sentinelCheck(): Promise<{ configured: boolean; ok: boolean; error: string | null }> {
  if (!sentinelConfigured()) return { configured: false, ok: false, error: null };
  try {
    const t = await token();
    return { configured: true, ok: Boolean(t), error: t ? null : "jeton vide" };
  } catch (e) {
    return { configured: true, ok: false, error: e instanceof Error ? e.message : "échec" };
  }
}

const WINDOW_DAYS = 20;

export type S2Tile = { bytes: Uint8Array; src: string } | null;

/**
 * Un appel Process API Copernicus : une image PNG réelle pour une emprise 3857, une taille et une
 * fenêtre de dates. Composite « moins nuageux » sur la fenêtre, rendu en vraies couleurs (voir
 * scripts/sentinel-rendu.mjs, partagé avec le script de mosaïque) — rien n'est ajouté, trois
 * bandes réelles. null si non configuré ou réponse vide (pas de passage / trop de nuages).
 */
async function sentinelProcess(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  from: Date,
  to: Date,
  maxCloud = 40,
): Promise<Uint8Array | null> {
  const t = await token();
  if (!t) return null;
  const payload = corpsProcess({
    bbox,
    largeur: width,
    hauteur: height,
    du: from,
    au: to,
    nuagesMax: maxCloud,
    format: "image/png",
  });
  const res = await fetch(apiUrl(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${t}`,
      "Content-Type": "application/json",
      Accept: "image/png",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    if (res.status === 429) throw new Error("429");
    throw new Error(`Process ${res.status}`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength < 400) return null;
  return buf;
}

/**
 * Une tuile Sentinel-2 (256×256 PNG) pour z/x/y. Composite « moins nuageux » sur les 20 derniers
 * jours : honnête sur la fraîcheur (fenêtre, pas une date truquée). null si non configuré ou vide.
 */
export async function sentinelTile(z: number, x: number, y: number): Promise<S2Tile> {
  const to = new Date();
  const from = new Date(to.getTime() - WINDOW_DAYS * 86_400_000);
  const buf = await sentinelProcess(tuile3857(z, x, y), 256, 256, from, to);
  if (!buf) return null;
  return {
    bytes: buf,
    src: `Sentinel-2 L2A · Copernicus · 10 m · composite moins nuageux ≤ ${WINDOW_DAYS} j`,
  };
}

/**
 * Une image du comparateur : sa fenêtre de dates, et, pour une scène seule, sa prise exacte et son
 * NDVI (gris, −1 → 0, +1 → 255) qui sépare la végétation du sol nu.
 */
export type ChangeScene = {
  /** L'image pour l'œil. */
  dataUrl: string;
  /**
   * L'image d'analyse, en réflectance de 0 à 0,65 (scènes publiques) : c'est elle qu'on compare.
   * Absente (composites à clé), on compare l'image pour l'œil.
   */
  reflectanceUrl?: string;
  ndviUrl?: string;
  /** La classification de scène de l'ESA (SCL, la classe en gris) : nuages, ombres, neige masqués. */
  sclUrl?: string;
  from: string;
  to: string;
  label: string;
  detail?: string;
};
export type ChangePair =
  | {
      ok: true;
      site: string;
      mpp: number;
      px: number;
      /** Le passage précédent, ou ~45 jours avant (voir sentinel-public.ts). */
      ecart: "suivant" | "45j";
      /** D'où viennent les deux images, et comment elles sont faites. */
      source: string;
      before: ChangeScene;
      after: ChangeScene;
      /**
       * Le passage d'avant `before` (scènes publiques, écart « suivant ») : un changement ne compte
       * que s'il se voit aussi contre lui (change-diff.ts, confirmerContreAvant).
       */
      prior?: ChangeScene;
    }
  | { ok: false; configured: boolean; reason: string };

function fmtDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Comparateur avant/après d'un périmètre (site minier). Deux composites Sentinel-2 datés du MÊME
 * cadre : « récent » (20 derniers jours) et « ancien » (fenêtre de 20 j finissant il y a ~45 j).
 * Sans clé, deux scènes publiques datées sur le même cadre (sentinel-public.server.ts).
 * Réception / lecture seule : le poste lit des images publiques, il ne commande aucun satellite.
 * 10 m : on lit une piste nouvelle, un bâtiment, un engin apparu — pas une voiture ni une identité.
 */
export async function sentinelChangePair(
  lat: number,
  lon: number,
  radiusKm: number,
  ecart: "suivant" | "45j" = "suivant",
): Promise<ChangePair> {
  // D'abord deux scènes publiques DATÉES et leur NDVI (Planetary Computer) : un composite sans date
  // ni proche infrarouge trie mal la saison de l'activité. Les composites Copernicus, avec la clé,
  // ne servent que de repli (fenêtres de 45 jours, sans NDVI).
  const { paireSentinelPublique } = await import("./sentinel-public.server");
  const pub = await paireSentinelPublique(lat, lon, radiusKm, ecart);
  if (pub.ok || !sentinelConfigured()) return pub;
  // Le même cadre que sans clé : rayon borné à 2–8 km, vrai au sol à toutes les latitudes.
  const { cadrePaire, fenetresPaire, PX_PAIRE: PX } = await import("./sentinel-public");
  const { bbox, mpp } = cadrePaire(lat, lon, radiusKm);
  const now = new Date();
  const f = fenetresPaire(now.getTime());
  const aFrom = new Date(f.recent[0]);
  const bFrom = new Date(f.ancien[0]);
  const bTo = new Date(f.ancien[1]);
  let afterBuf: Uint8Array | null;
  let beforeBuf: Uint8Array | null;
  try {
    afterBuf = await sentinelProcess(bbox, PX, PX, aFrom, now);
    beforeBuf = await sentinelProcess(bbox, PX, PX, bFrom, bTo);
  } catch (e) {
    return { ok: false, configured: true, reason: e instanceof Error ? e.message : "échec" };
  }
  if (!afterBuf || !beforeBuf) {
    return { ok: false, configured: true, reason: "scène vide (nuages ou pas de passage sur la fenêtre)" };
  }
  const toUrl = (b: Uint8Array) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`;
  return {
    ok: true,
    site: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    mpp,
    px: PX,
    ecart: "45j",
    source: `Sentinel-2 L2A · Copernicus · composite moins nuageux ≤ ${WINDOW_DAYS} j par fenêtre (repli, sans NDVI)`,
    before: { dataUrl: toUrl(beforeBuf), from: fmtDay(bFrom), to: fmtDay(bTo), label: "ancien" },
    after: { dataUrl: toUrl(afterBuf), from: fmtDay(aFrom), to: fmtDay(now), label: "récent" },
  };
}
