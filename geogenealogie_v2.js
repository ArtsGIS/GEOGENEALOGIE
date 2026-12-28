/* V2 : imagettes signées, propositions, formulaires, mock local. */
(function () {
  "use strict";

  function estMock() {
    const p = new URLSearchParams(location.search);
    return p.get("mock") === "1" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  }

  function estCouple(nom) {
    return /couple/i.test(String(nom || ""));
  }

  function choisirMedaillonsCarte(evenements) {
    const par = new Map();
    for (const e of evenements) {
      const id = String(e.id_personne);
      if (!par.has(id)) par.set(id, []);
      par.get(id).push(e);
    }
    const ok = new Map();
    for (const [pid, evs] of par) {
      const individuels = evs.filter((e) => e.photo_medaillon && !estCouple(e.photo_medaillon) && String(e.type_evt).toLowerCase() !== "mariage");
      const vie = individuels.filter((e) => ["residence", "deces"].includes(String(e.type_evt).toLowerCase()));
      if (vie.length) {
        ok.set(String(vie[0].id_evt), pid);
        continue;
      }
      const reserve = individuels.filter((e) => String(e.loc_type || "").toLowerCase() === "reserve" || String(e.precision || "").toLowerCase() === "reserve");
      if (reserve.length) ok.set(String(reserve[0].id_evt), pid);
    }
    return ok;
  }

  let ctx = null;
  let propositions = [];
  let medias = [];
  let urls = new Map();
  let ficheId = null;

  function nomAuteur(id) {
    if (ctx && ctx.auteurs && ctx.auteurs.has(id)) return ctx.auteurs.get(id);
    return "membre";
  }

  function nomPersonne(id) {
    const p = (ctx && ctx.personnes || []).find((x) => String(x.id_personne) === String(id));
    if (!p) return "personne " + id;
    return [p.prenoms, p.nom].filter(Boolean).join(" ") || ("personne " + id);
  }

  async function signerLot(client, paths) {
    const out = new Map();
    const locaux = paths.filter((p) => String(p).startsWith("data:"));
    locaux.forEach((p) => out.set(p, p));
    const distants = paths.filter((p) => p && !String(p).startsWith("data:"));
    if (!distants.length || !client || !client.storage) return out;
    const bucket = client.storage.from("geogenealogie-media");
    if (typeof bucket.createSignedUrls === "function") {
      const { data, error } = await bucket.createSignedUrls(distants, 3600);
      if (!error && data) {
        data.forEach((row) => {
          if (row && row.signedUrl) out.set(row.path, row.signedUrl);
        });
      }
    } else {
      for (const path of distants) {
        const { data } = await bucket.createSignedUrl(path, 3600);
        if (data && data.signedUrl) out.set(path, data.signedUrl);
      }
    }
    return out;
  }

  function rattacherFichier(nom) {
    const base = String(nom || "").split("/").pop();
    let m = base.match(/^geogenealogie_medaillon_couple_(\d+)_(\d+)_rond\.png$/i);
    if (m) return { couple: true, ids: [m[1], m[2]], fichier: base };
    m = base.match(/^geogenealogie_medaillon_(\d+)_rond\.png$/i);
    if (m) return { couple: false, ids: [m[1]], fichier: base };
    return null;
  }

  async function chargerAnnexes() {
    if (!ctx || !ctx.client) return;
    const client = ctx.client;
    try {
      const pr = await client.from("geogenealogie_propositions").select("*");
      propositions = (pr.data || []).filter((p) => p.statut === "en_attente" || p.statut === "acceptee");
    } catch (e) {
      propositions = [];
    }
    try {
      const md = await client.from("geogenealogie_medias").select("*");
      medias = md.data || [];
    } catch (e) {
      medias = [];
    }
    try {
      const au = await client.from("family_members").select("user_id, display_name");
      ctx.auteurs = new Map((au.data || []).map((m) => [m.user_id, m.display_name]));
    } catch (e) {
      ctx.auteurs = new Map();
    }
    const paths = medias.map((m) => m.storage_path).filter(Boolean);
    const signed = await signerLot(client, paths);
    urls = new Map();
    for (const m of medias) {
      const u = signed.get(m.storage_path) || (String(m.storage_path || "").startsWith("data:") ? m.storage_path : "");
      if (!u) continue;
      const ids = String(m.titre || "").split(",").filter(Boolean);
      if (estCouple(m.titre) || estCouple(m.storage_path)) {
        const cibles = ids.length ? ids : [String(m.id_personne)];
        cibles.forEach((id) => urls.set("couple:" + id, u));
      } else if (m.id_personne != null) {
        urls.set("pers:" + m.id_personne, u);
      }
    }
  }

  function urlPersonne(id) { return urls.get("pers:" + id) || ""; }
  function urlCouple(id) { return urls.get("couple:" + id) || ""; }

  function enAttente() {
    return propositions.filter((p) => p.statut === "en_attente");
  }

  window.geogenealogieDecorCarte = function (evenements) {
    const ok = choisirMedaillonsCarte(evenements);
    const attente = enAttente().filter((p) => p.action !== "suppression");
    const out = evenements.map((e) => {
      const copie = Object.assign({}, e, { photo_url: "", medaillon_url: "", propose: false, titre: e.titre || "" });
      if (ok.has(String(e.id_evt))) copie.medaillon_url = urlPersonne(e.id_personne);
      return copie;
    });
    for (const p of attente) {
      const payload = p.payload || {};
      const auteur = "Proposé par " + nomAuteur(p.author_id);
      if (p.action === "correction") {
        for (const e of out) {
          const memeEvt = p.id_evt != null && String(e.id_evt) === String(p.id_evt);
          if (!memeEvt) continue;
          e.propose = true;
          e.titre = auteur;
          if (payload.latitude != null && payload.longitude != null) {
            e.latitude = Number(payload.latitude);
            e.longitude = Number(payload.longitude);
          }
        }
      }
      if (p.action === "ajout" && payload.type === "parent" && payload.latitude != null) {
        /* pas de point dédié */
      }
    }
    return { evenements: out };
  };

  function decorerArbre() {
    if (!ctx) return;
    const attente = enAttente().filter((p) => p.action !== "suppression");
    document.querySelectorAll("#arbre .case").forEach((g) => {
      const id = g.dataset.id;
      if (String(id).startsWith("prop-")) return;
      const url = urlPersonne(id);
      const props = attente.filter((p) => String(p.id_personne) === String(id) || String((p.payload || {}).id_enfant) === String(id));
      g.classList.toggle("propose", props.some((p) => p.action === "correction"));
      if (props.length) {
        const titre = document.createElementNS("http://www.w3.org/2000/svg", "title");
        titre.textContent = props.map((p) => "Proposé par " + nomAuteur(p.author_id)).join(" · ");
        g.appendChild(titre);
      }
      if (url && !g.querySelector("image")) {
        const img = document.createElementNS("http://www.w3.org/2000/svg", "image");
        img.setAttribute("href", url);
        img.setAttribute("x", "112");
        img.setAttribute("y", "8");
        img.setAttribute("width", "30");
        img.setAttribute("height", "30");
        g.appendChild(img);
      }
    });
    const svg = document.querySelector("#arbre svg");
    if (!svg) return;
    svg.querySelectorAll(".case-proposee").forEach((n) => n.remove());
    const ajouts = attente.filter((p) => p.action === "ajout" && (p.payload || {}).type === "parent");
    if (!ajouts.length) return;

    function posDe(el) {
      const tr = el.getAttribute("transform") || "";
      const m = tr.match(/translate\(([\-\d.]+),\s*([\-\d.]+)\)/);
      return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 20, y: 20 };
    }
    function boites() {
      return [...svg.querySelectorAll(".case, .case-proposee")].filter((el) => el.tagName.toLowerCase() === "g").map((el) => {
        const p0 = posDe(el);
        return { x: p0.x, y: p0.y, w: 148, h: 54 };
      });
    }
    function chevauche(a, b) {
      return a.x < b.x + b.w + 8 && a.x + a.w + 8 > b.x && a.y < b.y + b.h + 4 && a.y + a.h + 4 > b.y;
    }

    const plans = [];
    for (const p of ajouts) {
      const payload = p.payload || {};
      const enfant = svg.querySelector('.case[data-id="' + String(payload.id_enfant || p.id_personne) + '"]');
      if (!enfant) continue;
      const c = posDe(enfant);
      plans.push({ p, payload, cx: c.x, cy: c.y, y: c.y - 132 });
    }
    if (!plans.length) return;

    const minY = Math.min(...plans.map((pl) => pl.y));
    const marge = 16;
    const delta = minY < marge ? marge - minY : 0;
    if (delta > 0 && svg.dataset.decaleHaut !== "1") {
      const wrap = document.createElementNS("http://www.w3.org/2000/svg", "g");
      wrap.setAttribute("transform", "translate(0," + delta + ")");
      wrap.setAttribute("class", "arbre-contenu");
      [...svg.childNodes].forEach((n) => wrap.appendChild(n));
      svg.appendChild(wrap);
      svg.dataset.decaleHaut = "1";
      svg.dataset.deltaHaut = String(delta);
      const vb0 = (svg.getAttribute("viewBox") || "0 0 800 400").split(/\s+/).map(Number);
      svg.setAttribute("viewBox", vb0[0] + " " + vb0[1] + " " + vb0[2] + " " + (vb0[3] + delta));
      svg.setAttribute("height", String(vb0[3] + delta));
    }
    const dy = Number(svg.dataset.deltaHaut || 0);

    for (const pl of plans) {
      const y = pl.y + dy;
      const cy = pl.cy + dy;
      let x = pl.cx;
      const occupees = boites();
      const candidats = [pl.cx];
      for (let k = 1; k < 8; k++) {
        candidats.push(pl.cx + k * 166);
        candidats.push(pl.cx - k * 166);
      }
      const libre = candidats.find((cx) => cx >= 8 && !occupees.some((b) => chevauche({ x: cx, y: y, w: 148, h: 54 }, b)));
      if (libre != null) x = libre;
      else {
        const droite = occupees.filter((b) => Math.abs(b.y - y) < 8).map((b) => b.x + b.w + 18);
        x = Math.max(8, pl.cx, ...droite);
      }

      const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.setAttribute("class", "case-proposee propose");
      g.dataset.id = "prop-" + pl.p.id;
      g.setAttribute("transform", "translate(" + x + "," + y + ")");
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.setAttribute("width", "176");
      rect.setAttribute("height", "54");
      rect.setAttribute("rx", "6");
      g.appendChild(rect);
      const texte = document.createElementNS("http://www.w3.org/2000/svg", "text");
      texte.setAttribute("x", "12");
      texte.setAttribute("y", "24");
      texte.setAttribute("class", "nom");
      const nouveau = pl.payload.nouveau || {};
      texte.textContent = pl.payload.id_parent ? nomPersonne(pl.payload.id_parent) : [nouveau.prenoms, nouveau.nom].filter(Boolean).join(" ") || "Parent proposé";
      g.appendChild(texte);
      const par = document.createElementNS("http://www.w3.org/2000/svg", "text");
      par.setAttribute("x", "12");
      par.setAttribute("y", "42");
      par.setAttribute("class", "annee");
      par.textContent = "Proposé par " + nomAuteur(pl.p.author_id);
      g.appendChild(par);
      const lien = document.createElementNS("http://www.w3.org/2000/svg", "path");
      lien.setAttribute("class", "lien case-proposee");
      const x1 = x + 74;
      const y1 = y + 54;
      const x2 = pl.cx + 74;
      const y2 = cy;
      const ym = (y1 + y2) / 2;
      lien.setAttribute("d", "M" + x1 + " " + y1 + " C" + x1 + " " + ym + " " + x2 + " " + ym + " " + x2 + " " + y2);
      lien.setAttribute("stroke", "#E0662A");
      lien.setAttribute("stroke-dasharray", "4 3");
      lien.setAttribute("fill", "none");
      svg.appendChild(lien);
      svg.appendChild(g);
    }
    const vb = (svg.getAttribute("viewBox") || "0 0 800 400").split(/\s+/).map(Number);
    let droite = vb[2] || 800;
    svg.querySelectorAll(".case-proposee").forEach((el) => {
      if (el.tagName.toLowerCase() !== "g") return;
      droite = Math.max(droite, posDe(el).x + 176 + 16);
    });
    if (droite > vb[2]) {
      svg.setAttribute("viewBox", vb[0] + " " + vb[1] + " " + droite + " " + vb[3]);
      svg.setAttribute("width", String(droite));
    }
  }

  window.geogenealogieApresArbre = function () {
    decorerArbre();
  };

  function champ(label, el) {
    const l = document.createElement("label");
    l.className = "v2-champ";
    l.appendChild(document.createTextNode(label));
    l.appendChild(el);
    return l;
  }

  function montrerErreur(box, texte) {
    let e = box.querySelector(".v2-erreur");
    if (!e) {
      e = document.createElement("p");
      e.className = "v2-erreur";
      box.appendChild(e);
    }
    e.textContent = texte || "";
  }

  async function geocoder(lieu) {
    const q = String(lieu || "").trim();
    if (!q) return null;
    const url = "https://geo.api.gouv.fr/communes?nom=" + encodeURIComponent(q) + "&fields=nom,code,centre&boost=population&limit=1";
    const res = await fetch(url);
    if (!res.ok) throw new Error("Géocodage impossible");
    const data = await res.json();
    if (!data || !data.length || !data[0].centre) return null;
    const c = data[0].centre.coordinates;
    return { commune: data[0].nom, code_insee: data[0].code, longitude: c[0], latitude: c[1] };
  }

  function formulaireParent(id, box) {
    const form = document.createElement("form");
    form.className = "v2-form";
    const role = document.createElement("select");
    role.innerHTML = '<option value="pere">Père</option><option value="mere">Mère</option>';
    const existant = document.createElement("select");
    const vide = document.createElement("option");
    vide.value = "";
    vide.textContent = "Nouvelle personne";
    existant.appendChild(vide);
    for (const p of ctx.personnes || []) {
      if (String(p.id_personne) === String(id)) continue;
      const o = document.createElement("option");
      o.value = String(p.id_personne);
      o.textContent = nomPersonne(p.id_personne);
      existant.appendChild(o);
    }
    const nom = document.createElement("input");
    const prenoms = document.createElement("input");
    const annee = document.createElement("input");
    annee.type = "number";
    form.appendChild(champ("Rôle", role));
    form.appendChild(champ("Parent", existant));
    form.appendChild(champ("Nom", nom));
    form.appendChild(champ("Prénoms", prenoms));
    form.appendChild(champ("Année", annee));
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = "Envoyer la proposition";
    form.appendChild(ok);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const payload = { type: "parent", id_enfant: Number(id), role: role.value };
      if (existant.value) payload.id_parent = Number(existant.value);
      else payload.nouveau = { nom: nom.value.trim(), prenoms: prenoms.value.trim(), annee: annee.value ? Number(annee.value) : null };
      const { error } = await ctx.client.from("geogenealogie_propositions").insert({
        cible_type: "personne",
        action: "ajout",
        id_personne: Number(id),
        payload,
        statut: "en_attente"
      });
      if (error) { montrerErreur(form, "Proposition non enregistrée."); return; }
      await rafraichir();
    });
    box.appendChild(form);
  }

  function formulaireModif(id, box) {
    const form = document.createElement("form");
    form.className = "v2-form";
    const evt = document.createElement("select");
    const evts = (ctx.donnees.evenements || []).filter((e) => String(e.id_personne) === String(id));
    for (const e of evts) {
      const o = document.createElement("option");
      o.value = String(e.id_evt);
      o.textContent = (e.type_evt || "événement") + (e.annee ? " · " + e.annee : "");
      evt.appendChild(o);
    }
    const date = document.createElement("input");
    const lieu = document.createElement("input");
    const info = document.createElement("input");
    form.appendChild(champ("Événement", evt));
    form.appendChild(champ("Date", date));
    form.appendChild(champ("Lieu", lieu));
    form.appendChild(champ("Info", info));
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = "Envoyer la modification";
    form.appendChild(ok);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!evt.value) { montrerErreur(form, "Choisissez un événement."); return; }
      let geo = null;
      try { geo = await geocoder(lieu.value); }
      catch (err) { montrerErreur(form, "Géocodage impossible."); return; }
      const payload = {
        type: "modification",
        date_evt: date.value.trim(),
        commune: geo ? geo.commune : lieu.value.trim(),
        info: info.value.trim()
      };
      if (geo) {
        payload.latitude = geo.latitude;
        payload.longitude = geo.longitude;
        payload.code_insee = geo.code_insee;
      }
      const { error } = await ctx.client.from("geogenealogie_propositions").insert({
        cible_type: "evenement",
        action: "correction",
        id_personne: Number(id),
        id_evt: Number(evt.value),
        payload,
        statut: "en_attente"
      });
      if (error) { montrerErreur(form, "Proposition non enregistrée."); return; }
      await rafraichir();
    });
    box.appendChild(form);
  }

  function formulaireSuppression(id, box) {
    const form = document.createElement("form");
    form.className = "v2-form";
    const cible = document.createElement("select");
    cible.innerHTML = '<option value="personne">Personne</option><option value="evenement">Événement</option>';
    const evt = document.createElement("select");
    for (const e of (ctx.donnees.evenements || []).filter((x) => String(x.id_personne) === String(id))) {
      const o = document.createElement("option");
      o.value = String(e.id_evt);
      o.textContent = (e.type_evt || "événement") + (e.annee ? " · " + e.annee : "");
      evt.appendChild(o);
    }
    form.appendChild(champ("Cible", cible));
    form.appendChild(champ("Événement", evt));
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = "Proposer la suppression";
    form.appendChild(ok);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const row = {
        cible_type: cible.value,
        action: "suppression",
        id_personne: Number(id),
        payload: { type: "suppression" },
        statut: "en_attente"
      };
      if (cible.value === "evenement") row.id_evt = Number(evt.value);
      const { error } = await ctx.client.from("geogenealogie_propositions").insert(row);
      if (error) { montrerErreur(form, "Proposition non enregistrée."); return; }
      await rafraichir();
    });
    box.appendChild(form);
  }

  function libelleEvenement(type) {
    const t = String(type || "").toLowerCase();
    if (t === "deces") return "décès";
    if (t === "residence") return "résidence";
    if (t === "mariage") return "mariage";
    if (t === "naissance") return "naissance";
    return "événement";
  }

  function deEvenement(type) {
    const lib = libelleEvenement(type);
    if (lib === "événement") return "de l'événement";
    return "de " + lib;
  }

  function resumeProposition(p) {
    const payload = p.payload || {};
    const enfantId = payload.id_enfant || p.id_personne;
    const enfant = nomPersonne(enfantId);
    if (p.action === "ajout" && payload.type === "parent") {
      const role = payload.role === "mere" ? "mère" : payload.role === "pere" ? "père" : "parent";
      const existant = payload.id_parent != null && payload.id_parent !== "";
      const qui = existant
        ? nomPersonne(payload.id_parent)
        : [payload.nouveau && payload.nouveau.prenoms, payload.nouveau && payload.nouveau.nom].filter(Boolean).join(" ") || "personne nouvelle";
      const prefixe = existant
        ? (role === "mère" ? "Mère existante" : role === "père" ? "Père existant" : "Parent existant")
        : (role === "mère" ? "Nouvelle mère" : role === "père" ? "Nouveau père" : "Nouveau parent");
      return prefixe + " de " + enfant + " : " + qui;
    }
    const evt = (ctx && ctx.donnees && ctx.donnees.evenements || []).find((e) => String(e.id_evt) === String(p.id_evt));
    const type = evt ? evt.type_evt : "";
    const qui = nomPersonne(p.id_personne != null ? p.id_personne : (evt && evt.id_personne));
    if (p.action === "suppression") {
      if (p.cible_type === "evenement") return "Suppression de l'événement de " + libelleEvenement(type) + " de " + qui;
      return "Suppression de la personne " + qui;
    }
    if (p.action === "correction") {
      const morceaux = [];
      if (payload.date_evt) morceaux.push("de la date " + deEvenement(type) + " de " + qui + " : " + payload.date_evt);
      if (payload.commune) morceaux.push("du lieu " + deEvenement(type) + " de " + qui + " : " + payload.commune);
      if (payload.info) morceaux.push("de l'info " + deEvenement(type) + " de " + qui + " : " + payload.info);
      if (!morceaux.length) return "Correction " + deEvenement(type) + " de " + qui;
      return morceaux.map((m, i) => (i === 0 ? "Correction " : "correction ") + m).join(" ; ");
    }
    return "Proposition";
  }

  function panneauActions(id) {
    const corps = document.getElementById("commentaires-corps");
    if (!corps) return;
    const ancien = document.getElementById("v2-actions");
    if (ancien) ancien.remove();
    ficheId = id;
    const box = document.createElement("div");
    box.id = "v2-actions";
    const photo = urlPersonne(id);
    const couple = urlCouple(id);
    if (photo) {
      const img = document.createElement("img");
      img.src = photo;
      img.alt = "";
      img.className = "fiche-medaillon";
      box.appendChild(img);
    }
    if (couple) {
      const img = document.createElement("img");
      img.src = couple;
      img.alt = "";
      img.className = "fiche-medaillon";
      box.appendChild(img);
    }
    for (const p of enAttente().filter((x) => String(x.id_personne) === String(id) || String((x.payload || {}).id_enfant) === String(id))) {
      const note = document.createElement("p");
      note.className = "proposition-pointille";
      note.textContent = "Proposé par " + nomAuteur(p.author_id) + " · " + resumeProposition(p);
      box.appendChild(note);
    }
    const b1 = document.createElement("button");
    b1.type = "button";
    b1.textContent = "Proposer un parent";
    b1.addEventListener("click", () => formulaireParent(id, box));
    const b2 = document.createElement("button");
    b2.type = "button";
    b2.textContent = "Proposer une modification";
    b2.addEventListener("click", () => formulaireModif(id, box));
    const b3 = document.createElement("button");
    b3.type = "button";
    b3.textContent = "Proposer une suppression";
    b3.addEventListener("click", () => formulaireSuppression(id, box));
    box.appendChild(b1);
    box.appendChild(b2);
    box.appendChild(b3);

    if (ctx.membre && ctx.membre.role === "admin") {
      const adm = document.createElement("div");
      adm.id = "v2-admin";
      const up = document.createElement("input");
      up.type = "file";
      up.id = "v2-import-lot";
      up.accept = "image/png";
      up.multiple = true;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Importer les médaillons";
      const res = document.createElement("p");
      res.id = "v2-import-resultat";
      btn.addEventListener("click", () => importerLot(up.files, res));
      adm.appendChild(up);
      adm.appendChild(btn);
      adm.appendChild(res);
      const exp = document.createElement("button");
      exp.type = "button";
      exp.textContent = "Exporter les propositions acceptées";
      exp.addEventListener("click", exporterAcceptees);
      adm.appendChild(exp);
      for (const p of enAttente()) {
        const ligne = document.createElement("p");
        ligne.className = "v2-admin-prop";
        ligne.textContent = resumeProposition(p) + " · Proposé par " + nomAuteur(p.author_id) + " ";
        const ok = document.createElement("button");
        ok.type = "button";
        ok.textContent = "Valider";
        ok.addEventListener("click", () => valider(p.id, ligne));
        const no = document.createElement("button");
        no.type = "button";
        no.textContent = "Refuser";
        no.addEventListener("click", () => refuser(p.id, ligne));
        ligne.appendChild(ok);
        ligne.appendChild(no);
        adm.appendChild(ligne);
      }
      box.appendChild(adm);
    }
    corps.insertBefore(box, corps.firstChild);
  }

  async function importerLot(files, res) {
    const liste = Array.from(files || []);
    let ok = 0, ignores = 0, erreurs = 0;
    const existants = new Set(medias.map((m) => String(m.storage_path || "").split("/").pop()));
    for (const file of liste) {
      const lien = rattacherFichier(file.name);
      if (!lien) { ignores++; continue; }
      if (existants.has(lien.fichier)) { ignores++; continue; }
      const path = ctx.sessionUid + "/" + lien.fichier;
      const up = await ctx.client.storage.from("geogenealogie-media").upload(path, file, { upsert: false });
      if (up.error) { erreurs++; continue; }
      const { error } = await ctx.client.from("geogenealogie_medias").insert({
        kind: "photo",
        id_personne: Number(lien.ids[0]),
        storage_path: path,
        mime_type: file.type || "image/png",
        taille_octets: file.size,
        titre: lien.couple ? "couple:" + lien.ids.join(",") : "medaillon"
      });
      if (error) { erreurs++; continue; }
      existants.add(lien.fichier);
      ok++;
    }
    res.textContent = ok + " importée(s), " + ignores + " ignorée(s), " + erreurs + " erreur(s).";
    await rafraichir();
  }

  async function exporterAcceptees() {
    const { data, error } = await ctx.client.from("geogenealogie_propositions").select("*");
    if (error) return;
    const rows = (data || []).filter((p) => p.statut === "acceptee");
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "geogenealogie_propositions_acceptees.json";
    a.click();
  }

  async function valider(id, ligne) {
    const { data, error } = await ctx.client.rpc("geogenealogie_appliquer_proposition", { p_id: id });
    if (error || (data && data.ok === false)) {
      ligne.appendChild(document.createTextNode(" Échec de validation."));
      return;
    }
    if (typeof window.geogenealogieRechargerDonnees === "function" && !estMock()) {
      await window.geogenealogieRechargerDonnees();
    } else {
      await rafraichir();
    }
  }

  async function refuser(id, ligne) {
    const { data, error } = await ctx.client.rpc("geogenealogie_refuser_proposition", { p_id: id });
    if (error || (data && data.ok === false)) {
      ligne.appendChild(document.createTextNode(" Échec du refus."));
      return;
    }
    await rafraichir();
  }

  async function rafraichir() {
    await chargerAnnexes();
    decorerArbre();
    if (typeof window.geogenealogieRedessinerCarte === "function") await window.geogenealogieRedessinerCarte();
    if (ficheId) panneauActions(ficheId);
  }

  window.geogenealogieApresDonnees = async function (info) {
    ctx = info;
    await chargerAnnexes();
    decorerArbre();
    if (typeof window.geogenealogieRedessinerCarte === "function") await window.geogenealogieRedessinerCarte();
    const corps = document.getElementById("commentaires-corps");
    if (corps && !corps.dataset.v2obs) {
      corps.dataset.v2obs = "1";
      const obs = new MutationObserver(() => {
        if (document.getElementById("v2-actions")) return;
        const sel = window.geogenealogieSelectionCible;
        if (sel) panneauActions(sel);
      });
      obs.observe(corps, { childList: true });
    }
  };

  async function demarrerMock(api) {
    const svg = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#1E6FB8"/><circle cx="32" cy="26" r="10" fill="#fff"/><ellipse cx="32" cy="48" rx="16" ry="10" fill="#fff"/></svg>');
    const personnes = [
      { id_personne: "1", nom: "A", prenoms: "Personne", sexe: "F", generation: 1, branche_gp: "Proband", annee: 2000, couleur: "#0A2F5C", id_pere: "2", id_mere: "3" },
      { id_personne: "2", nom: "B", prenoms: "Personne", sexe: "M", generation: 2, branche_gp: "Branche nord", annee: 1970, couleur: "#1E6FB8" },
      { id_personne: "3", nom: "C", prenoms: "Personne", sexe: "F", generation: 2, branche_gp: "Branche sud", annee: 1972, couleur: "#E0662A" }
    ];
    const evenements = [
      { id_evt: 1, id_personne: 1, type_evt: "naissance", latitude: 49.49, longitude: 0.11, couleur: "#0A2F5C", loc_type: "reel" },
      { id_evt: 2, id_personne: 1, type_evt: "residence", latitude: 49.51, longitude: 0.16, couleur: "#0A2F5C", loc_type: "reel", photo_medaillon: "geogenealogie_medaillon_1_rond.png" },
      { id_evt: 3, id_personne: 2, type_evt: "deces", latitude: 49.42, longitude: 0.23, couleur: "#1E6FB8", loc_type: "reel", photo_medaillon: "geogenealogie_medaillon_2_rond.png" },
      { id_evt: 4, id_personne: 3, type_evt: "mariage", latitude: 49.38, longitude: 0.05, couleur: "#E0662A", loc_type: "reel" },
      { id_evt: 5, id_personne: 3, type_evt: "naissance", latitude: 49.36, longitude: 0.02, couleur: "#E0662A", loc_type: "reserve", precision: "reserve", photo_medaillon: "geogenealogie_medaillon_3_rond.png" }
    ];
    const store = {
      propositions: [
        { id: "p1", author_id: "u2", cible_type: "personne", action: "correction", id_personne: 2, id_evt: 3, payload: { type: "modification", commune: "Lieu fictif" }, statut: "en_attente" },
        { id: "p2", author_id: "u2", cible_type: "personne", action: "ajout", id_personne: 1, payload: { type: "parent", id_enfant: 1, role: "pere", nouveau: { nom: "D", prenoms: "Personne", annee: 1940 } }, statut: "en_attente" }
      ],
      medias: [
        { id_personne: 1, kind: "photo", storage_path: svg, titre: "medaillon" },
        { id_personne: 2, kind: "photo", storage_path: svg, titre: "medaillon" },
        { id_personne: 1, kind: "photo", storage_path: svg, titre: "couple:1,3" }
      ]
    };
    function rows(table) {
      if (table === "geogenealogie_propositions") return store.propositions;
      if (table === "geogenealogie_medias") return store.medias;
      if (table === "family_members") return [{ user_id: "u1", display_name: "Admin démo" }, { user_id: "u2", display_name: "Membre démo" }];
      return [];
    }
    const client = {
      from(table) {
        const q = {
          select() { return q; },
          eq() { return q; },
          order() { return q; },
          then(res, rej) { return Promise.resolve({ data: rows(table), error: null }).then(res, rej); },
          insert(row) {
            if (table === "geogenealogie_propositions") {
              store.propositions.push(Object.assign({ id: "p" + (store.propositions.length + 1), author_id: "u1", statut: "en_attente" }, row));
            }
            if (table === "geogenealogie_medias") store.medias.push(row);
            return Promise.resolve({ error: null });
          }
        };
        return q;
      },
      rpc(name, args) {
        const p = store.propositions.find((x) => x.id === args.p_id);
        if (p && name === "geogenealogie_appliquer_proposition") p.statut = "acceptee";
        if (p && name === "geogenealogie_refuser_proposition") p.statut = "refusee";
        return Promise.resolve({ data: { ok: true }, error: null });
      },
      storage: {
        from() {
          return {
            createSignedUrls(paths) {
              return Promise.resolve({ data: paths.map((path) => ({ path, signedUrl: String(path).startsWith("data:") ? path : svg })), error: null });
            },
            createSignedUrl(path) {
              return Promise.resolve({ data: { signedUrl: String(path).startsWith("data:") ? path : svg }, error: null });
            },
            upload() { return Promise.resolve({ error: null }); }
          };
        }
      }
    };
    api.setDonnees({
      personnes,
      donnees: { evenements, filiation: [{ id_parent: 2, id_enfant: 1, id_evt_parent: 3, id_evt_enfant: 1 }, { id_parent: 3, id_enfant: 1, id_evt_parent: 5, id_evt_enfant: 1 }], conjoint: [], vie: [] },
      membre: { role: "admin", display_name: "Admin démo", is_member: true },
      sessionUid: "u1",
      client
    });
    document.body.classList.remove("avant-acces");
    const auth = document.getElementById("ecran-auth");
    if (auth) auth.hidden = true;
    await api.apres();
    setStatut("Mock local · données fictives");
  }

  window.geogenealogieV2 = { estMock, choisirMedaillonsCarte, demarrerMock, rattacherFichier };
})();
