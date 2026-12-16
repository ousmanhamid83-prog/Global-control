/**
 * Sentinel-2 à 10 m SANS CLÉ, côté serveur : la mosaïque des 20 derniers jours de Microsoft
 * Planetary Computer, et la date de la scène au centre de chaque tuile (voir sentinel-public.ts).
 * La clé Copernicus de l'opérateur, si elle est posée, passe avant (sentinelhub.server.ts).
 */
import { UA_POSTE as UA } from "./agent-http.ts";
import { env } from "@/lib/env.server";
import type { ChangePair } from "./sentinelhub.server";
import { assembler, ecrirePng, lirePng } from "./png.ts";
import {
  cadrePaire,
  corpsMosaique,
  corpsPassages,
  corpsScene,
  etirementCommun,
  etirer,
  fenetresPaire,
  fenetrePrecedente,
  NUAGES_SCENE_MAX,
  PART_NETTE_MIN,
  partNette,
  passagesDuCadre,
  PC_API,
  PX_PAIRE,
  sceneDe,
  urlNdvi,
  urlReflectance,
  urlScl,
  urlTuile,
  ZOOM_MIN_PUBLIC,
  type Ecart,
  type PassageCadre,
  type Scene,
} from "./sentinel-public.ts";

/**
 * Un passage rendu sur le cadre : réflectance (l'image d'analyse), NDVI et classification
 * assemblés, et sa part nette.
 */
type PassageRendu = {
  passage: PassageCadre;
  reflectance: Uint8Array;
  ndvi: Uint8Array | null;
  scl: Uint8Array;
  nette: number;
};

/**
 * Une paire rendue, le passage d'avant s'il y en a un (pour confirmer le changement), et leurs
 * images pour l'œil (étirées à la même échelle).
 */
type PaireVue = {
  at: number;
  recent: PassageRendu;
  ancien: PassageRendu;
  avant: PassageRendu | null;
  vue: { recent: Uint8Array; ancien: Uint8Array; avant: Uint8Array | null };
};

/** Un passage déjà vu sur un cadre : rendu, ou jugé trop masqué (sa part nette seule). */
type PassageVu = { at: number; rendu: PassageRendu | null; nette: number };

const g = globalThis as unknown as {
  __afriPcMosaique?: { id: string; at: number };
  __afriPcScenes?: Map<string, { at: number; scene: Scene | null }>;
  __afriPcPaires?: Map<string, PaireVue>;
  __afriPcPassages?: Map<string, PassageVu>;
};
const scenes = (g.__afriPcScenes ??= new Map());
const paires = (g.__afriPcPaires ??= new Map());
const passagesVus = (g.__afriPcPassages ??= new Map());
/**
 * Un passage rendu ne change plus : gardé 24 h. La surveillance en compare trois par site (le récent,
 * le précédent, celui d'avant) ; chaque nouveau passage n'est rendu qu'une fois. ~1,5 Mo chacun.
 */
const PASSAGE_MS = 24 * 60 * 60 * 1000;
const PASSAGES_MAX = 48;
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
/** Une paire (analyse, vue, NDVI, classification) pèse ~6 Mo : au plus 20 gardées. */
const PAIRES_MAX = 20;

async function png(url: string): Promise<Uint8Array | null> {
  const r = await appeler(url, { headers: { Accept: "image/png" } }, 30000);
  if (!r) return null;
  const b = new Uint8Array(await r.arrayBuffer());
  return b.byteLength > 100 ? b : null;
}

/** Les rendus des scènes d'un passage, assemblés en une image du cadre ; null si l'un manque. */
async function assemble(urls: string[]): Promise<Uint8Array | null> {
  const octets = await Promise.all(urls.map(png));
  if (octets.some((o) => !o)) return null;
  try {
    const images = octets.map((o) => lirePng(o!));
    return images.length === 1 ? octets[0]! : ecrirePng(assembler(images));
  } catch {
    return null;
  }
}

/** Les passages qui couvrent tout le cadre dans une fenêtre, du plus récent ; null si muet. */
async function passagesFenetre(
  cadre: ReturnType<typeof cadrePaire>,
  fenetre: [number, number],
): Promise<PassageCadre[] | null> {
  const r = await appeler(
    `${api()}/stac/v1/search`,
    json(corpsPassages(cadre.coins, fenetre, "date", NUAGES_SCENE_MAX)),
    15000,
  );
  const j = r ? await r.json().catch(() => null) : null;
  return j ? passagesDuCadre(j, cadre.coins) : null;
}

