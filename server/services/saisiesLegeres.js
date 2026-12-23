/* ═══════════════════════════════════════════════════════════════════════
   SAISIES SANS PHOTOS — lecture rapide

   Les photos sont enregistrées DANS les saisies : lire les heures d'un mois obligeait
   MongoDB à relire tout le mois, photos comprises, même quand la page n'en voulait pas.
   → une copie sans photos est gardée par client et par mois (collection « saisieslegeres »).

   La copie n'est jamais crue sur parole : à chaque lecture, on compare la date de
   modification (updatedAt) de chaque saisie, lue dans l'index seul (sans ouvrir les
   documents). Toute saisie nouvelle ou modifiée est relue, toute saisie supprimée est
   retirée. La copie peut être effacée sans risque : elle se reconstruit seule.
   Au moindre problème, lecture directe comme avant.
   ═══════════════════════════════════════════════════════════════════════ */
import mongoose from "mongoose";
import Saisie from "../models/saisies.js";

const schema = new mongoose.Schema({
  _id:      { type: String },                 // "<clientId>|<YYYY-MM>"
  clientId: { type: String, required: true, index: true },
  mois:     { type: String, required: true },
  saisies:  { type: Array, default: [] },     // saisies telles que lues, sans chantiers.photos
  majLe:    { type: Date, default: Date.now }
}, { minimize: false, versionKey: false });

export const SaisieLegere = mongoose.models.SaisieLegere || mongoose.model("SaisieLegere", schema, "saisieslegeres");

const _temps = d => { const t = d ? new Date(d).getTime() : 0; return isNaN(t) ? 0 : t; };
const _tri = (a, b) => String(a.date).localeCompare(String(b.date))
  || (String(a.salarieNom || "") < String(b.salarieNom || "") ? -1 : String(a.salarieNom || "") > String(b.salarieNom || "") ? 1 : 0);

const _estMois = m => /^\d{4}-\d{2}$/.test(String(m || ""));

function _direct(clientId, de, a) {
  return Saisie.find({ clientId, date: { $gte: de + "-", $lt: a + "." } }).sort({ date: 1, salarieNom: 1 }).select("-chantiers.photos").lean();
}

/* Saisies de plusieurs mois ("YYYY-MM" à "YYYY-MM" compris), sans les photos des notes, triées par
   date puis salarié. Deux requêtes en tout, quel que soit le nombre de mois. */
export async function lirePeriodeSansPhotos(clientId, de, a) {
  try {
    const [index, copies] = await Promise.all([
      // Champs tous présents dans l'index { clientId, date, updatedAt, _id } : aucun document ouvert
      Saisie.find({ clientId, date: { $gte: de + "-", $lt: a + "." } }, { _id: 1, date: 1, updatedAt: 1 }).lean(),
      SaisieLegere.find({ clientId, mois: { $gte: de, $lte: a } }).lean()
    ]);
    const parMois = new Map();             // mois → { connues, garde, relues }
    const bloc = m => { if (!parMois.has(m)) parMois.set(m, { connues: new Map(), garde: [], relues: [], relire: false }); return parMois.get(m); };
    copies.forEach(c => { const b = bloc(c.mois); (c.saisies || []).forEach(s => b.connues.set(String(s._id), s)); });
    const aRelire = [];
    index.forEach(i => {
      const b = bloc(String(i.date).slice(0, 7)), s = b.connues.get(String(i._id));
      if (s && s.date === i.date && _temps(s.updatedAt) === _temps(i.updatedAt)) b.garde.push(s);
      else { aRelire.push(i._id); b.relire = true; }
    });
    if (aRelire.length) {
      (await Saisie.find({ _id: { $in: aRelire }, clientId }).select("-chantiers.photos").lean())
        .forEach(s => { const m = String(s.date || "").slice(0, 7); if (m >= de && m <= a) bloc(m).relues.push(s); });
    }
    const tout = [];
    [...parMois.keys()].sort().forEach(m => {
      const b = parMois.get(m), saisies = b.garde.concat(b.relues).sort(_tri);
      tout.push(...saisies);
      if (!b.relire && !b.relues.length && b.garde.length === b.connues.size) return;   // copie déjà à jour
      // Enregistrement de la copie en arrière-plan : ne retarde pas la réponse, un échec est sans conséquence
      const cle = clientId + "|" + m;
      SaisieLegere.updateOne({ _id: cle }, { $set: { clientId, mois: m, saisies, majLe: new Date() } }, { upsert: true })
        .catch(e => console.error("[saisies légères]", cle, e.message));
    });
    return tout;
  } catch (e) {
    console.error("[saisies légères] lecture directe :", e.message);
    return _direct(clientId, de, a);
  }
}

/* Saisies d'un mois ("YYYY-MM") */
export async function lireMoisSansPhotos(clientId, mois) {
  if (_estMois(mois)) return lirePeriodeSansPhotos(clientId, mois, mois);
  return Saisie.find({ clientId, date: { $regex: `^${mois}` } }).sort({ date: 1, salarieNom: 1 }).select("-chantiers.photos").lean();
}

