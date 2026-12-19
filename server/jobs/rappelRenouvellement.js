import cron from "node-cron";
import Licence from "../models/licence.js";
import { envoyerMailRappelRenouvellement } from "../services/mail.js";

/* ───────────────────────────────────────────────────────────────
   Rappel de renouvellement — 45 jours avant l'échéance.

   Le contrat est reconduit tacitement par périodes de 6 mois, sauf
   dénonciation écrite 30 jours avant l'échéance : le rappel part à
   J-45 pour laisser au client le temps de changer de formule ou de
   ne pas reconduire avant cette date limite.

   Chaque jour à 9 h 41 (heure de Paris), on cherche les licences :
     • statut « client », actives, avec un e-mail ;
     • dont la date d'expiration tombe dans les 45 prochains jours
       (et à plus de 2 jours) ;
     • dont CETTE échéance n'a pas encore été rappelée.
   Après envoi, la date d'échéance rappelée est inscrite dans
   rappelRenouvellement. Quand l'admin reporte la date d'expiration
   de 6 mois (après paiement), la nouvelle échéance sera rappelée à
   son tour, automatiquement.
   Copie cachée à contact@volitis.net (variable MAIL_COPIE_RAPPELS).
   ─────────────────────────────────────────────────────────────── */

const JOURS_AVANT = 45;
const JOURS_MIN   = 2;
const JOUR_MS     = 24 * 60 * 60 * 1000;

let _enCours = false;

export async function envoyerRappelsRenouvellement() {
  if (_enCours) return { envoyes: 0, erreurs: 0 };
  _enCours = true;
  let envoyes = 0, erreurs = 0;
  try {
    const now = Date.now();
    const licences = await Licence.find({
      statut: "client",
      actif: true,
      email: { $nin: ["", null] },
      dateExpiration: { $gt: new Date(now + JOURS_MIN * JOUR_MS), $lte: new Date(now + JOURS_AVANT * JOUR_MS) },
      $expr: { $ne: [{ $ifNull: ["$rappelRenouvellement", null] }, "$dateExpiration"] }
    });
    for (const l of licences) {
      try {
        const ok = await envoyerMailRappelRenouvellement({
          email: l.email, nomClient: l.nomClient, code: l.codeClient,
          dateExpiration: l.dateExpiration, type: l.type
        });
        if (ok) {
          await Licence.updateOne({ _id: l._id }, { $set: { rappelRenouvellement: l.dateExpiration } });
          envoyes++;
        }
      } catch (err) {
        erreurs++;
        console.error("⚠️  Rappel de renouvellement non envoyé à " + l.codeClient + " : " + err.message);
      }
    }
    if (envoyes || erreurs) console.log(`📧 Rappels de renouvellement : ${envoyes} envoyé(s), ${erreurs} erreur(s)`);
  } catch (err) {
    console.error("⚠️  Job rappel de renouvellement :", err.message);
  } finally {
    _enCours = false;
  }
  return { envoyes, erreurs };
}

export function planifierRappelRenouvellement() {
  cron.schedule("41 9 * * *", envoyerRappelsRenouvellement, { timezone: "Europe/Paris" });
  console.log("⏰ Rappel de renouvellement planifié (chaque jour 9 h 41, Europe/Paris)");
}
