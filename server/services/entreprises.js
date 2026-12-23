/* Retrouver UNE entreprise sans relire les plannings de toutes les autres.
   Mêmes comparaisons qu'avant (majuscules et espaces ignorés), mais faites par MongoDB :
   seuls les documents correspondants sont téléchargés. */
import Donnees from "../models/donnees.js";

const _echappe = t => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const _U = s => String(s == null ? "" : s).trim().toUpperCase();

/* Toutes les entreprises portant ce code employé (plusieurs = anomalie, à refuser par l'appelant) */
export async function entreprisesParCode(code) {
  const c = _U(code);
  if (!c) return [];
  const docs = await Donnees.find({ "entreprise.codeEmploye": { $regex: "^\\s*" + _echappe(c) + "\\s*$", $options: "i" } });
  if (docs.length || !/^\d+$/.test(c)) return docs;
  return Donnees.find({ "entreprise.codeEmploye": Number(c) });      // code enregistré comme un nombre
}

/* Entreprises portant cet identifiant client (une seule, sauf doublon de casse) */
export async function entreprisesParClient(clientId) {
  const c = _U(clientId);
  if (!c) return [];
  return Donnees.find({ clientId: { $regex: "^\\s*" + _echappe(c) + "\\s*$", $options: "i" } }).sort({ _id: 1 });
}
