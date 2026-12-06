import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { haversineKm, headingBetween } from "./geo.ts";
import { lignesPortee, niveauVol } from "./radar-portee.ts";
import type { Track } from "./types.ts";

function piste(over: Partial<Track>): Track {
  return {
    id: "t",
    callsign: "TEST",
    lat: 12,
    lon: 15,
    altM: 1000,
    heading: 90,
    speedKmh: 200,
    climbMs: 0,
    trail: [],
    truePlatformId: "adsb-uav",
    idState: "detecte",
    confidence: 90,
    origin: null,
    classGuess: null,
    hypotheses: [],
    sensors: [],
    firstSeen: 0,
    lastUpdate: 0,
    dwellS: 0,
    confirmedAt: 0,
    cpa: null,
    siteWarned: true,
    launchFix: null,
    locked: false,
    corridor: "",
    feed: "adsb",
    ...over,
  } as Track;
}

/** L'antenne par défaut du poste : FTTJ, N'Djamena. */
const FTTJ = { lat: 12.1337, lon: 15.034 };

describe("l'écran radar en clair : les pistes reçues dans la portée", () => {
  it("le niveau de vol d'une altitude émise : un avion de ligne au FL350 n'est plus peint à 8 km", () => {
    assert.equal(niveauVol(10_668), "FL350");
    assert.equal(niveauVol(457), "FL015");
    assert.equal(niveauVol(-20), "FL000");
  });

  it("de la plus proche à la plus lointaine ; hors portée, absente", () => {
    const lignes = lignesPortee(
      [
        piste({ id: "loin", lat: 13.5, lon: 15.034, altM: 10_668 }),
        piste({ id: "pres", lat: 12.3, lon: 15.2 }),
        piste({ id: "dehors", lat: 16, lon: 15.034 }),
      ],
      FTTJ,
      250,
      null,
      true,
    );
    assert.deepEqual(
      lignes.map((l) => l.id),
      ["pres", "loin"],
    );
    const loin = lignes[1]!;
    assert.ok(Math.abs(loin.km - haversineKm(FTTJ.lat, FTTJ.lon, 13.5, 15.034)) < 1e-9);
    assert.equal(loin.fl, "FL350");
    assert.equal(loin.altM, 10_668);
    // Plein nord de l'antenne : relèvement vrai 0°.
    assert.ok(loin.releve < 0.01 || loin.releve > 359.99, String(loin.releve));
    assert.equal(loin.magnetique, false);
  });

  it("le relèvement magnétique : vrai moins la déclinaison du lieu ; inconnue, il reste vrai", () => {
    const t = piste({ lat: 12.1337, lon: 15.6 });
    const vrai = headingBetween(FTTJ.lat, FTTJ.lon, t.lat, t.lon);
    const [mag] = lignesPortee([t], FTTJ, 250, 2.5, false);
    assert.equal(mag!.magnetique, true);
    assert.ok(Math.abs(mag!.releve - (vrai - 2.5)) < 1e-9);
    // Déclinaison inconnue (modèle périmé) : le relèvement reste vrai, et c'est dit.
    const [sans] = lignesPortee([t], FTTJ, 250, null, false);
    assert.equal(sans!.magnetique, false);
    assert.ok(Math.abs(sans!.releve - vrai) < 1e-9);
    // Près du nord, une déclinaison est ouest : le relèvement magnétique repasse sous 360°.
    const nord = piste({ lat: 13, lon: 15.034 });
    const [n] = lignesPortee([nord], FTTJ, 250, 2.5, false);
    assert.ok(n!.releve > 357 && n!.releve < 358, String(n!.releve));
  });

  it("ce qui a reçu la piste, et ce qu'on sait de sa position", () => {
    const lignes = lignesPortee(
      [
        piste({ id: "a", lat: 12.14, sensors: ["antenne"] as Track["sensors"], posSource: "adsb" }),
        piste({ id: "b", lat: 12.15, posSource: "mlat" }),
        piste({ id: "c", lat: 12.16, coast: { silentS: 42, radiusKm: 3 } }),
        piste({ id: "d", lat: 12.17, posSource: "adsb", posRcKm: 7.408 }),
        piste({ id: "e", lat: 12.18, feed: "rejeu" }),
        piste({ id: "f", lat: 12.19, feed: "exercice" }),
        piste({ id: "g", lat: 12.2, posSource: "modes", callsign: "" }),
      ],
      FTTJ,
      50,
      null,
      true,
    );
    assert.deepEqual(
      lignes.map((l) => [l.id, l.recu, l.position, l.indicatif]),
      [
        ["a", "antenne", "ADS-B", "TEST"],
        ["b", "réseau", "MLAT", "TEST"],
        ["c", "réseau", "MÉM 42 s", "TEST"],
        ["d", "réseau", "ADS-B ±7,4 km", "TEST"],
        ["e", "rejeu", "ADS-B", "TEST"],
        ["f", "exercice", "ADS-B", "TEST"],
        ["g", "réseau", "Mode S", "g"],
      ],
    );
    assert.ok(lignes.every((l) => !l.raid));
  });

  it("les pistes d'un raid sont marquées, les autres non", () => {
    const lignes = lignesPortee(
      [piste({ id: "u1" }), piste({ id: "u2", lat: 12.01 }), piste({ id: "seul", lat: 12.02 })],
      FTTJ,
      250,
      null,
      true,
      new Set(["u1", "u2"]),
    );
    assert.deepEqual(lignes.map((l) => [l.id, l.raid]).sort(), [
      ["seul", false],
      ["u1", true],
      ["u2", true],
    ]);
  });

  it("aux limites : la piste à la portée exacte est dedans, une piste dehors n'arrête pas la liste", () => {
    const bord = piste({ id: "bord", lat: 13.1, lon: 15.6 });
    const portee = haversineKm(FTTJ.lat, FTTJ.lon, bord.lat, bord.lon);
    const lignes = lignesPortee(
      [piste({ id: "dehors", lat: 20 }), bord, piste({ id: "pres", lat: 12.2 })],
      FTTJ,
      portee,
      null,
      true,
    );
    assert.deepEqual(
      lignes.map((l) => l.id),
      ["pres", "bord"],
    );
  });

  it("le rayon d'incertitude est dit dès 1 km, pas en dessous", () => {
    const [a, b] = lignesPortee(
      [piste({ id: "a", lat: 12.14, posRcKm: 1 }), piste({ id: "b", lat: 12.15, posRcKm: 0.99 })],
      FTTJ,
      50,
      null,
      true,
    );
    assert.equal(a!.position, "ADS-B ±1,0 km");
    assert.equal(b!.position, "ADS-B");
  });

  it("déclinaison ouest (Dakar, −5,7°) près du nord : le relèvement magnétique repasse au-dessus de 0°", () => {
    const dakar = { lat: 14.74, lon: -17.49 };
    const t = piste({ lat: 15.74, lon: -17.53 });
    const vrai = headingBetween(dakar.lat, dakar.lon, t.lat, t.lon);
    assert.ok(vrai > 357, String(vrai));
    const [l] = lignesPortee([t], dakar, 250, -5.7, false);
    assert.ok(Math.abs(l!.releve - (vrai + 5.7 - 360)) < 1e-9, String(l!.releve));
  });
});
