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
   Garde-fous :
     • une seule fois par compte (marque entreprise.modeleGarageApplique) ;
     • jamais sur un compte qui a déjà sa liste de types ou ses temps de référence ;
     • jamais sur le compte modèle lui-même.
   ═══════════════════════════════════════════════════════════════════════ */
import Donnees from "../models/donnees.js";

const COMPTES_TEST = ["TEST1-26", "TEST2-26"];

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

/* Applique le modèle au compte si besoin. Renvoie true si le compte a été complété.
   doc : document Donnees du compte (ou null s'il n'existe pas encore). */
export async function appliquerModeleGarage(clientId, doc) {
  const ent = doc ? _plain(doc.entreprise) : {};
  if (ent.modeleGarageApplique) return false;
  if (Array.isArray(ent.typesOperation) || _nonVide(ent.tempsReference)) return false;

  const trouve = await lireModele(clientId);
  if (!trouve) return false;

  const maj = {
    "entreprise.typesOperation": trouve.modele.typesOperation,
    "entreprise.tempsReference": trouve.modele.tempsReference,
    "entreprise.modeleGarageApplique": { depuis: trouve.code, le: new Date().toISOString() },
    updatedAt: new Date()
  };
  if (trouve.modele.tauxMO && !_nonVide(ent.tauxMO)) maj["entreprise.tauxMO"] = trouve.modele.tauxMO;

  if (doc && doc._id) {
    await Donnees.updateOne({ _id: doc._id }, { $set: maj });
  } else {
    await Donnees.updateOne({ clientId }, { $set: maj }, { upsert: true });
  }
  console.log(`Modèle garage ${trouve.code} recopié dans ${clientId} (${Object.keys(trouve.modele.tempsReference).length} temps de référence)`);
  return true;
}
