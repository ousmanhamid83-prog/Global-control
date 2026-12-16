/**
 * Sentinel-2 à 10 m SANS CLÉ, côté serveur : la mosaïque des 20 derniers jours de Microsoft
 * Planetary Computer, et la date de la scène au centre de chaque tuile (voir sentinel-public.ts).
 * La clé Copernicus de l'opérateur, si elle est posée, passe avant (sentinelhub.server.ts).
 */
import { UA_POSTE as UA } from "./agent-http.ts";
import { env } from "@/lib/env.server";
import type { ChangePair } from "./sentinelhub.server";
import {
  cadrePaire,
  corpsMosaique,
  corpsPassages,
  corpsScene,
  detailPassage,
  fenetresPaire,
  meilleurPassage,
  PC_API,
  PX_PAIRE,
  sceneDe,
  urlPassage,
  urlTuile,
  ZOOM_MIN_PUBLIC,
  type Passage,
  type Scene,
} from "./sentinel-public.ts";

type PaireVue = {
  at: number;
  recent: Passage;
  ancien: Passage;
  images: { recent: Uint8Array; ancien: Uint8Array };
};

const g = globalThis as unknown as {
  __afriPcMosaique?: { id: string; at: number };
  __afriPcScenes?: Map<string, { at: number; scene: Scene | null }>;
  __afriPcPaires?: Map<string, PaireVue>;
};
const scenes = (g.__afriPcScenes ??= new Map());
const paires = (g.__afriPcPaires ??= new Map());
/** La mosaïque est réenregistrée toutes les 6 h : la fenêtre glisse avec les jours. */
const MOSAIQUE_MS = 6 * 60 * 60 * 1000;
const SCENE_MS = 6 * 60 * 60 * 1000;

async function appeler(url: string, init: RequestInit, ms: number): Promise<Response | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { ...(init.headers as Record<string, string>), "User-Agent": UA },
    });
    return r.ok ? r : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Le service public : Planetary Computer, ou le miroir que dit AFRICONTROL_SENTINEL_PUBLIC. */
const api = () => env("AFRICONTROL_SENTINEL_PUBLIC")?.replace(/\/+$/, "") || PC_API;

const json = (corps: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json" },
  body: JSON.stringify(corps),
});

async function mosaique(): Promise<string | null> {
  const c = g.__afriPcMosaique;
  if (c && Date.now() - c.at < MOSAIQUE_MS) return c.id;
  const r = await appeler(
    `${api()}/data/v1/mosaic/register`,
    json(corpsMosaique(Date.now())),
    15000,
  );
  const id = r
    ? ((await r.json().catch(() => null)) as { searchid?: unknown } | null)?.searchid
    : null;
  if (typeof id !== "string") return c?.id ?? null;
  g.__afriPcMosaique = { id, at: Date.now() };
  return id;
}

/** La scène la plus récente qui couvre un point, mise en cache par tuile. */
async function sceneAuCentre(cle: string, lat: number, lon: number): Promise<Scene | null> {
  const vu = scenes.get(cle);
  if (vu && Date.now() - vu.at < SCENE_MS) return vu.scene;
  const r = await appeler(`${api()}/stac/v1/search`, json(corpsScene(lat, lon, Date.now())), 15000);
  if (!r) return vu?.scene ?? null;
  const scene = sceneDe(await r.json().catch(() => null));
  if (scenes.size > 5000) scenes.delete(scenes.keys().next().value!);
  scenes.set(cle, { at: Date.now(), scene });
  return scene;
}

/**
 * Une tuile Sentinel-2 récente et sa date ; null s'il n'y a pas de scène de moins de 20 jours à
 * moins de 30 % de nuages sur son centre, ou si le service ne répond pas.
 */
export async function tuileSentinelPublique(
  z: number,
  x: number,
  y: number,
  centre: { lat: number; lon: number },
): Promise<{ bytes: Uint8Array; scene: Scene } | null> {
  // Plus large que le zoom 9, le service refuse : rien à lui demander.
  if (z < ZOOM_MIN_PUBLIC) return null;
  const scene = await sceneAuCentre(`${z}/${x}/${y}`, centre.lat, centre.lon);
  if (!scene) return null;
  const id = await mosaique();
  if (!id) return null;
  const r = await appeler(
    urlTuile(id, z, x, y, api()),
    { headers: { Accept: "image/jpeg" } },
    20000,
  );
  if (!r) return null;
  const bytes = new Uint8Array(await r.arrayBuffer());
  return bytes.byteLength > 1000 ? { bytes, scene } : null;
}

