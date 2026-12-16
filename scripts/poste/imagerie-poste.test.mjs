// Le script de mosaïque contre un faux compte Copernicus (jeton OAuth + API Process), et contre un
// faux service public sans compte (mosaïque Planetary Computer), sur 127.0.0.1 : ce qu'il demande,
// ce qu'il écrit, comment il réagit aux refus, aux limites et aux tuiles vides. Aucun test ne sort
// sur le réseau : sans compte, chaque lancement a son AFRICONTROL_SENTINEL_PUBLIC local.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { RENDU_VRAIES_COULEURS, tuile3857 } from "../sentinel-rendu.mjs";
import { lireZone, planMosaique } from "./imagerie-plan.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "imagerie-poste.mjs");
const ZONE = "12.0,12.2,15.0,15.2";
const PLAN = planMosaique([lireZone(ZONE)], 10, 11);

/** Octets qui commencent comme un JPEG (FF D8 FF), de la taille voulue. */
const jpeg = (taille, motif = 7) => {
  const b = Buffer.alloc(taille, motif);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  return b;
};

/**
 * Faux service public (Planetary Computer) : l'enregistrement de la mosaïque, puis ses tuiles.
 * `regle(t, n)` décide de la réponse de la n-ième tuile demandée, `t` = { z, x, y, query }.
 */
