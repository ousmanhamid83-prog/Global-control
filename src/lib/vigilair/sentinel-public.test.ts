import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cadrePaire,
  contient,
  corpsMosaique,
  corpsPassages,
  corpsScene,
  etirementCommun,
  etirer,
  fenetre,
  fenetrePrecedente,
  fenetresPaire,
  NUAGES_MAX,
  NUAGES_SCENE_MAX,
  PX_PAIRE,
  REFLECTANCE_MAX,
  sceneDe,
  CLASSES_MASQUEES,
  grilleDuCadre,
  partNette,
  passagesDuCadre,
  urlNdvi,
  urlReflectance,
  urlScl,
  urlTuile,
} from "./sentinel-public.ts";

const MAINTENANT = Date.parse("2026-12-16T12:00:00Z");
const JOUR = 24 * 60 * 60 * 1000;
const R = 6378137;

describe("Sentinel-2 sans clé : la mosaïque, et la date de chaque tuile", () => {
  it("la fenêtre : les 20 derniers jours, à la seconde, en UTC", () => {
    assert.equal(fenetre(MAINTENANT), "2026-11-26T12:00:00Z/2026-12-16T12:00:00Z");
    assert.equal(fenetre(MAINTENANT + 456), "2026-11-26T12:00:00Z/2026-12-16T12:00:00Z");
  });

  it("la mosaïque : Sentinel-2 L2A, au plus 30 % de nuages, la scène la plus récente dessus", () => {
    const c = corpsMosaique(MAINTENANT);
    assert.deepEqual(c.collections, ["sentinel-2-l2a"]);
    assert.equal(c.datetime, fenetre(MAINTENANT));
    assert.equal(c["filter-lang"], "cql2-json");
    assert.deepEqual(c.filter, { op: "<=", args: [{ property: "eo:cloud_cover" }, 30] });
    assert.deepEqual(c.sortby, [{ field: "datetime", direction: "desc" }]);
  });

  it("la scène d'une tuile : celle, la plus récente, qui couvre son centre (lon, lat)", () => {
    const c = corpsScene(12.1348, 15.0557, MAINTENANT);
    assert.deepEqual(c.collections, ["sentinel-2-l2a"]);
    assert.deepEqual(c.intersects, { type: "Point", coordinates: [15.0557, 12.1348] });
    assert.equal(c.datetime, fenetre(MAINTENANT));
    assert.deepEqual(c.query, { "eo:cloud_cover": { lte: NUAGES_MAX } });
    assert.deepEqual(c.sortby, [{ field: "datetime", direction: "desc" }]);
    assert.equal(c.limit, 1);
  });

  it("lit la scène servie le 16 décembre 2026 à N'Djamena", () => {
    const reponse = {
      features: [
        {
          properties: {
            datetime: "2026-12-13T09:23:19.024000Z",
            "eo:cloud_cover": 0.003371,
            platform: "Sentinel-2B",
          },
        },
      ],
    };
    assert.deepEqual(sceneDe(reponse), {
      prise: "2026-12-13T09:23:19Z",
      nuages: 0.003371,
      satellite: "Sentinel-2B",
    });
    const minuscules = {
      features: [{ properties: { datetime: "2026-10-29T09:21:11Z", platform: "sentinel-2c" } }],
    };
    assert.deepEqual(sceneDe(minuscules), {
      prise: "2026-10-29T09:21:11Z",
      nuages: null,
      satellite: "Sentinel-2C",
    });
  });

  it("pas de scène, ou une date illisible : pas de date inventée", () => {
    assert.equal(sceneDe({ features: [] }), null);
    assert.equal(sceneDe(null), null);
    assert.equal(sceneDe({ features: [{ properties: { datetime: "hier" } }] }), null);
    assert.equal(sceneDe({ features: [{ properties: {} }] }), null);
    const autre = sceneDe({
      features: [{ properties: { datetime: "2026-12-13T09:23:19Z", platform: "landsat-9" } }],
    });
    assert.equal(autre?.satellite, null);
  });

  it("l'adresse d'une tuile : la mosaïque enregistrée, en vraies couleurs, en JPEG", () => {
    assert.equal(
      urlTuile("ab/c d", 13, 4438, 3818),
      "https://planetarycomputer.microsoft.com/api/data/v1/mosaic/ab%2Fc%20d/tiles/WebMercatorQuad/13/4438/3818@1x" +
        "?collection=sentinel-2-l2a&assets=visual&asset_bidx=visual%7C1%2C2%2C3&nodata=0&format=jpg",
    );
  });
});

