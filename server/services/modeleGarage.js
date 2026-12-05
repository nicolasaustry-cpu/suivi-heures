/* ═══════════════════════════════════════════════════════════════════════
   modeleGarage.js — Liste de départ des temps de référence (option « Client garagiste »)

   La liste est un fichier du serveur : server/data/tempsReferenceGarage.json
   (indépendante de tout compte client). Chaque compte garagiste la reçoit :
     • compte vierge : la liste devient sa liste de types et de temps constructeur ;
     • compte existant, à chaque chargement, sans rien écraser :
         - un type de la liste absent du compte est ajouté ;
         - un temps constructeur (ou un taux) vide est complété ; une valeur déjà
           saisie par le garage n'est JAMAIS remplacée ;
         - chaque type n'est proposé qu'une fois (entreprise.modeleGarageVu) :
           un type que le garage a supprimé ne revient pas.
   Écriture en base seulement s'il y a du nouveau. Le temps constaté reste propre
   à chaque garage.
   ═══════════════════════════════════════════════════════════════════════ */
import Donnees from "../models/donnees.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Liste affichée par défaut tant qu'un compte n'a pas enregistré la sienne (même liste que assets/operations.js)
const TYPES_DEFAUT = ["Entretien", "Vidange", "Amortisseurs", "Freinage", "Pneumatiques",
  "Distribution", "Embrayage", "Climatisation", "Diagnostic", "Carrosserie"];
const _cle = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();

function _plain(o) {
  if (!o || typeof o !== "object") return {};
  return o.toObject ? o.toObject() : o;
}
function _nonVide(o) {
  return !!o && typeof o === "object" && Object.keys(o).length > 0;
}

/* Liste de départ : fichier server/data/tempsReferenceGarage.json, relu à chaque appel
   (léger) pour qu'une liste modifiée soit prise en compte dès le redéploiement. */
const FICHIER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "tempsReferenceGarage.json");
async function lireModele() {
  let brut;
  try { brut = JSON.parse(await readFile(FICHIER, "utf8")); }
  catch (e) { console.error("Liste de départ garage illisible :", e && e.message); return null; }
  const ops = Array.isArray(brut && brut.operations) ? brut.operations : [];
  const temps = {}, types = [];
  ops.forEach(o => {
    const type = String((o && o.type) || "").trim().replace(/\s+/g, " ");
    const h = parseFloat(o && o.constructeur);
    if (!type || types.some(t => _cle(t) === _cle(type))) return;
    types.push(type);
    const t = {};
    if (h > 0) t.constructeur = Math.round(h * 100) / 100;
    if (o.taux) t.taux = o.taux;
    temps[type] = t;
  });
  if (!types.length) return null;
  const modele = { typesOperation: types, tempsReference: temps };
  if (_nonVide(brut.tauxMO)) modele.tauxMO = brut.tauxMO;
  return { code: "liste de départ", modele };
}

/* Met le compte à niveau avec le modèle. Renvoie true si quelque chose a été ajouté.
   doc : document Donnees du compte (ou null s'il n'existe pas encore). */
export async function appliquerModeleGarage(clientId, doc) {
  const ent = doc ? _plain(doc.entreprise) : {};
  const trouve = await lireModele();
  if (!trouve) return false;
  const m = trouve.modele;

  // Types du modèle déjà proposés à ce compte (les comptes complétés par la 1re version l'ont tous reçus)
  const vu = ent.modeleGarageVu && Array.isArray(ent.modeleGarageVu.types) ? ent.modeleGarageVu.types
           : (ent.modeleGarageApplique && Array.isArray(ent.typesOperation) ? ent.typesOperation : []);
  const vus = new Set(vu.map(_cle));

  // Liste de départ : celle du compte ; à défaut la liste par défaut s'il a déjà des temps, sinon celle du modèle
  const vierge = !Array.isArray(ent.typesOperation) && !_nonVide(ent.tempsReference);
  const liste = Array.isArray(ent.typesOperation) ? ent.typesOperation.slice()
              : (vierge ? [] : TYPES_DEFAUT.slice());
  const temps = Object.assign({}, _plain(ent.tempsReference));
  let ajouts = 0;

  m.typesOperation.forEach(type => {
    const k = _cle(type);
    if (!k || vus.has(k)) return;
    vus.add(k);
    let libelle = liste.find(t => _cle(t) === k);
    if (!libelle) { liste.push(type); libelle = type; ajouts++; }
    const src = m.tempsReference[type] || {};
    const cleTemps = Object.keys(temps).find(t => _cle(t) === k) || libelle;
    const r = Object.assign({}, temps[cleTemps]);
    let change = false;
    if ((r.constructeur == null || r.constructeur === "" || !(parseFloat(r.constructeur) > 0)) && src.constructeur != null) { r.constructeur = src.constructeur; change = true; }
    if (!r.taux && src.taux) { r.taux = src.taux; change = true; }
    if (change) { temps[cleTemps] = r; ajouts++; }
  });

  const maj = {};
  if (ajouts) {
    maj["entreprise.typesOperation"] = liste;
    maj["entreprise.tempsReference"] = temps;
  }
  if (m.tauxMO && !_nonVide(ent.tauxMO)) { maj["entreprise.tauxMO"] = m.tauxMO; ajouts++; }
  const vusListe = [...vus];
  const dejaVus = new Set(vu.map(_cle));
  const nouveauxVus = vusListe.some(k => !dejaVus.has(k));
  if (!ajouts && !nouveauxVus) return false;

  maj["entreprise.modeleGarageVu"] = { depuis: trouve.code, types: vusListe, le: new Date().toISOString() };
  if (ajouts) maj.updatedAt = new Date();

  if (doc && doc._id) await Donnees.updateOne({ _id: doc._id }, { $set: maj });
  else await Donnees.updateOne({ clientId }, { $set: maj }, { upsert: true });
  if (ajouts) console.log(`Modèle garage ${trouve.code} → ${clientId} : ${ajouts} ajout(s)`);
  return ajouts > 0;
}