function noterPassage(cle: string, vu: PassageVu): void {
  passagesVus.delete(cle);
  passagesVus.set(cle, vu);
  if (passagesVus.size > PASSAGES_MAX) passagesVus.delete(passagesVus.keys().next().value!);
}

/**
 * Le passage le plus récent d'une fenêtre dont au moins 70 % du cadre est net (ni nuage, ni ombre,
 * ni neige, d'après la classification de l'ESA), rendu : réflectance, NDVI, classification. On en
 * essaie quatre au plus ; un passage déjà vu sur ce cadre n'est pas redemandé. Une chaîne dit
 * pourquoi il n'y en a pas.
 */
async function premierPassageNet(
  cadre: ReturnType<typeof cadrePaire>,
  fenetre: [number, number],
  quoi: string,
): Promise<PassageRendu | string> {
  const candidats = await passagesFenetre(cadre, fenetre);
  if (candidats == null) return "scènes Sentinel-2 publiques injoignables";
  if (!candidats.length) return `pas de passage Sentinel-2 qui couvre tout le cadre ${quoi}`;
  let meilleure = 0;
  for (const passage of candidats.slice(0, 4)) {
    const ids = passage.scenes.map((sc) => sc.id);
    const cle = `${cadre.bbox.map((v) => Math.round(v)).join(",")}|${ids.join("+")}`;
    const vu = passagesVus.get(cle);
    if (vu && Date.now() - vu.at < PASSAGE_MS) {
      meilleure = Math.max(meilleure, vu.nette);
      if (vu.rendu) return vu.rendu;
      continue;
    }
    const scl = await assemble(ids.map((id) => urlScl(id, cadre.bbox, api())));
    if (!scl) continue;
    const nette = partNette(lirePng(scl).rgba);
    meilleure = Math.max(meilleure, nette);
    if (nette < PART_NETTE_MIN) {
      noterPassage(cle, { at: Date.now(), rendu: null, nette });
      continue;
    }
    const [reflectance, ndvi] = await Promise.all([
      assemble(ids.map((id) => urlReflectance(id, cadre.bbox, api()))),
      assemble(ids.map((id) => urlNdvi(id, cadre.bbox, api()))),
    ]);
    if (!reflectance) return "rendu Sentinel-2 public injoignable";
    const rendu = { passage, reflectance, ndvi, scl, nette };
    noterPassage(cle, { at: Date.now(), rendu, nette });
    return rendu;
  }
  return (
    `pas de passage assez net ${quoi} : au mieux ${Math.round(meilleure * 100)} % du cadre sans ` +
    `nuage, ombre ni neige (il en faut ${Math.round(PART_NETTE_MIN * 100)} %)`
  );
}

/**
 * Les deux passages à comparer, rendus. « suivant » : le dernier passage net des 20 derniers jours
 * et le précédent, 4 à 30 jours avant — et celui d'avant le précédent, s'il y en a un, pour
 * confirmer le changement (change-diff.ts, confirmerContreAvant). « 45j » : le dernier passage net
 * des 20 derniers jours et celui d'une fenêtre de 20 jours finissant 45 jours avant. Une chaîne dit
 * pourquoi il n'y a pas de paire.
 */
async function paireRendue(
  cadre: ReturnType<typeof cadrePaire>,
  ecart: Ecart,
): Promise<{ recent: PassageRendu; ancien: PassageRendu; avant: PassageRendu | null } | string> {
  const f = fenetresPaire(Date.now());
  const recent = await premierPassageNet(cadre, f.recent, "des 20 derniers jours");
  if (typeof recent === "string") return recent;
  const ancien =
    ecart === "45j"
      ? await premierPassageNet(cadre, f.ancien, "il y a 45 à 65 jours")
      : await premierPassageNet(
          cadre,
          fenetrePrecedente(recent.passage.prise),
          "4 à 30 jours avant le dernier",
        );
  if (typeof ancien === "string") return ancien;
  if (ecart === "45j") return { recent, ancien, avant: null };
  const avant = await premierPassageNet(
    cadre,
    fenetrePrecedente(ancien.passage.prise),
    "4 à 30 jours avant le précédent",
  );
  return { recent, ancien, avant: typeof avant === "string" ? null : avant };
}