describe("le comparateur avant/après sans clé : deux scènes datées, le même cadre", () => {
  it("le cadre : un carré centré, rayon borné à 2–8 km, mètres par pixel au sol", () => {
    const c = cadrePaire(0, 0, 4);
    assert.deepEqual(
      c.bbox.map((v) => Math.round(v)),
      [-4000, -4000, 4000, 4000],
    );
    assert.equal(c.mpp, 13); // 8 000 m sur 640 pixels
    assert.equal(PX_PAIRE, 640);
    const deg = (4000 / R) * (180 / Math.PI);
    assert.ok(Math.abs(c.coins[0]![0] + deg) < 1e-9 && Math.abs(c.coins[0]![1] + deg) < 1e-6);
    assert.ok(Math.abs(c.coins[2]![0] - deg) < 1e-9 && Math.abs(c.coins[2]![1] - deg) < 1e-6);
    assert.equal(cadrePaire(0, 0, 0.5).mpp, 6); // 2 km au moins
    assert.equal(cadrePaire(0, 0, 50).mpp, 25); // 8 km au plus
  });

  it("à 60° de latitude, le rayon reste vrai au sol (Mercator étire de 1/cos)", () => {
    const c = cadrePaire(60, 10, 4);
    assert.equal(c.mpp, 13);
    const largeurSol =
      (((c.coins[1]![0] - c.coins[0]![0]) * Math.PI) / 180) * R * Math.cos((60 * Math.PI) / 180);
    assert.ok(Math.abs(largeurSol - 8000) < 1, `largeur au sol ${largeurSol} m`);
    assert.ok(c.coins[0]![1] < 60 && c.coins[3]![1] > 60);
  });

  it("les fenêtres : les 20 derniers jours, et 20 jours qui finissent 45 jours avant", () => {
    const f = fenetresPaire(MAINTENANT);
    assert.deepEqual(f.recent, [MAINTENANT - 20 * JOUR, MAINTENANT]);
    assert.deepEqual(f.ancien, [MAINTENANT - 65 * JOUR, MAINTENANT - 45 * JOUR]);
  });

  it("la recherche : le cadre fermé, la fenêtre, les moins nuageuses d'abord, avec leur emprise", () => {
    const { coins } = cadrePaire(12.1348, 15.0557, 4);
    const c = corpsPassages(coins, [MAINTENANT - 20 * JOUR, MAINTENANT]);
    const anneau = (c.intersects as { coordinates: number[][][] }).coordinates[0]!;
    assert.equal(anneau.length, 5);
    assert.deepEqual(anneau[0], anneau[4]);
    assert.deepEqual(anneau.slice(0, 4), coins);
    assert.equal(c.datetime, "2026-11-26T12:00:00Z/2026-12-16T12:00:00Z");
    assert.deepEqual(c.sortby, [{ field: "eo:cloud_cover", direction: "asc" }]);
    // 100 : un site à cheval sur deux tuiles reçoit plusieurs scènes par passage (22 en 20 jours
    // au Tibesti, mesuré) ; à 20, les passages complets pouvaient manquer.
    assert.equal(c.limit, 100);
    const champs = (c.fields as { include: string[] }).include;
    assert.ok(champs.includes("id") && champs.includes("geometry"));
    assert.ok(
      champs.includes("properties.datetime") && champs.includes("properties.eo:cloud_cover"),
    );
  });

  // Un carré ouest, sud, est, nord, fermé.
  const carre = (o: number, s: number, e: number, n: number) => [
    [o, s],
    [e, s],
    [e, n],
    [o, n],
    [o, s],
  ];

  it("contient : dedans, dehors, un trou, plusieurs polygones, une géométrie illisible", () => {
    const poly = { type: "Polygon", coordinates: [carre(0, 0, 10, 10)] };
    assert.equal(contient(poly, [5, 5]), true);
    assert.equal(contient(poly, [11, 5]), false);
    assert.equal(contient(poly, [5, -1]), false);
    const troue = { type: "Polygon", coordinates: [carre(0, 0, 10, 10), carre(4, 4, 6, 6)] };
    assert.equal(contient(troue, [5, 5]), false);
    assert.equal(contient(troue, [2, 2]), true);
    const multi = { type: "MultiPolygon", coordinates: [[carre(0, 0, 1, 1)], [carre(5, 5, 6, 6)]] };
    assert.equal(contient(multi, [5.5, 5.5]), true);
    assert.equal(contient(multi, [3, 3]), false);
    assert.equal(contient(null, [5, 5]), false);
    assert.equal(contient({ type: "Point", coordinates: [5, 5] }, [5, 5]), false);
    assert.equal(contient({ type: "Polygon", coordinates: [] }, [5, 5]), false);
  });

  // N'Djamena est à cheval sur deux tuiles Sentinel-2 (33PVP et 33PWP) : mesuré le 16 décembre
  // 2026, la scène la moins nuageuse (33PVP) laissait une bande vide sur le bord est du cadre.
  const coins: [number, number][] = [
    [15, 12],
    [15.1, 12],
    [15.1, 12.2],
    [15, 12.2],
  ];
  const entiere = { type: "Polygon", coordinates: [carre(14.02, 11, 16, 13)] };

  it("l'image d'analyse : rouge, vert, bleu bruts, réflectance 0 à 0,65 (comptes 1000 à 7500), transparente hors scène", () => {
    assert.equal(REFLECTANCE_MAX, 0.65);
    assert.equal(
      urlReflectance("S2B_MSIL2A_20261213T092319_R093_T33PWP_20261213T114848", [1, 2, 3, 4]),
      "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/1,2,3,4/640x640.png" +
        "?collection=sentinel-2-l2a&item=S2B_MSIL2A_20261213T092319_R093_T33PWP_20261213T114848" +
        "&assets=B04&assets=B03&assets=B02&rescale=1000,7500" +
        "&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0",
    );
  });

  // Une image 2 × 2 : chaque pixel [r, v, b, alpha].
  const image = (px: number[][]) => ({
    largeur: 2,
    hauteur: px.length / 2,
    rgba: new Uint8ClampedArray(px.flat()),
  });

  it("l'étirement commun : du 1er au 99e centile des pixels nets des deux images", () => {
    // Sable clair (Kouri, mesuré : rouge 0,485, vert 0,345, bleu 0,225 → 190, 135, 88).
    const n = 2000;
    const sable = new Uint8ClampedArray(n * 4);
    const scl = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      sable.set([190, 135, 88, 255], i * 4);
      scl.set([5, 5, 5, 255], i * 4); // sol nu
    }
    // Un nuage (classe 9) très clair, hors de l'échelle : il ne compte pas.
    sable.set([255, 255, 255, 255], 0);
    scl.set([9, 9, 9, 255], 0);
    const e = etirementCommun([{ rgba: sable, scl }]);
    assert.equal(e.bas, 88);
    assert.equal(e.haut, 190);
  });

  it("l'étirement commun : trop peu de pixels nets, l'échelle de l'image « visual » (0 à 0,25)", () => {
    const e = etirementCommun([{ rgba: new Uint8ClampedArray([10, 20, 30, 255]) }]);
    assert.deepEqual(e, { bas: 0, haut: 98 });
  });

  it("étirer : [bas, haut] sur [0, 255], la transparence gardée", () => {
    const sortie = etirer(
      image([
        [88, 139, 190, 255],
        [0, 0, 0, 0],
      ]),
      { bas: 88, haut: 190 },
    );
    assert.deepEqual([...sortie.rgba], [0, 128, 255, 255, 0, 0, 0, 0]);
  });

  it("le suivi : le passage précédent est cherché de 30 à 4 jours avant le récent", () => {
    const [debut, fin] = fenetrePrecedente("2026-12-15T09:14:01Z");
    assert.equal(new Date(debut).toISOString(), "2026-11-15T09:14:01.000Z");
    assert.equal(new Date(fin).toISOString(), "2026-12-11T09:14:01.000Z");
  });

  it("le suivi : les plus récentes d'abord, à 50 % de nuages par scène au plus (le site se juge pixel par pixel)", () => {
    const c = corpsPassages(coins, [MAINTENANT - 20 * JOUR, MAINTENANT], "date", NUAGES_SCENE_MAX);
    assert.deepEqual(c.sortby, [{ field: "datetime", direction: "desc" }]);
    assert.deepEqual(c.query, { "eo:cloud_cover": { lte: 50 } });
    assert.equal("query" in corpsPassages(coins, [0, 1]), false, "sans plafond, pas de filtre");
  });

  it("le NDVI d'un passage : (B08 − B04) / (B08 + B04 − 2000), le décalage de 1000 retiré, de −1 à +1", () => {
    assert.equal(
      urlNdvi("S2C_MSIL2A_20261215T091401_R050_T33PXK_20261215T125122", [1, 2, 3, 4]),
      "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/1,2,3,4/640x640.png" +
        "?collection=sentinel-2-l2a&item=S2C_MSIL2A_20261215T091401_R050_T33PXK_20261215T125122" +
        "&assets=B08&assets=B04&asset_as_band=true&expression=(B08-B04)%2F(B08%2BB04-2000)" +
        "&rescale=-1,1&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0",
    );
  });

  it("la grille du cadre : 25 points, coins compris", () => {
    const g = grilleDuCadre(coins);
    assert.equal(g.length, 25);
    assert.deepEqual(g[0], coins[0]);
    assert.deepEqual(g[24], coins[2]);
  });

  it("un passage = les scènes du même satellite le même jour ; gardé si leur réunion couvre tout", () => {
    // Le cadre (15–15,1 E, 12–12,2 N) à la jonction de deux tuiles : ouest jusqu'à 15,06, est dès 15,04.
    const ouest = { type: "Polygon", coordinates: [carre(14, 11, 15.06, 13)] };
    const est = { type: "Polygon", coordinates: [carre(15.04, 11, 16, 13)] };
    const sc = (
      id: string,
      prise: string,
      geometrie: unknown,
      nuages = 0,
      plateforme = "Sentinel-2C",
    ) => ({
      id,
      geometry: geometrie,
      properties: { datetime: prise, "eo:cloud_cover": nuages, platform: plateforme },
    });
    const p = passagesDuCadre(
      {
        features: [
          sc("T33PVP-16", "2026-12-16T09:14:01Z", ouest, 1.2),
          sc("T33PWP-16", "2026-12-16T09:14:05Z", est, 4.4),
          sc("T33PVP-11", "2026-12-11T09:13:00Z", ouest), // seule : la moitié du cadre
          sc("T33PVP-06", "2026-12-06T09:12:00Z", ouest),
          sc("T33PWP-06", "2026-12-06T09:12:00Z", est, 0, "Sentinel-2B"), // autre satellite
          sc("sans-date", "jamais", entiere),
        ],
      },
      coins,
    );
    assert.equal(p.length, 1, "seul le 16 décembre couvre tout le cadre, par ses deux scènes");
    assert.equal(p[0]!.jour, "2026-12-16");
    assert.equal(p[0]!.prise, "2026-12-16T09:14:01Z");
    assert.equal(p[0]!.nuages, 4.4);
    assert.equal(p[0]!.satellite, "Sentinel-2C");
    assert.deepEqual(p[0]!.scenes.map((x) => x.id).sort(), ["T33PVP-16", "T33PWP-16"]);
    // Une scène entière suffit ; les passages viennent du plus récent au plus ancien.
    const deux = passagesDuCadre(
      {
        features: [
          sc("ancien", "2026-12-01T09:00:00Z", entiere),
          sc("recent", "2026-12-15T09:00:00Z", entiere),
        ],
      },
      coins,
    );
    assert.deepEqual(
      deux.map((x) => x.jour),
      ["2026-12-15", "2026-12-01"],
    );
    assert.deepEqual(passagesDuCadre({ features: "rien" }, coins), []);
    assert.deepEqual(passagesDuCadre(null, coins), []);
  });

  it("la part nette d'une classification : ni nuage, ni ombre, ni neige, ni vide", () => {
    // Classes 4, 5, 6, 7 nettes ; 0, 1, 2, 3, 8, 9, 10, 11 masquées ; alpha 0 = sans donnée.
    const classes = [4, 5, 6, 7, 3, 8, 9, 10, 11, 2, 1, 5];
    const scl = new Uint8ClampedArray(classes.length * 4);
    classes.forEach((c, i) => scl.set([c, c, c, i === 11 ? 0 : 255], i * 4));
    assert.equal(partNette(scl), 4 / 12);
    assert.equal(partNette(new Uint8ClampedArray(0)), 0);
    assert.deepEqual(
      [...CLASSES_MASQUEES].sort((a, b) => a - b),
      [0, 1, 2, 3, 8, 9, 10, 11],
    );
  });

  it("la classification d'une scène : la bande SCL, classes brutes, au plus proche voisin", () => {
    assert.equal(
      urlScl("S2C_X", [1, 2, 3, 4]),
      "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/1,2,3,4/640x640.png" +
        "?collection=sentinel-2-l2a&item=S2C_X&assets=SCL&asset_bidx=SCL%7C1&nodata=0&resampling=nearest" +
        "&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857",
    );
  });
});
