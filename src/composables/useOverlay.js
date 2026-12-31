/*
  Affiche le logo de la compagnie aérienne dans le bandeau du haut.
  Piloté automatiquement par l'API SimBrief à partir du dernier plan de vol.
  Paramètre URL : ?simbrief=USERNAME (ou Pilot ID numérique)
  Paramètre manuel : ?cie=AFR  ou  #AFR  (désactive SimBrief pour la session)
*/

import { ref, onMounted } from 'vue'

/* Catalogue des compagnies : table Supabase `airlines`, gérée depuis l'admin
   du site (page Compagnies). La clé anon est publique, la table est en
   lecture seule pour elle (RLS). */
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '')
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim()
const CATALOGUE_URL = SUPABASE_URL + '/rest/v1/airlines?select=*&logo_path=not.is.null'
const LOGOS_URL = SUPABASE_URL + '/storage/v1/object/public/site-uploads/'

/* Dernier catalogue reçu, réutilisé si Supabase est injoignable au démarrage */
const CATALOGUE_CACHE = 'overlay-navi:compagnies'
const CATALOGUE_INTERVALLE_MS = 60000

/* Nom du paramètre d'URL pour forcer une compagnie manuellement : ?cie=AFR */
const PARAMETRE = 'cie'

/* Intervalle de polling SimBrief (ms) */
const SIMBRIEF_INTERVALLE_MS = 20000

const CURRENT_BUILD_TIME = typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 0

export function useOverlay() {
  const logoSrc = ref('')
  const logoAlt = ref('')
  /* Couleur de la plaque derriere le logo (vide : blanc defini en CSS) */
  const logoFond = ref('')

  let compagnies = lireCache()
  /* Dernier code demandé : réappliqué à chaque mise à jour du catalogue */
  let codeCourant = ''

  function afficher(code) {
    codeCourant = String(code || '').trim().toUpperCase()
    const compagnie = compagnies[codeCourant]
    if (!compagnie) return
    logoAlt.value = compagnie.nom
    logoSrc.value = compagnie.logo
    logoFond.value = compagnie.fond || ''
  }

  function lireCache() {
    try {
      return JSON.parse(localStorage.getItem(CATALOGUE_CACHE)) || {}
    } catch (e) {
      return {}
    }
  }

  function chargerCatalogue() {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      console.warn('[overlay] VITE_SUPABASE_URL ou VITE_SUPABASE_ANON_KEY manquant au build')
      return
    }
    fetch(CATALOGUE_URL, { cache: 'no-store', headers: { apikey: SUPABASE_ANON_KEY } })
      .then(reponse => {
        if (!reponse.ok) throw new Error('HTTP ' + reponse.status)
        return reponse.json()
      })
      .then(lignes => {
        compagnies = Object.fromEntries(
          lignes.map(l => [l.icao, { nom: l.name, logo: LOGOS_URL + l.logo_path, fond: l.logo_bg }])
        )
        try {
          localStorage.setItem(CATALOGUE_CACHE, JSON.stringify(compagnies))
        } catch (e) {}
        if (codeCourant) afficher(codeCourant)
      })
      .catch(erreur => console.warn('[overlay] Catalogue des compagnies inaccessible :', erreur))
  }

  /* Priorité : ?simbrief= dans l'URL > variable de build VITE_SIMBRIEF_USERNAME */
  function parametreSimBrief() {
    const m = /[?&]simbrief=([^&#]+)/.exec(window.location.search)
    if (m) return decodeURIComponent(m[1])
    const env = import.meta.env.VITE_SIMBRIEF_USERNAME
    return env && env.trim() ? env.trim() : null
  }

  /* Interroge l'API SimBrief et affiche le logo de la compagnie */
  function lireSimBrief(identifiant) {
    const cle = /^\d+$/.test(identifiant) ? 'userid' : 'username'
    const url =
      'https://www.simbrief.com/api/xml.fetcher.php?json=v2&' +
      cle + '=' + encodeURIComponent(identifiant)

    fetch(url, { cache: 'no-store' })
      .then(reponse => {
        if (!reponse.ok) throw new Error('HTTP ' + reponse.status)
        return reponse.json()
      })
      .then(data => {
        const code = data && data.general && data.general.icao_airline
        if (code && String(code).trim()) afficher(String(code).trim().toUpperCase())
      })
      .catch(erreur => console.warn('[overlay] SimBrief inaccessible :', erreur))
  }

  /* Mode manuel : ?cie=AFR ou #AFR dans l'URL */
  function codeManuel() {
    const trouve = new RegExp('[?&]' + PARAMETRE + '=([^&#]*)').exec(window.location.search)
    if (trouve) return decodeURIComponent(trouve[1])
    if (window.location.hash.length > 1) return decodeURIComponent(window.location.hash.slice(1))
    return null
  }

  function verifierNouvelleBuild() {
    try {
      const url = new URL('build-time.json', window.location.href)
      url.searchParams.set('_', String(Date.now()))
      fetch(url.toString())
        .then(reponse => {
          if (!reponse.ok) return
          return reponse.json()
        })
        .then(data => {
          if (data && data.t > CURRENT_BUILD_TIME) {
            const freshUrl = new URL(window.location.href)
            freshUrl.searchParams.set('_v', String(data.t))
            window.location.replace(freshUrl.toString())
          }
        })
        .catch(() => {})
    } catch (e) {}
  }

  onMounted(() => {
    window.addEventListener('hashchange', () => {
      const code = codeManuel()
      if (code) afficher(code)
    })

    /* API publique : overlay.compagnie('AFR') / overlay.liste() depuis la console OBS */
    window.overlay = {
      compagnie: afficher,
      liste: () => Object.keys(compagnies),
    }

    chargerCatalogue()
    setInterval(chargerCatalogue, CATALOGUE_INTERVALLE_MS)

    /* Mode manuel prioritaire (?cie= ou #CODE) */
    const manuel = codeManuel()
    if (manuel) {
      afficher(manuel)
      return
    }

    /* Mode SimBrief : polling toutes les 30 s */
    const simbrief = parametreSimBrief()
    if (simbrief) {
      lireSimBrief(simbrief)
      setInterval(() => lireSimBrief(simbrief), SIMBRIEF_INTERVALLE_MS)
    }

    setInterval(verifierNouvelleBuild, 60000)
  })

  return { logoSrc, logoAlt, logoFond }
}
