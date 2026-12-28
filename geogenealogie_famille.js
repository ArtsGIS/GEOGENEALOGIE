/* Espace familial privé ARTSGIS · geogenealogie (V1 : consultation + commentaires).
   La bibliothèque Supabase n'est chargée que hors mode ?demo=1. Aucune donnée nominative n'est embarquée :
   les noms et les couleurs viennent de la base, après connexion et code familial. */

(function () {
  "use strict";

  const SUPABASE_URL = "https://lirtuupgkskpkezaykfg.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_uP4OJXclqyZJFmVt8kFF3A_jyIvWxpf";
  const SUPABASE_LIB = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";

  const elAuth = document.getElementById("ecran-auth");
  const elCode = document.getElementById("ecran-code");
  const elAuthMsg = document.getElementById("auth-message");
  const elCodeMsg = document.getElementById("code-message");
  const elBtnDeconnexion = document.getElementById("btn-deconnexion");
  const elCommentaires = document.getElementById("panneau-commentaires");
  const elCommentairesCorps = document.getElementById("commentaires-corps");
  const elCommentairesTitre = document.getElementById("commentaires-titre");

  let client = null;
  let membre = null;
  let sessionUid = null;
  let donnees = null;
  let couchesGraphiques = null;
  let cibleCommentaire = null;
  let commentaires = [];
  let auteurs = new Map();
  let reponseA = null;
  let editionId = null;
  let appChargee = false;

  function montrer(el, visible) {
    if (el) el.hidden = !visible;
    if (el && el.id === "panneau-commentaires" && window.geogenealogieCarte && window.geogenealogieCarte.invaliderTaille) {
      window.geogenealogieCarte.invaliderTaille();
    }
  }

  function message(el, texte, erreur) {
    if (!el) return;
    el.textContent = texte || "";
    el.classList.toggle("erreur", !!erreur);
  }

  function texteErreurAuth(err) {
    const brut = String((err && (err.message || err.error_description)) || "").toLowerCase();
    if (brut.includes("invalid login")) return "Email ou mot de passe incorrect.";
    if (brut.includes("email not confirmed")) return "Adresse email non confirmée. Ouvrez le lien reçu par email, puis reconnectez-vous.";
    if (brut.includes("already registered") || brut.includes("already been registered")) return "Un compte existe déjà avec cet email. Connectez-vous.";
    if (brut.includes("password") && brut.includes("least")) return "Le mot de passe est trop court (6 caractères minimum).";
    if (brut.includes("rate limit") || brut.includes("too many")) return "Trop de tentatives. Patientez quelques minutes.";
    if (brut.includes("valid email") || brut.includes("invalid email")) return "Adresse email invalide.";
    if (brut.includes("signup is disabled")) return "Les inscriptions sont désactivées.";
    return "La connexion a échoué. Réessayez.";
  }

  function texteErreurCode(code) {
    const table = {
      code_incorrect: "Code familial incorrect.",
      trop_de_tentatives: "Trop de tentatives. Réessayez dans 15 minutes.",
      email_non_confirme: "Adresse email non confirmée. Ouvrez le lien reçu par email.",
      nom_invalide: "Le nom affiché doit contenir entre 1 et 60 caractères.",
      membre_desactive: "Ce compte a été désactivé. Le code familial ne le réactive pas."
    };
    return table[code] || "Le code familial n'a pas pu être validé.";
  }

  function chargerLib() {
    return new Promise((resolve, reject) => {
      if (window.supabase && window.supabase.createClient) {
        resolve(window.supabase);
        return;
      }
      const s = document.createElement("script");
      s.src = SUPABASE_LIB;
      s.async = true;
      s.onload = () => {
        if (window.supabase && window.supabase.createClient) resolve(window.supabase);
        else reject(new Error("Bibliothèque Supabase indisponible"));
      };
      s.onerror = () => reject(new Error("Bibliothèque Supabase indisponible"));
      document.head.appendChild(s);
    });
  }

  function ecranConnexion(texte, erreur) {
    montrer(elAuth, true);
    montrer(elCode, false);
    montrer(elBtnDeconnexion, false);
    document.body.classList.add("avant-acces");
    message(elAuthMsg, texte || "", erreur);
  }

  function ecranCode(texte, erreur) {
    montrer(elAuth, false);
    montrer(elCode, true);
    montrer(elBtnDeconnexion, true);
    document.body.classList.add("avant-acces");
    message(elCodeMsg, texte || "", erreur);
  }

  function ouvrirAppli() {
    montrer(elAuth, false);
    montrer(elCode, false);
    montrer(elBtnDeconnexion, true);
    document.body.classList.remove("avant-acces");
  }

  async function lireStatut() {
    const { data, error } = await client.rpc("my_family_status");
    if (error) throw error;
    return data || {};
  }

  async function appliquerStatut() {
    const statut = await lireStatut();
    if (!statut.signed_in) {
      appChargee = false;
      ecranConnexion("");
      return;
    }
    if (statut.is_member) {
      membre = statut;
      sessionUid = (await client.auth.getUser()).data.user?.id || null;
      ouvrirAppli();
      if (!appChargee) await chargerDonnees();
      return;
    }
    if (statut.display_name) {
      ecranCode("Ce compte n'est plus actif dans l'espace familial.", true);
      return;
    }
    ecranCode("Saisissez le code familial pour accéder à l'espace privé.");
  }

  async function chargerTable(nom, ordre) {
    const { data, error } = await client.from(nom).select("*").order(ordre, { ascending: true });
    if (error) throw error;
    return data || [];
  }

  async function chargerDonnees() {
    setStatut("Chargement des données familiales…");
    const [personnesDb, evenements, filiation, conjoint, vie] = await Promise.all([
      chargerTable("geogenealogie_personnes", "id_personne"),
      chargerTable("geogenealogie_evenements", "id_evt"),
      chargerTable("geogenealogie_filiation", "id_lien"),
      chargerTable("geogenealogie_conjoint", "id_lien"),
      chargerTable("geogenealogie_vie", "id_lien")
    ]);
    donnees = { evenements, filiation, conjoint, vie };
    personnes = personnesDb.map((p) => ({
      id_personne: String(p.id_personne),
      nom: p.nom,
      prenoms: p.prenoms,
      sexe: p.sexe,
      generation: p.generation == null || p.generation === "" ? 0 : Number(p.generation),
      branche_gp: p.branche_gp,
      annee: p.annee,
      est_vivant: p.est_vivant,
      id_pere: p.id_pere == null ? null : String(p.id_pere),
      id_mere: p.id_mere == null ? null : String(p.id_mere),
      id_conjoint: p.id_conjoint == null ? null : String(p.id_conjoint),
      couleur: p.couleur,
      photo_url: p.photo_url,
      photo_medaillon: p.photo_medaillon
    }));
    evenementsMariage = extraireMariages(evenements);
    liens = liensDepuisAttributs(personnes, lireLiens(filiation));
    dessinerArbre();
    setStatut(personnes.length + " personnes");
    elBtnTout.disabled = true;
    await dessinerCarteSupabase();
    appChargee = true;
    document.body.dataset.ready = "1";
    montrer(elCommentaires, true);
    afficherAccueilCommentaires();
    if (typeof window.geogenealogieApresDonnees === "function") {
      await window.geogenealogieApresDonnees({ client, membre, donnees, personnes, sessionUid });
    }
  }

  function couleurEvt(e) {
    if (e && e.couleur && String(e.couleur).trim()) return String(e.couleur).trim();
    const p = personnes.find((x) => String(x.id_personne) === String(e && e.id_personne));
    return couleurPersonne(p || { branche_gp: e && e.branche_gp });
  }

  async function dessinerCarteSupabase() {
    if (!window.geogenealogieCarte) return;
    let evenements = (donnees.evenements || []).map((e) => Object.assign({}, e, {
      couleur: couleurEvt(e),
      etiquette: e.id_personne == null ? "" : nomPersonne(e.id_personne)
    }));
    let filiation = donnees.filiation || [];
    if (typeof window.geogenealogieDecorCarte === "function") {
      const deco = window.geogenealogieDecorCarte(evenements, filiation) || {};
      if (deco.evenements) evenements = deco.evenements;
      if (deco.filiation) filiation = deco.filiation;
    }
    window.geogenealogieCarte.definirDonnees({
      evenements,
      filiation,
      conjoint: donnees.conjoint || [],
      vie: donnees.vie || []
    }, {
      onPoint: (pt) => {
        if (pt && pt.id_personne != null) selectionner(String(pt.id_personne));
        if (pt && pt.id_evt != null) ouvrirCommentairesEvenement(pt.id_evt);
      }
    });
  }

  /* Redessine la carte après chargement ou décision sur les propositions (V2), en gardant le filtre courant. */
  window.geogenealogieRedessinerCarte = async function () {
    if (!donnees) return;
    await dessinerCarteSupabase();
    if (typeof selectionIds !== "undefined" && selectionIds && window.geogenealogieCarte) {
      window.geogenealogieCarte.filtrer(selectionIds);
    }
  };

  function filtrerCarteSupabase(ids) {
    if (window.geogenealogieCarte) window.geogenealogieCarte.filtrer(ids);
  }

  window.geogenealogieApresSelection = function (id) {
    if (!appChargee) return;
    filtrerCarteSupabase(selectionIds);
    ouvrirCommentairesPersonne(id);
  };

  window.geogenealogieApresTout = function () {
    if (!appChargee) return;
    filtrerCarteSupabase(null);
  };

  function libelleType(type) {
    return {
      naissance: "Naissance",
      deces: "Décès",
      residence: "Résidence",
      mariage: "Mariage",
      autre: "Événement"
    }[String(type || "").toLowerCase()] || "Événement";
  }

  function nomPersonne(id) {
    const p = personnes.find((x) => String(x.id_personne) === String(id));
    return p ? libellePersonne(p) : "Personne";
  }

  function afficherAccueilCommentaires() {
    cibleCommentaire = null;
    elCommentairesTitre.textContent = "Commentaires";
    elCommentairesCorps.replaceChildren();
    const p = document.createElement("p");
    p.className = "commentaires-vide";
    p.textContent = "Sélectionnez une personne dans l'arbre, ou un point sur la carte, pour lire et écrire des commentaires.";
    elCommentairesCorps.appendChild(p);
  }

  function ouvrirCommentairesPersonne(id) {
    cibleCommentaire = { type: "personne", id: Number(id) };
    reponseA = null;
    editionId = null;
    elCommentairesTitre.textContent = nomPersonne(id);
    chargerCommentaires();
  }

  function ouvrirCommentairesEvenement(idEvt) {
    const e = (donnees.evenements || []).find((x) => String(x.id_evt) === String(idEvt));
    cibleCommentaire = { type: "evenement", id: Number(idEvt) };
    reponseA = null;
    editionId = null;
    const qui = e ? nomPersonne(e.id_personne) : "";
    const quoi = e ? libelleType(e.type_evt) : "Événement";
    const annee = e && e.annee != null && e.annee !== "" ? " · " + e.annee : "";
    elCommentairesTitre.textContent = quoi + (qui ? " · " + qui : "") + annee;
    chargerCommentaires();
  }

  async function chargerAuteurs() {
    const { data, error } = await client.from("family_members").select("user_id, display_name");
    if (error) throw error;
    auteurs = new Map((data || []).map((m) => [m.user_id, m.display_name]));
  }

  async function chargerCommentaires() {
    if (!cibleCommentaire) return;
    elCommentairesCorps.textContent = "Chargement…";
    try {
      await chargerAuteurs();
      let q = client.from("geogenealogie_commentaires").select("id, author_id, id_personne, id_evt, parent_id, body, created_at, updated_at").order("created_at", { ascending: true });
      if (cibleCommentaire.type === "personne") q = q.eq("id_personne", cibleCommentaire.id);
      else q = q.eq("id_evt", cibleCommentaire.id);
      const { data, error } = await q;
      if (error) throw error;
      commentaires = data || [];
      dessinerCommentaires();
    } catch (err) {
      elCommentairesCorps.textContent = "Impossible de charger les commentaires.";
    }
  }

  function formaterDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
  }

  function peutModifier(c) {
    return sessionUid && c.author_id === sessionUid;
  }

  function peutSupprimer(c) {
    return peutModifier(c) || (membre && membre.role === "admin");
  }

  function dessinerCommentaires() {
    elCommentairesCorps.replaceChildren();
    if (cibleCommentaire && cibleCommentaire.type === "personne") {
      const liste = document.createElement("div");
      liste.className = "commentaires-evenements";
      const evts = (donnees.evenements || []).filter((e) => String(e.id_personne) === String(cibleCommentaire.id));
      for (const e of evts) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "lien-evt";
        const annee = e.annee != null && e.annee !== "" ? " · " + e.annee : "";
        b.textContent = libelleType(e.type_evt) + annee;
        b.addEventListener("click", () => ouvrirCommentairesEvenement(e.id_evt));
        liste.appendChild(b);
      }
      if (evts.length) elCommentairesCorps.appendChild(liste);
    } else if (cibleCommentaire && cibleCommentaire.type === "evenement") {
      const e = (donnees.evenements || []).find((x) => String(x.id_evt) === String(cibleCommentaire.id));
      if (e) {
        const retour = document.createElement("button");
        retour.type = "button";
        retour.className = "lien-evt";
        retour.textContent = "Revenir à la fiche de la personne";
        retour.addEventListener("click", () => ouvrirCommentairesPersonne(e.id_personne));
        elCommentairesCorps.appendChild(retour);
      }
    }

    const enfants = new Map();
    const ids = new Set(commentaires.map((c) => c.id));
    for (const c of commentaires) {
      const parent = c.parent_id && ids.has(c.parent_id) ? c.parent_id : null;
      if (!enfants.has(parent)) enfants.set(parent, []);
      enfants.get(parent).push(c);
    }
    const racine = document.createElement("div");
    racine.className = "commentaires-liste";
    ajouterNiveau(racine, enfants, null, 0);
    if (!commentaires.length) {
      const vide = document.createElement("p");
      vide.className = "commentaires-vide";
      vide.textContent = "Aucun commentaire pour le moment.";
      racine.appendChild(vide);
    }
    elCommentairesCorps.appendChild(racine);
    elCommentairesCorps.appendChild(formulaireCommentaire(null, "Ajouter un commentaire"));
  }

  function ajouterNiveau(parentEl, enfants, parentId, profondeur) {
    for (const c of enfants.get(parentId) || []) {
      parentEl.appendChild(blocCommentaire(c, profondeur));
      const suite = document.createElement("div");
      suite.className = "commentaires-reponses";
      ajouterNiveau(suite, enfants, c.id, profondeur + 1);
      if (suite.childNodes.length) parentEl.appendChild(suite);
    }
  }

  function blocCommentaire(c, profondeur) {
    const bloc = document.createElement("article");
    bloc.className = "commentaire";
    bloc.style.marginLeft = Math.min(profondeur, 4) * 0.7 + "rem";
    const meta = document.createElement("p");
    meta.className = "commentaire-meta";
    const auteur = auteurs.get(c.author_id) || "Membre";
    const modifie = c.updated_at && c.created_at && c.updated_at !== c.created_at ? " · modifié" : "";
    meta.textContent = auteur + " · " + formaterDate(c.created_at) + modifie;
    bloc.appendChild(meta);

    if (editionId === c.id) {
      bloc.appendChild(formulaireCommentaire(c, "Enregistrer", true));
    } else {
      const corps = document.createElement("p");
      corps.className = "commentaire-corps";
      corps.textContent = c.body;
      bloc.appendChild(corps);
      const actions = document.createElement("div");
      actions.className = "commentaire-actions";
      const rep = document.createElement("button");
      rep.type = "button";
      rep.textContent = "Répondre";
      rep.addEventListener("click", () => {
        reponseA = c.id;
        editionId = null;
        dessinerCommentaires();
      });
      actions.appendChild(rep);
      if (peutModifier(c)) {
        const mod = document.createElement("button");
        mod.type = "button";
        mod.textContent = "Modifier";
        mod.addEventListener("click", () => {
          editionId = c.id;
          reponseA = null;
          dessinerCommentaires();
        });
        actions.appendChild(mod);
      }
      if (peutSupprimer(c)) {
        const sup = document.createElement("button");
        sup.type = "button";
        sup.textContent = "Supprimer";
        sup.addEventListener("click", () => supprimerCommentaire(c));
        actions.appendChild(sup);
      }
      bloc.appendChild(actions);
    }
    if (reponseA === c.id) {
      bloc.appendChild(formulaireCommentaire({ parent_id: c.id }, "Publier la réponse"));
    }
    return bloc;
  }

  function formulaireCommentaire(existant, libelle, edition) {
    const form = document.createElement("form");
    form.className = "commentaire-form";
    const zone = document.createElement("textarea");
    zone.maxLength = 4000;
    zone.rows = 3;
    zone.required = true;
    zone.placeholder = existant && existant.parent_id && !edition ? "Votre réponse" : "Votre commentaire";
    if (edition && existant) zone.value = existant.body || "";
    form.appendChild(zone);
    const barre = document.createElement("div");
    barre.className = "commentaire-actions";
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = libelle;
    barre.appendChild(ok);
    if (edition || (existant && existant.parent_id)) {
      const ann = document.createElement("button");
      ann.type = "button";
      ann.textContent = "Annuler";
      ann.addEventListener("click", () => {
        editionId = null;
        reponseA = null;
        dessinerCommentaires();
      });
      barre.appendChild(ann);
    }
    form.appendChild(barre);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const body = zone.value.trim();
      if (!body) return;
      ok.disabled = true;
      try {
        if (edition && existant) {
          const { error } = await client.from("geogenealogie_commentaires").update({ body }).eq("id", existant.id);
          if (error) throw error;
        } else {
          const ligne = { body };
          if (cibleCommentaire.type === "personne") ligne.id_personne = cibleCommentaire.id;
          else ligne.id_evt = cibleCommentaire.id;
          if (existant && existant.parent_id) ligne.parent_id = existant.parent_id;
          const { error } = await client.from("geogenealogie_commentaires").insert(ligne);
          if (error) throw error;
        }
        editionId = null;
        reponseA = null;
        await chargerCommentaires();
      } catch (err) {
        ok.disabled = false;
        message(elCommentairesTitre, elCommentairesTitre.textContent, false);
        const errEl = document.createElement("p");
        errEl.className = "auth-message erreur";
        errEl.textContent = "Enregistrement impossible.";
        form.appendChild(errEl);
      }
    });
    return form;
  }

  async function supprimerCommentaire(c) {
    if (!window.confirm("Supprimer ce commentaire ?")) return;
    const { error } = await client.from("geogenealogie_commentaires").delete().eq("id", c.id);
    if (error) {
      window.alert("Suppression impossible.");
      return;
    }
    await chargerCommentaires();
  }

  function brancherFormulaires() {
    const formAuth = document.getElementById("form-auth");
    const formInscription = document.getElementById("btn-inscription");
    formAuth.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const email = document.getElementById("auth-email").value.trim();
      const password = document.getElementById("auth-password").value;
      message(elAuthMsg, "Connexion…");
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        message(elAuthMsg, texteErreurAuth(error), true);
        return;
      }
      try {
        await appliquerStatut();
      } catch (e) {
        message(elAuthMsg, "Impossible de lire le statut familial.", true);
      }
    });
    formInscription.addEventListener("click", async () => {
      const email = document.getElementById("auth-email").value.trim();
      const password = document.getElementById("auth-password").value;
      if (!email || !password) {
        message(elAuthMsg, "Indiquez un email et un mot de passe.", true);
        return;
      }
      message(elAuthMsg, "Création du compte…");
      const { data, error } = await client.auth.signUp({ email, password });
      if (error) {
        message(elAuthMsg, texteErreurAuth(error), true);
        return;
      }
      if (!data.session) {
        message(elAuthMsg, "Compte créé. Confirmez votre adresse email, puis connectez-vous.");
        return;
      }
      try {
        await appliquerStatut();
      } catch (e) {
        message(elAuthMsg, "Compte créé, mais le statut familial est illisible.", true);
      }
    });

    document.getElementById("form-code").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const code = document.getElementById("code-familial").value;
      const nom = document.getElementById("code-nom").value.trim();
      const lien = document.getElementById("code-lien").value.trim();
      message(elCodeMsg, "Vérification…");
      const { data, error } = await client.rpc("join_family_space", {
        p_invite_code: code,
        p_display_name: nom,
        p_relationship: lien || null
      });
      if (error) {
        message(elCodeMsg, "Impossible de valider le code familial.", true);
        return;
      }
      if (!data || data.ok !== true) {
        message(elCodeMsg, texteErreurCode(data && data.error), true);
        return;
      }
      document.getElementById("code-familial").value = "";
      try {
        await appliquerStatut();
      } catch (e) {
        message(elCodeMsg, "Code accepté, mais le statut familial est illisible.", true);
      }
    });

    elBtnDeconnexion.addEventListener("click", async () => {
      await client.auth.signOut();
      appChargee = false;
      membre = null;
      donnees = null;
      personnes = [];
      liens = [];
      elArbre.replaceChildren();
      montrer(elCommentaires, false);
      setStatut("");
      ecranConnexion("Vous êtes déconnecté.");
    });
  }

  function stockageAuth() {
    try {
      const k = "geogenealogie_storage_test";
      window.localStorage.setItem(k, "1");
      window.localStorage.removeItem(k);
      return window.localStorage;
    } catch (e) {
      const mem = new Map();
      return {
        getItem: (key) => (mem.has(key) ? mem.get(key) : null),
        setItem: (key, value) => { mem.set(key, String(value)); },
        removeItem: (key) => { mem.delete(key); }
      };
    }
  }

  function preparerFondCarte() {
    try {
      if (window.geogenealogieCarte && typeof window.geogenealogieCarte.assurerCarte === "function") {
        window.geogenealogieCarte.assurerCarte();
      }
    } catch (e) {
      /* le fond sera retenté au chargement des données */
    }
  }

  async function demarrerFamille() {
    if (window.geogenealogieV2 && window.geogenealogieV2.estMock()) {
      await window.geogenealogieV2.demarrerMock({
        setDonnees: (pack) => {
          donnees = pack.donnees;
          personnes = pack.personnes;
          membre = pack.membre;
          sessionUid = pack.sessionUid;
          evenementsMariage = extraireMariages(donnees.evenements);
          liens = liensDepuisAttributs(personnes, lireLiens(donnees.filiation));
          dessinerArbre();
          client = pack.client;
        },
        apres: async () => {
          await dessinerCarteSupabase();
          appChargee = true;
          document.body.dataset.ready = "1";
          montrer(elCommentaires, true);
          afficherAccueilCommentaires();
          if (typeof window.geogenealogieApresDonnees === "function") {
            await window.geogenealogieApresDonnees({ client, membre, donnees, personnes, sessionUid });
          }
        }
      });
      return;
    }
    document.body.classList.add("mode-famille");
    ecranConnexion("Chargement…");
    preparerFondCarte();
    try {
      const lib = await chargerLib();
      client = lib.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: stockageAuth()
        }
      });
      brancherFormulaires();
      client.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_OUT") {
          appChargee = false;
        }
      });
      const { data } = await client.auth.getSession();
      if (!data.session) {
        ecranConnexion("");
        document.body.dataset.ready = "auth";
        return;
      }
      await appliquerStatut();
    } catch (err) {
      ecranConnexion("Impossible de joindre l'espace familial.", true);
      document.body.dataset.ready = "erreur";
    }
  }

  window.geogenealogieDemarrerFamille = demarrerFamille;
})();
