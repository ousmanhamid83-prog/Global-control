import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cadrePaire,
  contient,
  corpsMosaique,
  corpsPassages,
  corpsScene,
  detailPassage,
  fenetre,
  fenetrePrecedente,
  fenetresPaire,
  meilleurPassage,
  NUAGES_SUIVI,
  passageRecent,
  NUAGES_MAX,
  PX_PAIRE,
  sceneDe,
  urlNdvi,
  urlPassage,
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
    assert.equal(c.limit, 20);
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
  const scene = (id: string, nuages: number, prise: string, geometrie: unknown) => ({
    id,
    geometry: geometrie,
    properties: { datetime: prise, "eo:cloud_cover": nuages, platform: "Sentinel-2B" },
  });
  const partielle = { type: "Polygon", coordinates: [carre(14, 11, 15.08, 13)] };
  const entiere = { type: "Polygon", coordinates: [carre(14.02, 11, 16, 13)] };

  it("le meilleur passage couvre d'abord tout le cadre, puis il est le moins nuageux", () => {
    const p = meilleurPassage(
      {
        features: [
          scene("T33PVP-13", 0.001, "2026-12-13T09:23:19Z", partielle),
          scene("T33PWP-03", 0.4, "2026-12-03T09:22:59Z", entiere),
          scene("T33PWP-13", 0.003, "2026-12-13T09:23:19Z", entiere),
        ],
      },
      coins,
    );
    assert.equal(p?.id, "T33PWP-13");
    assert.equal(p?.couvreTout, true);
    assert.equal(p?.prise, "2026-12-13T09:23:19Z");
    assert.equal(p?.satellite, "Sentinel-2B");
  });

  it("à nuages égaux, la plus récente ; sans scène entière, la moins nuageuse, dite partielle", () => {
    const egal = meilleurPassage(
      {
        features: [
          scene("ancienne", 0.5, "2026-12-03T09:22:59Z", entiere),
          scene("recente", 0.5, "2026-12-13T09:23:19Z", entiere),
        ],
      },
      coins,
    );
    assert.equal(egal?.id, "recente");
    const part = meilleurPassage(
      {
        features: [
          scene("nuageuse", 20, "2026-12-13T09:23:19Z", partielle),
          scene("claire", 1, "2026-12-03T09:22:59Z", partielle),
        ],
      },
      coins,
    );
    assert.equal(part?.id, "claire");
    assert.equal(part?.couvreTout, false);
  });

  it("une scène sans identifiant ou sans date lisible est écartée ; rien de lisible, null", () => {
    const p = meilleurPassage(
      {
        features: [
          {
            geometry: entiere,
            properties: { datetime: "2026-12-13T09:23:19Z", "eo:cloud_cover": 0 },
          },
          scene("", 0, "2026-12-13T09:23:19Z", entiere),
          scene("sans-date", 0, "jamais", entiere),
          scene("bonne", 9, "2026-12-03T09:22:59Z", partielle),
        ],
      },
      coins,
    );
    assert.equal(p?.id, "bonne");
    assert.equal(meilleurPassage({ features: [] }, coins), null);
    assert.equal(meilleurPassage({ features: "rien" }, coins), null);
    assert.equal(meilleurPassage(null, coins), null);
  });

  it("l'image d'un passage : la scène, le cadre en 3857, 640 pixels, transparente hors scène", () => {
    assert.equal(
      urlPassage("S2B_MSIL2A_20261213T092319_R093_T33PWP_20261213T114848", [1, 2, 3, 4]),
      "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/1,2,3,4/640x640.png" +
        "?collection=sentinel-2-l2a&item=S2B_MSIL2A_20261213T092319_R093_T33PWP_20261213T114848" +
        "&assets=visual&asset_bidx=visual%7C1%2C2%2C3&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0",
    );
  });

  it("ce que l'écran dit d'un passage : satellite, heure de prise, nuages de la scène", () => {
    const base = { prise: "2026-12-13T09:23:19Z", satellite: "Sentinel-2B" };
    assert.equal(
      detailPassage({ ...base, nuages: 12.204976 }),
      "Sentinel-2B · prise le 2026-12-13 09:23 UTC · nuages 12,2 % sur la scène",
    );
    assert.equal(
      detailPassage({ ...base, nuages: 0.001274 }),
      "Sentinel-2B · prise le 2026-12-13 09:23 UTC · nuages < 0,1 % sur la scène",
    );
    assert.equal(
      detailPassage({ ...base, nuages: 0 }),
      "Sentinel-2B · prise le 2026-12-13 09:23 UTC · nuages 0 % sur la scène",
    );
    assert.equal(
      detailPassage({ prise: "2026-10-29T09:21:11Z", satellite: null, nuages: null }),
      "Sentinel-2 · prise le 2026-10-29 09:21 UTC",
    );
  });

  it("le suivi : le passage précédent est cherché de 30 à 4 jours avant le récent", () => {
    const [debut, fin] = fenetrePrecedente("2026-12-15T09:14:01Z");
    assert.equal(new Date(debut).toISOString(), "2026-11-15T09:14:01.000Z");
    assert.equal(new Date(fin).toISOString(), "2026-12-11T09:14:01.000Z");
  });

  it("le suivi : les plus récentes d'abord, à 10 % de nuages au plus", () => {
    const c = corpsPassages(coins, [MAINTENANT - 20 * JOUR, MAINTENANT], "date", NUAGES_SUIVI);
    assert.deepEqual(c.sortby, [{ field: "datetime", direction: "desc" }]);
    assert.deepEqual(c.query, { "eo:cloud_cover": { lte: 10 } });
    assert.equal("query" in corpsPassages(coins, [0, 1]), false, "sans plafond, pas de filtre");
  });

  it("le suivi prend le passage le plus récent qui couvre TOUT le cadre", () => {
    // Komé, mesuré le 16 décembre 2026 : le 15 décembre (Sentinel-2C) puis le 5 décembre.
    const reponse = {
      features: [
        scene("partiel-17", 0, "2026-12-17T09:14:01Z", partielle),
        scene("entier-05", 0.09, "2026-12-05T09:13:51Z", entiere),
        scene("entier-15", 0, "2026-12-15T09:14:01Z", entiere),
      ],
    };
    assert.equal(passageRecent(reponse, coins)?.id, "entier-15");
    assert.equal(
      passageRecent({ features: [scene("partiel", 0, "2026-12-17T09:14:01Z", partielle)] }, coins),
      null,
      "un cadre couvert à moitié ne se compare pas",
    );
    assert.equal(passageRecent(null, coins), null);
  });

  it("le NDVI d'un passage : (B08 − B04) / (B08 + B04), de −1 à +1, sur le même cadre", () => {
    assert.equal(
      urlNdvi("S2C_MSIL2A_20261215T091401_R050_T33PXK_20261215T125122", [1, 2, 3, 4]),
      "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/1,2,3,4/640x640.png" +
        "?collection=sentinel-2-l2a&item=S2C_MSIL2A_20261215T091401_R050_T33PXK_20261215T125122" +
        "&assets=B08&assets=B04&asset_as_band=true&expression=(B08-B04)%2F(B08%2BB04)" +
        "&rescale=-1,1&coord_crs=epsg%3A3857&dst_crs=epsg%3A3857&nodata=0",
    );
  });
});