/**
 * Les images pour l'œil : la réflectance des passages étirée à la même échelle (du 1er au 99e
 * centile des pixels nets des deux passages comparés), pour que le sable clair du désert ait du
 * relief et que l'avant et l'après se comparent à l'œil. L'analyse, elle, garde la réflectance brute.
 */
function vuesCommunes(
  recent: PassageRendu,
  ancien: PassageRendu,
  avant: PassageRendu | null,
): PaireVue["vue"] {
  const lu = (r: PassageRendu) => ({ img: lirePng(r.reflectance), scl: lirePng(r.scl) });
  const [a, b] = [lu(recent), lu(ancien)];
  const echelle = etirementCommun([a, b].map((l) => ({ rgba: l.img.rgba, scl: l.scl.rgba })));
  return {
    recent: ecrirePng(etirer(a.img, echelle)),
    ancien: ecrirePng(etirer(b.img, echelle)),
    avant: avant ? ecrirePng(etirer(lirePng(avant.reflectance), echelle)) : null,
  };
}

/** La paire d'un cadre : gardée une heure, puis refaite (les rendus d'un même passage reviennent). */
async function paireAJour(
  cadre: ReturnType<typeof cadrePaire>,
  vue: PaireVue | undefined,
  ecart: Ecart,
): Promise<PaireVue | string> {
  if (vue && Date.now() - vue.at < PAIRE_MS) return vue;
  const p = await paireRendue(cadre, ecart);
  if (typeof p === "string") return vue ?? p;
  return { at: Date.now(), ...p, vue: vuesCommunes(p.recent, p.ancien, p.avant) };
}

/** Ce que l'écran dit d'un passage : satellite, prise, scènes assemblées, part nette du cadre. */
function detailRendu(r: PassageRendu): string {
  const p = r.passage;
  const quand = `${p.prise.slice(0, 10)} ${p.prise.slice(11, 16)} UTC`;
  const scenes = p.scenes.length > 1 ? ` · ${p.scenes.length} scènes du passage assemblées` : "";
  return `${p.satellite ?? "Sentinel-2"} · prise le ${quand}${scenes} · net à ${Math.round(r.nette * 100)} % du cadre`;
}

/**
 * Le comparateur avant/après sans clé : deux PASSAGES Sentinel-2 datés (les scènes du même jour
 * assemblées quand le site est à la jonction de deux tuiles), rendus sur le même cadre avec leur
 * réflectance, leur NDVI et leur classification de scène. Chaque image est une prise, pas un
 * composite de dates.
 */
export async function paireSentinelPublique(
  lat: number,
  lon: number,
  rayonKm: number,
  ecart: Ecart = "suivant",
): Promise<ChangePair> {
  const cadre = cadrePaire(lat, lon, rayonKm);
  const cle = `${ecart}:${lat.toFixed(4)},${lon.toFixed(4)},${cadre.mpp}`;
  const paire = await paireAJour(cadre, paires.get(cle), ecart);
  if (typeof paire === "string") return { ok: false, configured: false, reason: paire };
  paires.delete(cle);
  paires.set(cle, paire);
  if (paires.size > PAIRES_MAX) paires.delete(paires.keys().next().value!);
  const url = (b: Uint8Array) => `data:image/png;base64,${Buffer.from(b).toString("base64")}`;
  const scene = (r: PassageRendu, vue: Uint8Array, label: string) => ({
    dataUrl: url(vue),
    reflectanceUrl: url(r.reflectance),
    ...(r.ndvi ? { ndviUrl: url(r.ndvi) } : {}),
    sclUrl: url(r.scl),
    from: r.passage.jour,
    to: r.passage.jour,
    label,
    detail: detailRendu(r),
  });
  return {
    ok: true,
    site: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
    mpp: cadre.mpp,
    px: PX_PAIRE,
    ecart,
    source:
      ecart === "suivant"
        ? "Sentinel-2 L2A · Planetary Computer, sans clé · le dernier passage net et le précédent"
        : "Sentinel-2 L2A · Planetary Computer, sans clé · le dernier passage net et un d'il y a ~45 jours",
    before: scene(paire.ancien, paire.vue.ancien, "ancien"),
    after: scene(paire.recent, paire.vue.recent, "récent"),
    ...(paire.avant && paire.vue.avant
      ? { prior: scene(paire.avant, paire.vue.avant, "d'avant") }
      : {}),
  };
}
