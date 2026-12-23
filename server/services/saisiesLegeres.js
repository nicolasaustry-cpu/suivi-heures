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