/* Saisies d'une année entière */
export async function lireAnneeSansPhotos(clientId, annee) {
  return lirePeriodeSansPhotos(clientId, annee + "-01", annee + "-12");
}

/* Toutes les saisies du client */
export async function lireToutSansPhotos(clientId) {
  return lirePeriodeSansPhotos(clientId, "0000-00", "9999-99");
}

/* ═══ HEURES SEULES : ce qui sert aux calculs (Prévisionnel, tableau de bord, infobulle) ═══
   Salarié, date, chantier, durées, exclusion : ni notes, ni pièces, ni horodatages. Gardées dans la
   mémoire du serveur. À chaque demande, une seule lecture d'index dit quelles saisies ont été ajoutées,
   modifiées ou supprimées : seules celles-là sont relues. */
const CHAMPS_HEURES = ["salarieId", "salarieNom", "date", "updatedAt", "chantiers.nom", "chantiers.dureeMin",
  "chantiers.deplacement", "chantiers.isPrevisionnel", "chantiers.motifExclu"];
const _projection = prefixe => Object.fromEntries(["_id", ...CHAMPS_HEURES].map(c => [prefixe + c, 1]));
const MAX_CLIENTS = 40, _memoire = new Map();      // clientId → Map(id de saisie → heures seules)

function _compacte(s) {
  return {
    maj: _temps(s.updatedAt), salarieId: s.salarieId, salarieNom: s.salarieNom, date: s.date,
    chantiers: (s.chantiers || []).map(c => {
      const x = { nom: c.nom, dureeMin: c.dureeMin };
      if (c.deplacement) x.deplacement = c.deplacement;
      if (c.isPrevisionnel === false) x.isPrevisionnel = false;
      if (c.motifExclu) x.motifExclu = c.motifExclu;
      return x;
    })
  };
}

// Sans l'index { clientId, date, updatedAt, _id }, chaque lecture rouvrirait les saisies, photos comprises
Saisie.on("index", err => { if (err) console.error("[saisies] index non créé :", err.message); });

/* mesures (facultatif) : reçoit le temps de chaque étape, en ms */
export async function lireHeures(clientId, de, a, mesures = {}) {
  const t0 = Date.now();
  const periode = { clientId, date: { $gte: de + "-", $lt: a + "." } };
  const index = await Saisie.find(periode, { _id: 1, date: 1, updatedAt: 1 }).batchSize(10000).lean();
  mesures.index = Date.now() - t0;

  let mem = _memoire.get(clientId);
  _memoire.delete(clientId);                       // remis en fin de liste : le plus ancien part en premier
  if (!mem || mem.size > 3 * index.length + 5000) mem = new Map();
  _memoire.set(clientId, mem);
  if (_memoire.size > MAX_CLIENTS) _memoire.delete(_memoire.keys().next().value);

  const aJour = i => { const s = mem.get(String(i._id)); return !!s && s.date === i.date && s.maj === _temps(i.updatedAt); };
  let manquantes = index.filter(i => !aJour(i));
  mesures.manquantes = manquantes.length;
  if (manquantes.length) {
    // 1) dans la copie sans photos, réduite par MongoDB aux champs utiles
    let t = Date.now();
    const mois = [...new Set(manquantes.map(i => String(i.date).slice(0, 7)))];
    if (manquantes.length > 5) try {
      (await SaisieLegere.find({ _id: { $in: mois.map(m => clientId + "|" + m) } }, _projection("saisies.")).lean())
        .forEach(c => (c.saisies || []).forEach(s => mem.set(String(s._id), _compacte(s))));
    } catch (e) { console.error("[heures] copie illisible :", e.message); }
    mesures.copie = Date.now() - t;
    // 2) le reste dans les saisies elles-mêmes
    t = Date.now();
    manquantes = index.filter(i => !aJour(i));
    mesures.relues = manquantes.length;
    if (manquantes.length) {
      (await Saisie.find({ _id: { $in: manquantes.map(i => i._id) }, clientId }, _projection("")).lean())
        .forEach(s => mem.set(String(s._id), _compacte(s)));
      // Beaucoup de saisies absentes de la copie : elle est complétée en arrière-plan, pour la prochaine fois
      if (manquantes.length > 20) {
        const m = manquantes.map(i => String(i.date).slice(0, 7)).sort();
        lirePeriodeSansPhotos(clientId, m[0], m[m.length - 1]).catch(() => {});
      }
    }
    mesures.saisies = Date.now() - t;
  }
  mesures.total = Date.now() - t0;
  if (mesures.total > 2000) console.warn("[heures] lecture lente", clientId, JSON.stringify(mesures));
  return index.map(i => mem.get(String(i._id))).filter(Boolean).sort(_tri);
}
