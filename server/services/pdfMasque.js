// ─────────────────────────────────────────────────────────────
// services/pdfMasque.js — PDF d'un MASQUE de bon d'intervention (vierge)
// ─────────────────────────────────────────────────────────────
// Deux versions, à partir d'un masque (nom, champs, cerfa) :
//   - "client" : le bon tel que le client le verra, VIERGE, à imprimer et
//                remplir à la main (cases à cocher, lignes, cadres photo et
//                signatures). Même en-tête entreprise que le bon rempli.
//   - "fiche"  : la fiche descriptive du masque (usage interne) — liste des
//                champs, type, obligatoire, options, pré-remplissage.
// Renvoie un Buffer (A4). Mêmes couleurs que services/pdfBon.js.
// ─────────────────────────────────────────────────────────────

import PDFDocument from "pdfkit";

const NAVY  = "#0f3a8a";
const AMBRE = "#f59e0b";
const GRIS  = "#64748b";
const TEXTE = "#1e293b";
const BORD  = "#cbd5e1";
const POINT = "#94a3b8";

const M = 42;
const LARG = 595.28 - 2 * M;

const LIB_TYPES = {
  texte: "Texte libre",
  case: "Case Oui / Non",
  liste: "Liste déroulante (un choix)",
  cases_multiples: "Cases à cocher (plusieurs choix)",
  photo: "Photo(s)",
  signature: "Signature",
  datetime: "Date / heure / durée"
};
const LIB_AUTOS = { date: "Date du jour", heureDebut: "Heure de début", heureFin: "Heure de fin", duree: "Durée" };

function estImage(v) {
  return typeof v === "string" && /^data:image\/(png|jpe?g);base64,/i.test(v);
}

/* En-tête commun : logo + coordonnées entreprise à gauche, titre à droite, filet ambre.
   Renvoie l'ordonnée sous le filet. */
function entete(doc, E, titre, sousTitres) {
  const yH = 26;
  const largTitre = LARG * 0.40;
  const largGauche = LARG - largTitre - 12;
  let xTxt = M, yBasLogo = yH;
  if (estImage(E.logo)) {
    try {
      const img = doc.openImage(Buffer.from(E.logo.split(",")[1] || "", "base64"));
      const s = Math.min(140 / img.width, 62 / img.height);
      const w = img.width * s, h = img.height * s;
      doc.image(img, M, yH, { width: w, height: h });
      xTxt = M + w + 14;
      yBasLogo = yH + h;
    } catch (e) { /* logo illisible : ignoré */ }
  }
  const largTxt = Math.max(110, M + largGauche - xTxt);
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(13).text(E.nom || "", xTxt, yH, { width: largTxt });
  const lignes = [
    E.adresse,
    [E.codePostal, E.ville].filter(Boolean).join(" "),
    E.telephone ? "Tél. " + E.telephone : "",
    E.email,
    E.siret ? "SIRET " + E.siret : ""
  ].filter(Boolean);
  doc.fillColor(GRIS).font("Helvetica").fontSize(8.5);
  for (const l of lignes) doc.text(l, xTxt, doc.y + 1, { width: largTxt });
  const yBasTxt = doc.y;

  const xTitre = M + LARG - largTitre;
  doc.fillColor(NAVY).font("Helvetica-Bold").fontSize(15).text(titre, xTitre, yH, { width: largTitre, align: "right" });
  doc.fillColor(GRIS).font("Helvetica").fontSize(10);
  for (const s of sousTitres.filter(Boolean)) doc.text(s, xTitre, doc.y + 2, { width: largTitre, align: "right" });
  const yBasTitre = doc.y;

  const yFilet = Math.max(yBasLogo, yBasTxt, yBasTitre, yH + 40) + 10;
  doc.rect(M, yFilet, LARG, 3).fill(AMBRE);
  return yFilet + 18;
}

/* Pied de page sur toutes les pages. */
function piedDePage(doc, gauche) {
  const n = doc.bufferedPageRange().count;
  for (let i = 0; i < n; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    const y = doc.page.height - M + 6;
    doc.fillColor(GRIS).font("Helvetica").fontSize(8)
       .text(gauche, M, y, { width: LARG * 0.8, lineBreak: false })
       .text(`Page ${i + 1}/${n}`, M + LARG * 0.8, y, { width: LARG * 0.2, align: "right", lineBreak: false });
  }
}

function nouveauDoc(titre, auteur) {
  const doc = new PDFDocument({ size: "A4", margin: M, bufferPages: true, info: { Title: titre, Author: auteur || "Suiv'Heures" } });
  const morceaux = [];
  const fini = new Promise((resolve, reject) => {
    doc.on("data", c => morceaux.push(c));
    doc.on("end", () => resolve(Buffer.concat(morceaux)));
    doc.on("error", reject);
  });
  return { doc, fini };
}

