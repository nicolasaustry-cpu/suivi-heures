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

function _direct(clientId, mois) {
  return Saisie.find({ clientId, date: { $regex: `^${mois}` } }).sort({ date: 1, salarieNom: 1 }).select("-chantiers.photos").lean();
}

/* Saisies d'un mois ("YYYY-MM"), sans les photos des notes, triées par date puis salarié */
export async function lireMoisSansPhotos(clientId, mois) {
  if (!/^\d{4}-\d{2}$/.test(String(mois || ""))) return _direct(clientId, mois);
  try {
    const cle = clientId + "|" + mois;
    const [index, copie] = await Promise.all([
      // Champs tous présents dans l'index { clientId, date, updatedAt, _id } : aucun document ouvert
      Saisie.find({ clientId, date: { $gte: mois + "-", $lt: mois + "." } }, { _id: 1, date: 1, updatedAt: 1 }).lean(),
      SaisieLegere.findById(cle).lean()
    ]);
    const connues = new Map(((copie && copie.saisies) || []).map(s => [String(s._id), s]));
    const garde = [], aRelire = [];
    index.forEach(i => {
      const s = connues.get(String(i._id));
      if (s && s.date === i.date && _temps(s.updatedAt) === _temps(i.updatedAt)) garde.push(s);
      else aRelire.push(i._id);
    });
    if (!aRelire.length && garde.length === connues.size) return garde.sort(_tri);

    const relues = aRelire.length
      ? await Saisie.find({ _id: { $in: aRelire }, clientId }).select("-chantiers.photos").lean() : [];
    const saisies = garde.concat(relues.filter(s => String(s.date || "").startsWith(mois))).sort(_tri);
    // Enregistrement de la copie en arrière-plan : ne retarde pas la réponse, un échec est sans conséquence
    SaisieLegere.updateOne({ _id: cle }, { $set: { clientId, mois, saisies, majLe: new Date() } }, { upsert: true })
      .catch(e => console.error("[saisies légères]", cle, e.message));
    return saisies;
  } catch (e) {
    console.error("[saisies légères] lecture directe :", e.message);
    return _direct(clientId, mois);
  }
}

/* Saisies d'une année entière, sans photos */
export async function lireAnneeSansPhotos(clientId, annee) {
  const mois = Array.from({ length: 12 }, (_, i) => annee + "-" + String(i + 1).padStart(2, "0"));
  return (await Promise.all(mois.map(m => lireMoisSansPhotos(clientId, m)))).flat();
}
