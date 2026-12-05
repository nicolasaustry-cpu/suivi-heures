/* ═══════════════════════════════════════════════════════════════════════
   modeleGarage.js — Temps de référence par défaut des nouveaux comptes garage

   Les types d'opération, les temps constructeur et les libellés des taux T1 à T4
   saisis (ou importés) sur le COMPTE MODÈLE sont recopiés dans chaque compte
   « Client garagiste » qui n'a encore rien paramétré.

   Compte modèle : variable Railway MODELE_GARAGE (code client), sinon le premier
   des comptes test TEST1-26 / TEST2-26 qui possède des temps de référence.
   Les modifications faites ensuite sur le compte modèle profitent donc
   automatiquement aux comptes créés après.

   Ce qui est recopié :
     • typesOperation : la liste des types
     • tempsReference : pour chaque type, uniquement « constructeur » et « taux »
       (le temps constaté et le nombre d'interventions restent propres à chaque garage)
     • tauxMO : les libellés T1 à T4
   Mise à niveau des comptes existants (à chaque chargement, sans rien écraser) :
     • un type du modèle absent du compte est ajouté à sa liste ;
     • un temps constructeur (ou un taux) vide est complété ; une valeur déjà saisie
       par le garage n'est JAMAIS remplacée ;
     • chaque type du modèle n'est proposé qu'une fois (entreprise.modeleGarageVu) :
       un type que le garage a supprimé ne revient pas ;
     • jamais sur le compte modèle lui-même ; écriture seulement s'il y a du nouveau.
   ═══════════════════════════════════════════════════════════════════════ */
import Donnees from "../models/donnees.js";

const COMPTES_TEST = ["TEST1-26", "TEST2-26"];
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

/* Cherche le compte modèle et renvoie ce qu'il faut recopier, ou null */
async function lireModele(clientIdExclu) {
  const env = String(process.env.MODELE_GARAGE || "").trim().toUpperCase();
  const candidats = env ? [env] : COMPTES_TEST;
  for (const code of candidats) {
    if (code === clientIdExclu) continue;
    const doc = await Donnees.findOne({ clientId: code }, { entreprise: 1 }).lean();
    const ent = doc && doc.entreprise ? doc.entreprise : {};
    if (!_nonVide(ent.tempsReference)) continue;

    const temps = {};
    Object.keys(ent.tempsReference).forEach(type => {
      const r = ent.tempsReference[type] || {};
      const t = {};
      if (r.constructeur != null && r.constructeur !== "") t.constructeur = r.constructeur;
      if (r.taux) t.taux = r.taux;
      if (Object.keys(t).length) temps[type] = t;
    });
    if (!_nonVide(temps)) continue;

    const modele = { tempsReference: temps };
    if (Array.isArray(ent.typesOperation) && ent.typesOperation.length) modele.typesOperation = ent.typesOperation.slice();
    else modele.typesOperation = Object.keys(temps);
    if (_nonVide(ent.tauxMO)) modele.tauxMO = ent.tauxMO;
    return { code, modele };
  }
  return null;
}

/* Met le compte à niveau avec le modèle. Renvoie true si quelque chose a été ajouté.
   doc : document Donnees du compte (ou null s'il n'existe pas encore). */
export async function appliquerModeleGarage(clientId, doc) {
  const ent = doc ? _plain(doc.entreprise) : {};
  const trouve = await lireModele(clientId);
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