/* ───────────── Version client : bon vierge à remplir à la main ───────────── */
function versionClient(doc, { masque, entreprise, cerfaTitre }) {
  const E = entreprise || {};
  const basPage = () => doc.page.height - M - 20;
  const place = h => { if (doc.y + h > basPage()) doc.addPage(); };

  const ligneVide = (x, y, w) => {
    doc.save().lineWidth(0.6).strokeColor(POINT).dash(1.5, { space: 2 })
       .moveTo(x, y).lineTo(x + w, y).stroke().undash().restore();
  };
  const caseVide = (x, y) => doc.save().lineWidth(0.9).strokeColor(TEXTE).rect(x, y, 9, 9).stroke().restore();

  let y = entete(doc, E, "BON D'INTERVENTION", ["N° ____________", masque.nom]);

  // ── Bloc client / intervention, à compléter ──
  const demi = (LARG - 14) / 2;
  const cadre = (x, titre, libelles) => {
    doc.fillColor(GRIS).font("Helvetica-Bold").fontSize(8).text(titre.toUpperCase(), x + 10, y + 8, { width: demi - 20 });
    let yy = y + 28;
    for (const l of libelles) {
      doc.fillColor(TEXTE).font("Helvetica").fontSize(9.5).text(l, x + 10, yy - 9, { width: 80, lineBreak: false });
      ligneVide(x + 10 + 78, yy + 1, demi - 20 - 78);
      yy += 19;
    }
    return yy;
  };
  const yG = cadre(M, "Client / chantier", ["Client :", "Adresse :", "Ville :", "Téléphone :"]);
  const autos = new Set((masque.champs || []).filter(c => c.type === "datetime").map(c => c.auto));
  const yD = cadre(M + demi + 14, "Intervention", [
    autos.has("date") ? "" : "Date :",
    "Technicien :",
    "Équipement :",
    autos.has("heureDebut") || autos.has("heureFin") ? "" : "Arrivée / départ :"
  ].filter(Boolean));
  const hBloc = Math.max(yG, yD) - y + 2;
  doc.lineWidth(0.8).strokeColor(BORD)
     .roundedRect(M, y, demi, hBloc, 5).stroke()
     .roundedRect(M + demi + 14, y, demi, hBloc, 5).stroke();
  doc.y = y + hBloc + 18;

  // ── Champs ──
  const hauteurRangee = (paire, wCol) => {
    doc.font("Helvetica").fontSize(9.5);
    return Math.max(11, ...paire.map(o => doc.heightOfString(o, { width: wCol - 20 })));
  };
  const LIB_W = 165, XV = M + 175, WV = LARG - 175;
  const signatures = [];
  let aObligatoire = false;

  for (const c of masque.champs || []) {
    if (c.type === "signature") { signatures.push(c); continue; }
    const lib = c.libelle + (c.obligatoire ? " *" : "");
    if (c.obligatoire) aObligatoire = true;

    if (c.type === "photo") {
      place(110);
      doc.fillColor(GRIS).font("Helvetica-Bold").fontSize(9).text(lib, M, doc.y, { width: LARG });
      const y0 = doc.y + 4;
      doc.lineWidth(0.8).strokeColor(BORD).roundedRect(M, y0, LARG, 85, 4).stroke();
      doc.fillColor(POINT).font("Helvetica-Oblique").fontSize(8.5)
         .text("Croquis / photo(s) jointe(s)", M, y0 + 38, { width: LARG, align: "center" });
      doc.y = y0 + 85 + 12;
      continue;
    }

    // Hauteur de la zone de réponse selon le type
    let hRep = 18;
    const opts = c.options || [];
    if (c.type === "texte") hRep = 3 * 16;
    if (c.type === "liste" || c.type === "cases_multiples") {
      hRep = 12;
      for (let i = 0; i < opts.length; i += 2) hRep += hauteurRangee(opts.slice(i, i + 2), WV / 2) + 4;
      if (c.type === "liste" && c.autre) hRep += 18;
      hRep = Math.min(hRep, 300);   // très longues listes : coupure possible entre rangées
    }
    doc.font("Helvetica-Bold").fontSize(9);
    const hLib = doc.heightOfString(lib, { width: LIB_W });
    place(Math.max(hLib, hRep) + 12);

    const y0 = doc.y;
    doc.fillColor(GRIS).font("Helvetica-Bold").fontSize(9).text(lib, M, y0, { width: LIB_W });
    const yLib = doc.y;
    let yFin = y0;

    if (c.type === "texte") {
      for (let i = 0; i < 3; i++) ligneVide(XV, y0 + 10 + i * 16, WV);
      yFin = y0 + 10 + 2 * 16 + 4;
    } else if (c.type === "case") {
      caseVide(XV, y0); doc.fillColor(TEXTE).font("Helvetica").fontSize(9.5).text("Oui", XV + 14, y0, { lineBreak: false });
      caseVide(XV + 60, y0); doc.text("Non", XV + 74, y0, { lineBreak: false });
      yFin = y0 + 12;
    } else if (c.type === "liste" || c.type === "cases_multiples") {
      const wCol = WV / 2;
      doc.fillColor(GRIS).font("Helvetica-Oblique").fontSize(7.5)
         .text(c.type === "liste" ? "Une seule réponse" : "Plusieurs réponses possibles", XV, y0, { width: WV });
      let yy = y0 + 12;
      for (let i = 0; i < opts.length; i += 2) {
        const hRang = hauteurRangee(opts.slice(i, i + 2), wCol);
        if (yy + hRang > basPage()) { doc.addPage(); yy = doc.y; }
        opts.slice(i, i + 2).forEach((o, j) => {
          const x = XV + j * wCol;
          caseVide(x, yy);
          doc.fillColor(TEXTE).font("Helvetica").fontSize(9.5).text(o, x + 14, yy, { width: wCol - 20 });
        });
        yy += hRang + 4;
      }
      if (c.type === "liste" && c.autre) {
        // Choix « Autre : … » : case + ligne à compléter à la main
        if (yy + 14 > basPage()) { doc.addPage(); yy = doc.y; }
        caseVide(XV, yy);
        doc.fillColor(TEXTE).font("Helvetica").fontSize(9.5).text("Autre :", XV + 14, yy, { lineBreak: false });
        ligneVide(XV + 52, yy + 10, WV - 52);
        yy += 18;
      }
      yFin = yy - 4;
    } else if (c.type === "datetime") {
      const modele = c.auto === "heureDebut" || c.auto === "heureFin" ? "____ h ____"
                   : c.auto === "duree" ? "____ h ____ min"
                   : c.auto === "date" ? "____ / ____ / ________"
                   : "____ / ____ / ________     ____ h ____";
      doc.fillColor(TEXTE).font("Helvetica").fontSize(10).text(modele, XV, y0, { width: WV });
      yFin = doc.y;
    }

    doc.y = Math.max(yFin, yLib) + 6;
    doc.moveTo(M, doc.y).lineTo(M + LARG, doc.y).lineWidth(0.4).strokeColor("#e2e8f0").stroke();
    doc.y += 8;
  }

  // ── CERFA éventuel ──
  if (masque.cerfa) {
    place(30);
    const y0 = doc.y + 2;
    caseVide(M, y0);
    doc.fillColor(TEXTE).font("Helvetica").fontSize(9.5)
       .text(`Intervention concernée par le ${cerfaTitre || "CERFA " + masque.cerfa} (formulaire joint)`, M + 14, y0, { width: LARG - 14 });
    doc.y += 10;
  }

  // ── Signatures (nom + date + cadre) ──
  if (signatures.length) {
    const hSig = 80;
    doc.y += 6;
    let yLigne = doc.y;
    signatures.forEach((c, i) => {
      const col = i % 2;
      if (col === 0) {
        if (i > 0) doc.y = yLigne + 40 + hSig + 14;
        place(hSig + 50);
        yLigne = doc.y;
      }
      const x = M + col * (demi + 14);
      doc.fillColor(GRIS).font("Helvetica-Bold").fontSize(9).text(c.libelle + (c.obligatoire ? " *" : ""), x, yLigne, { width: demi });
      doc.fillColor(TEXTE).font("Helvetica").fontSize(8.5).text("Nom :", x, yLigne + 14, { lineBreak: false });
      ligneVide(x + 30, yLigne + 23, demi - 30);
      doc.text("Date :", x, yLigne + 28, { lineBreak: false });
      ligneVide(x + 30, yLigne + 37, demi - 30);
      doc.lineWidth(0.8).strokeColor(BORD).roundedRect(x, yLigne + 42, demi, hSig, 4).stroke();
      if (c.signataire === "client") {
        doc.fillColor(POINT).font("Helvetica-Oblique").fontSize(7.5)
           .text("Précédée de la mention « Bon pour accord »", x + 6, yLigne + 42 + hSig - 12, { width: demi - 12 });
      }
    });
    doc.y = yLigne + 42 + hSig + 10;
  }

  if (aObligatoire) {
    place(16);
    doc.fillColor(GRIS).font("Helvetica-Oblique").fontSize(8).text("* Champ obligatoire", M, doc.y + 4, { width: LARG });
  }

  piedDePage(doc, [E.nom, E.siret ? "SIRET " + E.siret : "", "Bon d'intervention — " + masque.nom].filter(Boolean).join("  ·  "));
}