async function fauxPublic(regle) {
  const journal = { enregistrements: [], tuiles: [] };
  const srv = createServer((req, res) => {
    let corps = "";
    req.on("data", (c) => (corps += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://local");
      if (req.method === "POST" && url.pathname === "/api/data/v1/mosaic/register") {
        journal.enregistrements.push({ corps: JSON.parse(corps), ua: req.headers["user-agent"] });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ searchid: "mosaique-essai" }));
        return;
      }
      const m = url.pathname.match(
        /^\/api\/data\/v1\/mosaic\/([^/]+)\/tiles\/WebMercatorQuad\/(\d+)\/(\d+)\/(\d+)@1x$/,
      );
      if (!m) {
        res.writeHead(404);
        res.end();
        return;
      }
      const t = { id: m[1], z: +m[2], x: +m[3], y: +m[4], query: url.search };
      journal.tuiles.push(t);
      const r = regle(t, journal.tuiles.length);
      res.writeHead(r.statut ?? 200, { "content-type": "image/jpeg", ...(r.entetes ?? {}) });
      res.end(r.octets ?? "");
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { api: `${base}/api`, journal, fermer: () => new Promise((ok) => srv.close(ok)) };
}

/** Une adresse locale où rien n'écoute : le service public « injoignable ». */
const PUBLIC_MORT = "http://127.0.0.1:9/api";

/** Faux compte Copernicus. `regle(req, corps, n)` décide de la réponse du n-ième appel Process. */
async function fauxCopernicus(regle) {
  const journal = { jetons: [], process: [] };
  const srv = createServer((req, res) => {
    let corps = "";
    req.on("data", (c) => (corps += c));
    req.on("end", () => {
      if (req.url === "/jeton") {
        const p = new URLSearchParams(corps);
        journal.jetons.push(Object.fromEntries(p));
        const refuse = p.get("client_secret") !== "secret-du-poste";
        res.writeHead(refuse ? 401 : 200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            refuse ? {} : { access_token: `jeton-${journal.jetons.length}`, expires_in: 3600 },
          ),
        );
        return;
      }
      const appel = {
        auth: req.headers.authorization,
        accept: req.headers.accept,
        corps: JSON.parse(corps),
      };
      journal.process.push(appel);
      const r = regle(appel, journal.process.length);
      res.writeHead(r.statut ?? 200, { "content-type": "image/jpeg", ...(r.entetes ?? {}) });
      res.end(r.octets ?? "");
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, journal, fermer: () => new Promise((ok) => srv.close(ok)) };
}

// Le script lit poste.env dans le dossier de lancement, comme le serveur : chaque lancement part
// d'un dossier temporaire, pour que le vrai poste.env d'un poste (et ses identifiants) ne serve
// jamais à un test.
const DOSSIER_NEUTRE = mkdtempSync(join(tmpdir(), "lancement-"));
after(() => rmSync(DOSSIER_NEUTRE, { recursive: true, force: true }));

function lancer(args, env, cwd = DOSSIER_NEUTRE) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [SCRIPT, ...args], {
      cwd,
      env: { PATH: process.env.PATH, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let sortie = "";
    p.stdout.on("data", (d) => (sortie += d));
    p.stderr.on("data", (d) => (sortie += d));
    p.on("close", (code) => ok({ code, sortie }));
  });
}

const tuilesEcrites = (dossier) =>
  existsSync(dossier)
    ? readdirSync(dossier, { recursive: true }).filter((f) => String(f).endsWith(".jpg")).length
    : 0;

function environnement(base, dossier, secret = "secret-du-poste") {
  return {
    AFRICONTROL_SENTINEL_ID: "client-du-poste",
    AFRICONTROL_SENTINEL_SECRET: secret,
    AFRICONTROL_SENTINEL_TOKEN: `${base}/jeton`,
    AFRICONTROL_SENTINEL_API: `${base}/process`,
    AFRICONTROL_IMAGERIE_TUILES: dossier,
  };
}

test("ESSAI : compte les tuiles et les requêtes sans compte ni réseau", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  try {
    const r = await lancer(["--zone", ZONE, "--zmin", "10", "--zmax", "11", "--essai"], {
      AFRICONTROL_IMAGERIE_TUILES: dossier,
    });
    assert.equal(r.code, 0, r.sortie);
    assert.match(r.sortie, new RegExp(`zooms 10 à 11 : ${PLAN.length} tuiles, dont 0 déjà là`));
    assert.match(
      r.sortie,
      new RegExp(`à demander : ${PLAN.length} tuiles = ${PLAN.length} requêtes`),
    );
    assert.equal(tuilesEcrites(dossier), 0);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("SANS COMPTE : la mosaïque publique, enregistrée une fois, chaque tuile écrite à sa place", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  const plan = planMosaique([lireZone(ZONE)], 9, 10);
  const videe = plan[plan.length - 1];
  // 1re tuile : 429 (attendre 0 s) ; 2e : 503 passager ; la tuile « videe » : pas de scène (404).
  const pub = await fauxPublic((t, n) => {
    if (n === 1) return { statut: 429, entetes: { "retry-after": "0" } };
    if (n === 2) return { statut: 503 };
    if (t.z === videe.z && t.x === videe.x && t.y === videe.y) return { statut: 404 };
    return { octets: jpeg(5000) };
  });
  try {
    // --zmin 8 : le zoom 8 n'est pas servi sans compte, il est écarté et le script le dit.
    const r = await lancer(["--zone", ZONE, "--zmin", "8", "--zmax", "10"], {
      AFRICONTROL_SENTINEL_PUBLIC: pub.api,
      AFRICONTROL_IMAGERIE_TUILES: dossier,
    });
    assert.equal(r.code, 0, r.sortie);
    assert.match(r.sortie, /source : sans compte, Microsoft Planetary Computer/);
    assert.match(r.sortie, /zoom 8 : pas servi sans compte/);
    assert.match(r.sortie, new RegExp(`zooms 9 à 10 : ${plan.length} tuiles`));
    assert.doesNotMatch(r.sortie, /unités de traitement/, "les unités sont celles du compte");
    assert.match(
      r.sortie,
      new RegExp(`écrites : ${plan.length - 1} .* sans donnée : 1 · en échec : 0`),
    );
    assert.equal(tuilesEcrites(dossier), plan.length - 1);
    assert.ok(!existsSync(join(dossier, "8")), "rien au zoom 8");
    // Une seule mosaïque enregistrée : Sentinel-2 L2A, ≤ 20 % de nuages, la moins nuageuse
    // dessus, les 12 derniers mois jusqu'à maintenant.
    assert.equal(pub.journal.enregistrements.length, 1);
    const { corps, ua } = pub.journal.enregistrements[0];
    assert.equal(ua, "AfriControl/1");
    assert.deepEqual(corps.collections, ["sentinel-2-l2a"]);
    assert.deepEqual(corps.filter, { op: "<=", args: [{ property: "eo:cloud_cover" }, 20] });
    assert.deepEqual(corps.sortby, [{ field: "eo:cloud_cover", direction: "asc" }]);
    const [du, au] = corps.datetime.split("/").map(Date.parse);
    assert.ok(Math.abs((au - du) / 86_400_000 - 365.28) < 0.01);
    assert.ok(Math.abs(Date.now() - au) < 120_000, "jusqu'à maintenant");
    // Chaque tuile du plan, demandée à la mosaïque enregistrée, en vraies couleurs, en JPEG.
    assert.equal(
      pub.journal.tuiles.length,
      plan.length + 2,
      "chaque tuile, plus 429 et 503 repris",
    );
    const vues = new Set(pub.journal.tuiles.map((t) => `${t.z}/${t.x}/${t.y}`));
    for (const t of plan) assert.ok(vues.has(`${t.z}/${t.x}/${t.y}`));
    for (const t of pub.journal.tuiles) {
      assert.equal(t.id, "mosaique-essai");
      assert.equal(
        t.query,
        "?collection=sentinel-2-l2a&assets=visual&asset_bidx=visual%7C1%2C2%2C3&nodata=0&format=jpg",
      );
    }
  } finally {
    await pub.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("SANS COMPTE, SERVICE INJOIGNABLE : dit tout de suite, sans s'acharner, code 2", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  try {
    const r = await lancer(["--zone", ZONE, "--zmin", "10", "--zmax", "11"], {
      AFRICONTROL_SENTINEL_PUBLIC: PUBLIC_MORT,
      AFRICONTROL_IMAGERIE_TUILES: dossier,
    });
    assert.equal(r.code, 2);
    assert.match(
      r.sortie,
      /service public Sentinel-2 injoignable .* vérifier la connexion du poste/,
    );
    assert.equal(tuilesEcrites(dossier), 0);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("SANS COMPTE, ZOOM TROP LARGE : rien que le zoom 8 demandé, l'erreur dit quoi faire", async () => {
  const r = await lancer(["--zone", ZONE, "--zmin", "8", "--zmax", "8"], {
    AFRICONTROL_SENTINEL_PUBLIC: PUBLIC_MORT,
  });
  assert.equal(r.code, 2);
  assert.match(r.sortie, /qu'à partir du zoom 9 : --zmax 9 au moins, ou le compte Copernicus/);
});

test("ZONE PAR DÉFAUT : celle du poste, FTTJ ± 0,55° ; zooms 8 à 12 avec le compte, 9 à 12 sans", async () => {
  const sans = await lancer(["--essai"], { AFRICONTROL_SENTINEL_PUBLIC: PUBLIC_MORT });
  assert.equal(sans.code, 0, sans.sortie);
  assert.match(sans.sortie, /zones : 11\.6,12\.7,14\.5,15\.6\n/);
  assert.match(sans.sortie, /zooms 9 à 12 :/);
  const avec = await lancer(["--essai"], {
    AFRICONTROL_SENTINEL_ID: "client",
    AFRICONTROL_SENTINEL_SECRET: "secret",
  });
  assert.equal(avec.code, 0, avec.sortie);
  assert.match(avec.sortie, /source : compte Copernicus/);
  assert.match(avec.sortie, /zooms 8 à 12 :/);
});

test("POSTE.ENV : lu comme le serveur (guillemets ôtés), l'environnement garde la main", async () => {
  const cop = await fauxCopernicus(() => ({ octets: jpeg(5000) }));
  const poste = (secret) => {
    const d = mkdtempSync(join(tmpdir(), "poste-"));
    writeFileSync(
      join(d, "poste.env"),
      [
        "# Réglages du poste",
        "AFRICONTROL_SENTINEL_ID=client-du-poste",
        `AFRICONTROL_SENTINEL_SECRET="${secret}"`,
        `AFRICONTROL_SENTINEL_TOKEN=${cop.base}/jeton`,
        `AFRICONTROL_SENTINEL_API=${cop.base}/process`,
      ].join("\n"),
    );
    return d;
  };
  const seul = poste("secret-du-poste");
  const contredit = poste("ancien-secret");
  try {
    const r = await lancer(["--zone", ZONE, "--zmin", "10", "--zmax", "10"], {}, seul);
    assert.equal(r.code, 0, r.sortie);
    assert.ok(tuilesEcrites(join(seul, "public", "sentinel")) > 0, "public/sentinel du dossier");
    const r2 = await lancer(
      ["--zone", ZONE, "--zmin", "10", "--zmax", "10"],
      { AFRICONTROL_SENTINEL_SECRET: "secret-du-poste" },
      contredit,
    );
    assert.equal(r2.code, 0, `l'environnement l'emporte sur poste.env : ${r2.sortie}`);
  } finally {
    await cop.fermer();
    rmSync(seul, { recursive: true, force: true });
    rmSync(contredit, { recursive: true, force: true });
  }
});

test("--help : l'en-tête du script, sans rien lancer", async () => {
  const r = await lancer(["--help"], {});
  assert.equal(r.code, 0, r.sortie);
  assert.match(r.sortie, /^Construit la mosaïque Sentinel-2 HORS LIGNE/);
  assert.match(r.sortie, /--zone S,N,O,E/);
  assert.doesNotMatch(r.sortie, /^\/\/|^import /m, "ni les « // », ni le code");
});

test("MAUVAISE ZONE : l'erreur dit quoi corriger, rien n'est demandé (code 2)", async () => {
  const r = await lancer(["--zone", "12.2,12.0,15,15.2", "--essai"], {});
  assert.equal(r.code, 2);
  assert.match(r.sortie, /S < N et O < E/);
});

test("MOSAÏQUE : chaque tuile demandée telle que la console la demande, écrite à sa place ; reprise", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  const videe = PLAN[PLAN.length - 1];
  const bboxVide = JSON.stringify(tuile3857(videe.z, videe.x, videe.y));
  // 1er appel : 429 (attendre 0 s) ; 2e : 503 passager ; la tuile « videe » rend un JPEG uni
  // (zone sans donnée).
  const cop = await fauxCopernicus((appel, n) => {
    if (n === 1) return { statut: 429, entetes: { "retry-after": "0" } };
    if (n === 2) return { statut: 503 };
    if (JSON.stringify(appel.corps.input.bounds.bbox) === bboxVide) return { octets: jpeg(1100) };
    return { octets: jpeg(5000) };
  });
  try {
    const env = environnement(cop.base, dossier);
    const r = await lancer(["--zone", ZONE, "--zmin", "10", "--zmax", "11"], env);
    assert.equal(r.code, 0, r.sortie);
    assert.match(
      r.sortie,
      new RegExp(`écrites : ${PLAN.length - 1} .* sans donnée : 1 · en échec : 0`),
    );
    assert.equal(tuilesEcrites(dossier), PLAN.length - 1);
    assert.ok(!existsSync(join(dossier, String(videe.z), String(videe.x), `${videe.y}.jpg`)));
    const t = PLAN[0];
    assert.deepEqual(
      readFileSync(join(dossier, String(t.z), String(t.x), `${t.y}.jpg`)),
      jpeg(5000),
    );
    // Ce qui est parti : un seul jeton (réutilisé), une requête par tuile plus la reprise du 429.
    assert.equal(cop.journal.jetons.length, 1);
    assert.deepEqual(cop.journal.jetons[0], {
      grant_type: "client_credentials",
      client_id: "client-du-poste",
      client_secret: "secret-du-poste",
    });
    assert.equal(
      cop.journal.process.length,
      PLAN.length + 2,
      "chaque tuile, plus 429 et 503 repris",
    );
    const bboxDemandees = new Set(
      cop.journal.process.map((a) => JSON.stringify(a.corps.input.bounds.bbox)),
    );
    for (const u of PLAN) assert.ok(bboxDemandees.has(JSON.stringify(tuile3857(u.z, u.x, u.y))));
    for (const a of cop.journal.process) {
      assert.equal(a.auth, "Bearer jeton-1");
      assert.equal(a.corps.evalscript, RENDU_VRAIES_COULEURS);
      assert.deepEqual(a.corps.output.responses[0].format, { type: "image/jpeg" });
      assert.equal(a.corps.output.width, 256);
      assert.equal(a.corps.input.data[0].dataFilter.maxCloudCoverage, 20);
      assert.equal(a.corps.input.data[0].dataFilter.mosaickingOrder, "leastCC");
      // Fenêtre par défaut : les 12 derniers mois, jusqu'à maintenant.
      const { from, to } = a.corps.input.data[0].dataFilter.timeRange;
      const jours = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      assert.ok(Math.abs(jours - 365.28) < 0.01, `${jours} jours`);
      assert.ok(Math.abs(Date.now() - Date.parse(to)) < 120_000, "jusqu'à maintenant");
    }
    // Relancer reprend : seule la tuile sans donnée est redemandée.
    const avant = cop.journal.process.length;
    const r2 = await lancer(["--zone", ZONE, "--zmin", "10", "--zmax", "11"], env);
    assert.equal(r2.code, 0, r2.sortie);
    assert.match(r2.sortie, new RegExp(`dont ${PLAN.length - 1} déjà là`));
    assert.equal(cop.journal.process.length - avant, 1);
  } finally {
    await cop.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("JETON EXPIRÉ (401) : un nouveau jeton, puis la tuile", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  const cop = await fauxCopernicus((appel) =>
    appel.auth === "Bearer jeton-1" ? { statut: 401 } : { octets: jpeg(5000) },
  );
  try {
    const r = await lancer(
      ["--zone", ZONE, "--zmin", "10", "--zmax", "10"],
      environnement(cop.base, dossier),
    );
    assert.equal(r.code, 0, r.sortie);
    assert.equal(cop.journal.jetons.length, 2);
    assert.equal(tuilesEcrites(dossier), planMosaique([lireZone(ZONE)], 10, 10).length);
  } finally {
    await cop.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("REFUS DU COMPTE : identifiants refusés, ou quota épuisé (403) — arrêt net, code 2", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  const cop = await fauxCopernicus(() => ({ statut: 403 }));
  try {
    const mauvais = await lancer(
      ["--zone", ZONE, "--zmin", "10", "--zmax", "11"],
      environnement(cop.base, dossier, "faux-secret"),
    );
    assert.equal(mauvais.code, 2);
    assert.match(mauvais.sortie, /refuse les identifiants \(HTTP 401\)/);
    assert.doesNotMatch(mauvais.sortie, /injoignable/, "un refus n'est pas une panne de réseau");
    assert.equal(cop.journal.process.length, 0, "rien n'est demandé sans jeton");
    const quota = await lancer(
      ["--zone", ZONE, "--zmin", "10", "--zmax", "11"],
      environnement(cop.base, dossier),
    );
    assert.equal(quota.code, 2);
    assert.match(quota.sortie, /HTTP 403 : le compte Copernicus refuse la requête/);
    assert.ok(cop.journal.process.length <= 4, "les ouvriers s'arrêtent dès le refus");
    assert.equal(tuilesEcrites(dossier), 0);
  } finally {
    await cop.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("COMPTE INJOIGNABLE (réseau coupé) : dit tout de suite, sans s'acharner tuile par tuile", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  try {
    const debut = Date.now();
    const r = await lancer(["--zone", ZONE, "--zmin", "10", "--zmax", "11"], {
      ...environnement("http://127.0.0.1:1", dossier),
    });
    assert.equal(r.code, 2);
    assert.match(r.sortie, /compte Copernicus injoignable .* vérifier la connexion du poste/);
    assert.ok(Date.now() - debut < 5000, "pas d'essais répétés pour chaque tuile");
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("QUOTA : un lot plus gros qu'un mois de compte gratuit est refusé sans --oui", async () => {
  const grand = ["--zone", "0,20,0,20", "--zmin", "12", "--zmax", "12"];
  // Avec le compte : le quota du compte gratuit. Le garde-fou passe avant le premier jeton.
  const compte = {
    AFRICONTROL_SENTINEL_ID: "client",
    AFRICONTROL_SENTINEL_SECRET: "secret",
    AFRICONTROL_SENTINEL_TOKEN: "http://127.0.0.1:9/jeton",
  };
  const sans = await lancer(grand, compte);
  assert.equal(sans.code, 2);
  assert.match(sans.sortie, /plus que le quota mensuel d'un compte gratuit/);
  const avec = await lancer([...grand, "--oui"], compte);
  assert.equal(avec.code, 2);
  assert.match(avec.sortie, /compte Copernicus injoignable/, "avec --oui, on passe au compte");
  // Sans compte : un très gros lot pour un service public, refusé de même sans --oui.
  const pub = await lancer(grand, { AFRICONTROL_SENTINEL_PUBLIC: PUBLIC_MORT });
  assert.equal(pub.code, 2);
  assert.match(pub.sortie, /un très gros lot pour un service public sans compte/);
  const pubOui = await lancer([...grand, "--oui"], { AFRICONTROL_SENTINEL_PUBLIC: PUBLIC_MORT });
  assert.equal(pubOui.code, 2);
  assert.match(pubOui.sortie, /service public Sentinel-2 injoignable/, "avec --oui, on y va");
});

test("RÉPONSE QUI N'EST PAS UNE IMAGE : comptée en échec, rien d'écrit, code 1", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "mosaique-"));
  const cop = await fauxCopernicus(() => ({ octets: Buffer.from("<html>portail captif</html>") }));
  try {
    const r = await lancer(
      ["--zone", ZONE, "--zmin", "10", "--zmax", "10"],
      environnement(cop.base, dossier),
    );
    assert.equal(r.code, 1);
    assert.match(r.sortie, /la réponse n'est pas une image JPEG/);
    assert.match(r.sortie, /Relancer la même commande reprend/);
    assert.equal(tuilesEcrites(dossier), 0);
  } finally {
    await cop.fermer();
    rmSync(dossier, { recursive: true, force: true });
  }
});
