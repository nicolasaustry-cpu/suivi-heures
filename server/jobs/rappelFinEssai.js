import cron from "node-cron";
import Licence from "../models/licence.js";
import Prescripteur from "../models/prescripteur.js";
import { envoyerMailRappelFinEssai } from "../services/mail.js";

/* ───────────────────────────────────────────────────────────────
   Rappel de fin d'essai — 15 jours avant l'expiration.

   Chaque jour à 9 h 37 (heure de Paris), on cherche les licences :
     • statut « essai », actives, avec un e-mail ;
     • dont la date d'expiration tombe dans les 15 prochains jours
       (et n'est pas encore passée) ;
     • qui n'ont pas encore reçu ce rappel (champ rappelFinEssai vide).
   Le mail rappelle la démarche pour confirmer l'abonnement et signer
   le contrat. Il ne part qu'UNE fois par licence : la date d'envoi est
   inscrite dans rappelFinEssai. Un essai prolongé dans l'admin ne
   reçoit donc pas de second rappel (vider le champ pour le relancer).
   Un essai déjà à moins de 15 jours au premier passage du job reçoit
   le rappel ce jour-là (rattrapage), sauf s'il expire dans moins de 2 jours.

   Si le client est rattaché à un prescripteur actif dont l'e-mail est
   renseigné dans l'admin, ce prescripteur reçoit une copie du rappel.
   ─────────────────────────────────────────────────────────────── */

const JOURS_AVANT = 15;
const JOURS_MIN   = 2;    // trop tard pour un rappel utile en dessous
const JOUR_MS     = 24 * 60 * 60 * 1000;

let _enCours = false;

// Prescripteur à mettre en copie, ou null. Une erreur ici ne bloque pas le rappel du client.
async function prescripteurEnCopie(licence) {
  const id = (licence.prescripteur || "").trim().toUpperCase();
  if (!id) return null;
  try {
    const p = await Prescripteur.findOne({ identifiant: id, actif: true }).select("nom email");
    return p && (p.email || "").trim() ? p : null;
  } catch (err) {
    console.warn("Prescripteur " + id + " non lu pour la copie du rappel : " + err.message);
    return null;
  }
}

export async function envoyerRappelsFinEssai() {
  if (_enCours) return { envoyes: 0, erreurs: 0 };
  _enCours = true;
  let envoyes = 0, erreurs = 0;
  try {
    const now = Date.now();
    const licences = await Licence.find({
      statut: "essai",
      actif: true,
      email: { $nin: ["", null] },
      dateExpiration: { $gt: new Date(now + JOURS_MIN * JOUR_MS), $lte: new Date(now + JOURS_AVANT * JOUR_MS) },
      $or: [{ rappelFinEssai: null }, { rappelFinEssai: { $exists: false } }]
    });
    for (const l of licences) {
      try {
        const garage = !!(l.get("options") || {}).garage;
        const presc  = await prescripteurEnCopie(l);
        const ok = await envoyerMailRappelFinEssai({
          email: l.email, nomClient: l.nomClient, code: l.codeClient,
          dateExpiration: l.dateExpiration, garage,
          prescripteurNom: presc?.nom || "", prescripteurEmail: presc?.email || ""
        });
        if (ok) {
          await Licence.updateOne({ _id: l._id }, { $set: { rappelFinEssai: new Date() } });
          envoyes++;
        }
      } catch (err) {
        erreurs++;
        console.error("⚠️  Rappel fin d'essai non envoyé à " + l.codeClient + " : " + err.message);
      }
    }
    if (envoyes || erreurs) console.log(`📧 Rappels fin d'essai : ${envoyes} envoyé(s), ${erreurs} erreur(s)`);
  } catch (err) {
    console.error("⚠️  Job rappel fin d'essai :", err.message);
  } finally {
    _enCours = false;
  }
  return { envoyes, erreurs };
}

export function planifierRappelFinEssai() {
  cron.schedule("37 9 * * *", envoyerRappelsFinEssai, { timezone: "Europe/Paris" });
  console.log("⏰ Rappel fin d'essai planifié (chaque jour 9 h 37, Europe/Paris)");
}