/* ───────────── Fiche du masque (usage interne) ───────────── */
function versionFiche(doc, { masque, entreprise, cerfaTitre }) {
  const E = entreprise || {};
  const basPage = () => doc.page.height - M - 20;
  const dateFr = d => { const x = d ? new Date(d) : null; return x && !isNaN(x) ? x.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }) : ""; };

  let y = entete(doc, E, "MASQUE DE BON", [masque.nom, masque.actif === false ? "Inactif" : "Actif"]);

  // Résumé
  const champs = masque.champs || [];
  const resume = [
    `${champs.length} champ${champs.length > 1 ? "s" : ""}, dont ${champs.filter(c => c.obligatoire).length} obligatoire(s)`,
    masque.cerfa ? `CERFA proposé : ${cerfaTitre || masque.cerfa}` : "Aucun CERFA associé",
    [dateFr(masque.creeLe) && "Créé le " + dateFr(masque.creeLe), dateFr(masque.modifieLe) && "modifié le " + dateFr(masque.modifieLe)].filter(Boolean).join(", ")
  ].filter(Boolean);
  doc.fillColor(TEXTE).font("Helvetica").fontSize(9.5);
  for (const l of resume) { doc.text(l, M, y, { width: LARG }); y = doc.y + 2; }
  y += 10;

  // Tableau : N° | Libellé | Type | Oblig. | Détails
  const cols = [
    { t: "N°", w: 24 }, { t: "Libellé", w: 170 }, { t: "Type", w: 120 }, { t: "Oblig.", w: 38 }, { t: "Détails", w: LARG - 24 - 170 - 120 - 38 }
  ];
  const enTete = () => {
    doc.rect(M, y, LARG, 18).fill(NAVY);
    let x = M;
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5);
    for (const c of cols) { doc.text(c.t, x + 4, y + 5, { width: c.w - 8, lineBreak: false }); x += c.w; }
    y += 18;
  };
  enTete();

  champs.forEach((c, i) => {
    const details = [];
    if (c.type === "liste" || c.type === "cases_multiples") details.push("Options : " + (c.options || []).join(" · ") + (c.type === "liste" && c.autre ? " · Autre : … (saisie libre)" : ""));
    if (c.type === "datetime") details.push(c.auto ? "Pré-rempli : " + (LIB_AUTOS[c.auto] || c.auto) : "Saisie libre");
    if (c.type === "texte" && c.dictee) details.push("Dictée vocale autorisée");
    if (c.type === "signature") details.push(c.signataire === "client" ? "Signée par le client" : "Signée par le technicien");
    const cells = [String(i + 1), c.libelle, LIB_TYPES[c.type] || c.type, c.obligatoire ? "Oui" : "", details.join("\n")];

    const police = k => [k === 1 ? "Helvetica-Bold" : "Helvetica", k === 4 ? 8.5 : 9];
    const h = Math.max(...cells.map((t, k) => { const [f, z] = police(k); doc.font(f).fontSize(z); return doc.heightOfString(t || " ", { width: cols[k].w - 8 }); })) + 10;
    if (y + h > basPage()) { doc.addPage(); y = M; enTete(); }
    if (i % 2 === 1) doc.rect(M, y, LARG, h).fill("#f8fafc");
    let x = M;
    cells.forEach((t, k) => {
      doc.fillColor(k === 4 ? GRIS : TEXTE).font(police(k)[0]).fontSize(police(k)[1])
         .text(t || "", x + 4, y + 5, { width: cols[k].w - 8 });
      x += cols[k].w;
    });
    doc.moveTo(M, y + h).lineTo(M + LARG, y + h).lineWidth(0.4).strokeColor("#e2e8f0").stroke();
    y += h;
  });
  if (!champs.length) {
    doc.fillColor(GRIS).font("Helvetica-Oblique").fontSize(9).text("Aucun champ.", M, y + 8);
  }

  piedDePage(doc, [E.nom, "Fiche du masque « " + masque.nom + " »"].filter(Boolean).join("  ·  "));
}

/* Point d'entrée. version = "client" (bon vierge) ou "fiche" (description du masque). */
export function genererPdfMasque({ masque, entreprise, version = "client", cerfaTitre = "" }) {
  const titre = version === "fiche" ? `Masque ${masque.nom}` : `Bon d'intervention vierge – ${masque.nom}`;
  const { doc, fini } = nouveauDoc(titre, entreprise?.nom);
  try {
    if (version === "fiche") versionFiche(doc, { masque, entreprise, cerfaTitre });
    else versionClient(doc, { masque, entreprise, cerfaTitre });
    doc.end();
  } catch (e) {
    return Promise.reject(e);
  }
  return fini;
}