/** Une recherche de scènes redemandée au plus toutes les heures par site ; une image, seulement si la scène change. */
const PAIRE_MS = 60 * 60 * 1000;
/** Une paire d'images pèse ~2,4 Mo : au plus 20 sites gardés (les sites surveillés tiennent dedans). */
const PAIRES_MAX = 20;

async function image(
  id: string,
  bbox: Parameters<typeof urlPassage>[1],
): Promise<Uint8Array | null> {
  const r = await appeler(urlPassage(id, bbox, api()), { headers: { Accept: "image/png" } }, 30000);
  if (!r) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  return b.byteLength > 1000 ? b : null;
}

/**
 * La paire d'un cadre, à jour : la vue gardée si elle a moins d'une heure ou si les scènes choisies
 * n'ont pas changé ; sinon les nouvelles images. Une chaîne dit pourquoi il n'y a pas de paire.
 */
async function paireAJour(
  cadre: ReturnType<typeof cadrePaire>,
  vue: PaireVue | undefined,
): Promise<PaireVue | string> {
  if (vue && Date.now() - vue.at < PAIRE_MS) return vue;
  const f = fenetresPaire(Date.now());
  const chercher = async (fenetre: [number, number]) => {
    const r = await appeler(
      `${api()}/stac/v1/search`,
      json(corpsPassages(cadre.coins, fenetre)),
      15000,
    );
    return r ? meilleurPassage(await r.json().catch(() => null), cadre.coins) : null;
  };
  const [recent, ancien] = await Promise.all([chercher(f.recent), chercher(f.ancien)]);
  if (!recent || !ancien) {
    if (vue) return vue;
    if (!recent && !ancien) {
      return "scènes Sentinel-2 publiques injoignables, ou aucune sur ces fenêtres";
    }
    return `pas de scène Sentinel-2 ${recent ? "il y a 45 à 65 jours" : "des 20 derniers jours"} sur ce cadre`;
  }
  if (vue && vue.recent.id === recent.id && vue.ancien.id === ancien.id) {
    return { ...vue, at: Date.now() };
  }
  const [ir, ia] = await Promise.all([
    vue?.recent.id === recent.id ? vue.images.recent : image(recent.id, cadre.bbox),
    vue?.ancien.id === ancien.id ? vue.images.ancien : image(ancien.id, cadre.bbox),
  ]);
  if (!ir || !ia) return vue ?? "rendu Sentinel-2 public injoignable";
  return { at: Date.now(), recent, ancien, images: { recent: ir, ancien: ia } };
}

/**
 * Le comparateur avant/après sans clé : pour chaque fenêtre, la scène Sentinel-2 la moins nuageuse
 * qui couvre le cadre, rendue en PNG sur le même cadre. Chaque image est UNE prise datée, pas un
 * composite. Les images ne sont retéléchargées que si la scène choisie change.
 */
export async function paireSentinelPublique(
  lat: number,
  lon: number,
  rayonKm: number,
): Promise<ChangePair> {
  const cadre = cadrePaire(lat, lon, rayonKm);
  const cle = `${lat.toFixed(4)},${lon.toFixed(4)},${cadre.mpp}`;
  const paire = await paireAJour(cadre, paires.get(cle));
  if (typeof paire === "string") return { ok: false, configured: false, reason: paire };
  paires.delete(cle);
  paires.set(cle, paire);
  if (paires.size > PAIRES_MAX) paires.delete(paires.keys().next().value!);
  const url = (b: Uint8Array) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`;
  const scene = (p: Passage, b: Uint8Array, label: string) => ({
    dataUrl: url(b),
    from: p.prise.slice(0, 10),
    to: p.prise.slice(0, 10),
    label,
    detail: `${detailPassage(p)}${p.couvreTout ? "" : " · couvre une partie du cadre"}`,
  });
  return {
    ok: true,
    site: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    mpp: cadre.mpp,
    px: PX_PAIRE,
    source:
      "Sentinel-2 L2A · Planetary Computer, sans clé · une scène datée par fenêtre, la moins nuageuse",
    before: scene(paire.ancien, paire.images.ancien, "ancien"),
    after: scene(paire.recent, paire.images.recent, "récent"),
  };
}
