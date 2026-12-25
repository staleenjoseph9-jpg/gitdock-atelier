// La recette de GitDock, exécutée par une machine de GitHub : récupérer le code d'une appli Android, deviner ses outils,
// la compiler, corriger les oublis les plus courants, et ne garder que l'APK qui convient au téléphone.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ICI = path.dirname(fileURLToPath(import.meta.url))
const RACINE = path.join(os.homedir(), 'gitdock')
const SRC = path.join(RACINE, 'src')
const SORTIE = path.join(RACINE, 'sortie')
const CLE = path.join(RACINE, 'gitdock.jks')
const ETAT = path.join(RACINE, 'etat.json')
const DEBUT_MAX = 62 * 60_000

// ---------------------------------------------------------------- choix, sans effet : faciles à tester

const mots = (nom) => nom.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)
const BONNES = ['foss', 'fdroid', 'libre', 'floss', 'oss', 'github', 'opensource', 'open', 'free', 'standalone', 'generic', 'vanilla', 'full', 'prod', 'production', 'stable', 'main', 'default', 'universal', 'arm64', 'v8a', 'arm8', 'normal', 'mobile', 'phone', 'regular', 'nonplay', 'nogms', 'nongms', 'degoogled']
const MAUVAISES = ['play', 'gplay', 'playstore', 'google', 'gms', 'huawei', 'hms', 'amazon', 'samsung', 'galaxy', 'xiaomi', 'rustore', 'dev', 'develop', 'development', 'internal', 'staging', 'qa', 'mock', 'demo', 'beta', 'alpha', 'nightly', 'canary', 'preview', 'x86', 'x64', 'armv7', 'armeabi', 'arm', 'v7a', 'wear', 'tv', 'leanback', 'automotive', 'legacy', 'minimal']

/** Parmi « assembleFossRelease, assemblePlayDebug… », la meilleure variante de [sorte]. */
export function choisirTache(taches, sorte) {
  const fin = new RegExp(`^assemble(.*)${sorte}$`)
  const candidates = taches.map((t) => ({ t, m: fin.exec(t) })).filter(({ t, m }) => m && !/AndroidTest|UnitTest|Benchmark|NonMinified|Resources/.test(t))
  const fines = candidates.filter(({ m }) => m[1])
  if (!fines.length) return candidates[0]?.t ?? null
  const note = ({ t, m }) => {
    const w = mots(m[1])
    // « nonGoogle », « noGms » : la négation en fait une bonne variante.
    const negation = /^(no|non|without)[A-Z]|[a-z](No|Non|Without)[A-Z]/.test(m[1][0].toLowerCase() + m[1].slice(1))
    return (negation ? 6 : 0) + w.filter((x) => BONNES.includes(x)).length * 4 - (negation ? 0 : w.filter((x) => MAUVAISES.includes(x)).length * 5) - t.length / 100
  }
  // La tâche générale (« assembleRelease ») fabriquerait toutes les variantes : la plus précise suffit.
  const longues = Math.max(...fines.map(({ m }) => mots(m[1]).length))
  const completes = fines.filter(({ m }) => mots(m[1]).length >= Math.min(longues, 2) || longues === 1)
  return (completes.length ? completes : fines).sort((a, b) => note(b) - note(a))[0].t
}

/** Le module qui est vraiment l'appli du téléphone, pas un exemple ni sa version pour montre. */
export function choisirModule(modules) {
  const note = ({ module }) => {
    const nom = module.split(':').filter(Boolean)
    const dernier = (nom.at(-1) ?? '').toLowerCase()
    const w = nom.flatMap(mots)
    return (dernier === 'app' ? 10 : 0) + (['mobile', 'phone', 'androidapp', 'composeapp', 'android', 'application', 'main'].includes(dernier) ? 7 : 0) + (w.includes('app') ? 2 : 0) -
      w.filter((x) => ['sample', 'samples', 'demo', 'demos', 'example', 'examples', 'wear', 'watch', 'tv', 'auto', 'automotive', 'benchmark', 'test', 'tests', 'catalog', 'playground', 'showcase', 'lint'].includes(x)).length * 12 - nom.length
  }
  return [...modules].sort((a, b) => note(b) - note(a))[0] ?? null
}

/** L'APK fait pour un processeur arm64, sinon celui qui va à tous. */
export function choisirApk(fichiers) {
  const note = (f) => {
    const n = path.basename(f).toLowerCase()
    if (/arm64|aarch64|v8a/.test(n)) return 10
    if (/universal|-all|noarch/.test(n)) return 8
    if (/armeabi|armv7|v7a|x86|x64|i686/.test(n)) return -10
    return 6
  }
  const bons = fichiers.filter((f) => !/androidTest|-unaligned|benchmark/i.test(f))
  return [...bons].sort((a, b) => note(b) - note(a) || b.length - a.length)[0] ?? null
}

/** La version de Gradle demandée par le projet, « 8.7 », ou rien. */
export const versionGradle = (properties) => /distributionUrl\s*=.*gradle-(\d+(?:\.\d+)*)/.exec(properties ?? '')?.[1] ?? null
const nombre = (v) => { const [a, b = 0] = String(v).split('.').map(Number); return a + b / 100 }

/** Le Java qui convient à cette version de Gradle. [voulus] : ceux que le projet cite lui-même. */
export function choisirJava(gradle, voulus = []) {
  const g = gradle ? nombre(gradle) : 9.05
  const [min, max, usuel] = g < 5 ? [8, 8, 8] : g < 7 ? [8, 11, 11] : g < 7.03 ? [11, 11, 11] : g < 8.05 ? [11, 17, 17] : g < 9 ? [17, 21, 17] : g < 9.01 ? [17, 21, 21] : [17, 25, 21]
  const connus = voulus.map(Number).filter((v) => [8, 11, 17, 21, 25].includes(v) && v >= min && v <= max)
  return connus.length ? Math.max(...connus) : usuel
}

/** Sans outil Gradle fourni, celui que demande la version du greffon Android. */
export function gradlePourAgp(agp) {
  if (!agp) return null
  const table = [[3.02, '4.10.3'], [3.04, '5.6.4'], [3.05, '5.6.4'], [4, '6.1.1'], [4.01, '6.5.1'], [4.02, '6.7.1'], [7, '7.0.2'], [7.01, '7.2'], [7.02, '7.3.3'], [7.03, '7.4.2'], [7.04, '7.6.4'], [8, '8.0.2'], [8.01, '8.2.1'], [8.02, '8.2.1'], [8.03, '8.4'], [8.04, '8.6'], [8.05, '8.7'], [8.06, '8.7'], [8.07, '8.9'], [8.08, '8.10.2'], [8.09, '8.11.1'], [8.1, '8.11.1'], [8.11, '8.13'], [8.13, '8.13'], [9, '9.1.0']]
  const v = nombre(agp)
  return v > 9 ? null : (table.find(([borne]) => v <= borne) ?? table.at(-1))[1]
}

/** Pourquoi ça n'a pas marché, en un mot que le téléphone sait expliquer. */
export function motif(tout) {
  if (/GITDOCK-TEMPS/.test(tout)) return 'TEMPS'
  if (/No space left on device/.test(tout)) return 'PLACE'
  // Le journal parle de mille choses : seul le passage qui annonce l'erreur compte.
  const texte = extrait(tout, 20_000)
  const dit = (r) => r.test(texte)
  if (dit(/status code 40[13]|401 Unauthorized|403 Forbidden|Authentication failed|gpr\.(user|key)|Username must not be null/i)) return 'PRIVE'
  if (dit(/OutOfMemoryError|GC overhead|Metaspace|exit value 137/)) return 'MEMOIRE'
  if (dit(/Could not (find|resolve) [\w.-]+:[\w.-]+:|Could not resolve all (files|artifacts|dependencies)|version solving failed|ERESOLVE|No matching version found/)) return 'BIBLIOTHEQUE'
  if (dit(/(api.?key|secret|token|keystore|client.?id|\.env\b).{0,30}(missing|required|not (set|found|defined|provided))|(missing|required|undefined).{0,20}(api.?key|secret|token|\.env\b)|google-services\.json|Could not get unknown property|(FileNotFound|NoSuchFile)Exception|No such file or directory/i) && !dit(/^e: |error: cannot find symbol/m)) return 'SECRET'
  if (dit(/^e: |error: |Compilation (error|failed)|compiler message file|Dart compiler exited|SyntaxError|TS\d{4}:/m)) return 'CODE'
  return 'AUTRE'
}

/** Les lignes utiles à montrer : la cause annoncée par Gradle, et les premières erreurs du code. */
export function extrait(texte, long = 3500) {
  const propre = texte.replace(/\x1b\[[0-9;]*m/g, '')
  const lignes = propre.split('\n')
  const erreurs = lignes.filter((l) => /^e: |error: |^Error: |\bERROR\b|npm error|^\s*> .*(fail|not found|missing)/i.test(l)).slice(0, 12)
  const cause = /\* What went wrong:\n([\s\S]*?)\n\* (?:Try|Exception)/g
  const causes = [...propre.matchAll(cause)].map((m) => m[1].trim())
  const suite = causes.length ? [causes.at(-1)] : lignes.filter((l) => l.trim()).slice(-25)
  return [...erreurs, ...suite].join('\n').slice(0, long)
}

/** Les blocs « productFlavors { foss { … } } » d'un fichier Gradle, sans l'exécuter. */
export function saveurs(gradle) {
  const debut = /productFlavors\s*\{/.exec(gradle)
  if (!debut) return []
  let profondeur = 0, bloc = ''
  for (const c of gradle.slice(debut.index + debut[0].length - 1)) { bloc += c; if (c === '{') profondeur++; if (c === '}' && --profondeur === 0) break }
  let niveau = 0
  const noms = []
  for (const ligne of bloc.split('\n')) {
    if (niveau === 1) { const m = /^\s*(?:(?:create|register|maybeCreate)\s*\(\s*["'](\w+)["']\s*\)|["']?(\w+)["']?)\s*\{/.exec(ligne); if (m && !['all', 'forEach', 'configureEach', 'if', 'each'].includes(m[1] ?? m[2])) noms.push(m[1] ?? m[2]) }
    niveau += (ligne.match(/\{/g) ?? []).length - (ligne.match(/\}/g) ?? []).length
  }
  return noms
}

/** Les fichiers de réglages privés que ce fichier Gradle va lire, avec les mots qu'il y cherche. [garde] : il vérifie d'abord qu'ils existent. */
export function reglagesPrives(gradle) {
  const cles = [...new Set([...gradle.matchAll(/\[\s*["']([\w.]+)["']\s*\]|getProperty\(\s*["']([\w.]+)["']/g)].map((m) => m[1] ?? m[2]).filter((c) => !/^(flutter|sdk|ndk)\./.test(c)))]
  const fichiers = [...gradle.matchAll(/(rootProject\.file\(|rootDir[\w./, (]*|rootProject\.projectDir[\w./, (]*|[^.\w]file\(|)\s*["']([\w./-]*\.properties)["']/g)]
    .filter((m) => !/(^|\/)(local|gradle|gradle-wrapper|version|versions)\.properties$/.test(m[2])).map((m) => ({ nom: m[2], racine: !/[^.\w]file\($/.test(m[1]) }))
  return fichiers.filter((f, i) => fichiers.findIndex((x) => x.nom === f.nom) === i).map((f) => ({ ...f, cles, garde: /\.(exists|isFile|canRead)\(\)|\.exists\b/.test(gradle) }))
}

/** Une valeur plausible pour un réglage de signature : la clé de passage de l'atelier. */
export const valeurPrivee = (nom, cle) => (/alias|pass|pwd/i.test(nom) || !/file|path|store|location/i.test(nom) ? 'gitdock' : cle)

/** Un oubli connu, et de quoi le réparer. [fait] : les réparations déjà tentées. */
export function remede(texte, fait) {
  const essai = (nom, valeur) => (fait.includes([nom, valeur].filter(Boolean).join(' ')) ? null : { nom, valeur })
  let m
  if (/google-services\.json is missing|No matching client found for package name/.test(texte)) {
    const r = essai('google', /No matching client found for package name '([^']+)'/.exec(texte)?.[1]); if (r) return r
  }
  if (/path may not be null or empty string|null cannot be cast to non-null type|NullPointerException|SigningConfig .* is missing required property|Keystore file .* not found|Failed to read key/.test(texte)) { const r = essai('signature'); if (r) return r }
  if ((m = /Could not get unknown property '([\w.]+)'/.exec(texte)) && !/^(android|kotlin|libs|compileSdk|minSdk|targetSdk|versions|deps|classpath)/.test(m[1])) { const r = essai('propriete', m[1]); if (r) return r }
  if ((m = /(\/[^\s'":()]+\.(?:properties|env|json|xml|keystore|jks|txt|gradle)) \(No such file or directory\)/.exec(texte) ?? /NoSuchFileException: (\/[^\s'":()]+\.(?:properties|env))/.exec(texte))) { const r = essai('fichier', m[1]); if (r) return r }
  if ((m = /Unsupported class file major version (\d+)/.exec(texte))) { const r = essai('java', String({ 55: 8, 61: 11, 65: 17, 69: 21 }[m[1]] ?? 17)); if (r) return r }
  if ((m = /requires (?:at least )?(?:Java|JVM runtime version|a JVM version of at least) ?(\d+)|(?:invalid source release|Unknown (?:Kotlin )?JVM target|languageVersion=|class file version )[:= ]*(\d+)/i.exec(texte))) { const v = m[1] ?? m[2]; const r = essai('java', { 55: '11', 61: '17', 65: '21', 69: '25' }[v] ?? v); if (r && [8, 11, 17, 21, 25].includes(Number(r.valeur))) return r }
  if (/does not match the Java (\d+)|Inconsistent JVM[- ]target compatibility/i.test(texte)) { const r = essai('java', '17'); if (r) return r }
  if (/0308010C|digital envelope routines/.test(texte)) { const r = essai('chiffrement'); if (r) return r }
  if (/OutOfMemoryError|GC overhead|Metaspace|MaxPermSize|exit value 137|Gradle build daemon disappeared/.test(texte)) { const r = essai('memoire'); if (r) return r }
  if (/abiFilters|splits abi|ndk\.abi/i.test(texte)) { const r = essai('simple'); if (r) return r }
  if (/Read timed out|Connection (reset|refused|timed out)|status code 5\d\d|Could not (GET|HEAD) |SocketTimeout|ECONNRESET|ETIMEDOUT|UnknownHost/.test(texte)) { const r = essai('reseau'); if (r) return r }
  return null
}

// ---------------------------------------------------------------- outils

const existe = (...p) => fs.existsSync(path.join(...p))
const lire = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8') } catch { return '' } }
const dire = (texte) => console.log(`\n\x1b[1;36m» ${texte}\x1b[0m`)
const etat = { env: {}, chemins: [], notes: [], fait: [], ...JSON.parse(lire(ETAT) || '{}') }
const garder = () => fs.writeFileSync(ETAT, JSON.stringify(etat))
const reste = () => DEBUT_MAX - (Date.now() - etat.debut)

class Arret extends Error { constructor(motif, texte = '') { super(motif); this.motif = motif; this.texte = texte } }

/** Les fichiers d'un dossier, sans les bibliothèques ni ce qui a été fabriqué. */
function fichiers(dossier, garde, profondeur = 7) {
  const liste = []
  const marcher = (d, reste) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) { if (reste && !['node_modules', '.git', '.gradle', 'Pods', '.dart_tool'].includes(f.name)) marcher(path.join(d, f.name), reste - 1) } else if (garde(f.name)) liste.push(path.join(d, f.name))
    }
  }
  if (fs.existsSync(dossier)) marcher(dossier, profondeur)
  return liste
}

function environnement(plus = {}) {
  return { ...process.env, CI: 'true', GITDOCK_CLE: CLE, SENTRY_DISABLE_AUTO_UPLOAD: 'true', EXPO_NO_TELEMETRY: '1', FLUTTER_SUPPRESS_ANALYTICS: 'true', GIT_TERMINAL_PROMPT: '0', npm_config_audit: 'false', npm_config_fund: 'false', ...etat.env, ...plus, PATH: [...etat.chemins, process.env.PATH].join(path.delimiter) }
}

/** Lance une commande, la montre dans le journal de GitHub, et garde la fin de ce qu'elle dit. */
function lancer(commande, args, { cwd = projet(), env } = {}) {
  console.log(`\x1b[2m$ ${[commande, ...args].join(' ')}\x1b[0m`)
  return new Promise((fini) => {
    let texte = ''
    const enfant = spawn(commande, args, { cwd, env: environnement(env), stdio: ['ignore', 'pipe', 'pipe'] })
    const noter = (sortie) => (data) => { sortie.write(data); texte = (texte + data).slice(-600_000) }
    enfant.stdout.on('data', noter(process.stdout)); enfant.stderr.on('data', noter(process.stderr))
    const fin = setTimeout(() => { texte += '\nGITDOCK-TEMPS'; enfant.kill('SIGKILL') }, Math.max(reste(), 1000))
    enfant.on('error', (e) => { clearTimeout(fin); fini({ ok: false, texte: String(e) }) })
    enfant.on('close', (code) => { clearTimeout(fin); fini({ ok: code === 0, texte }) })
  })
}

async function exiger(commande, args, options) {
  let r = await lancer(commande, args, options)
  if (!r.ok && remede(r.texte, [])?.nom === 'reseau') r = await lancer(commande, args, options)
  if (!r.ok) throw new Arret(motif(r.texte), extrait(r.texte))
  return r.texte
}

const projet = () => { const d = path.resolve(SRC, etat.dossier ?? ''); return d.startsWith(SRC) && fs.existsSync(d) ? d : fs.existsSync(SRC) ? SRC : RACINE }
const noter = (note) => { if (!etat.notes.includes(note)) etat.notes.push(note) }

// ---------------------------------------------------------------- 1. le code

async function code() {
  const { DEPOT, VERSION, GENRE, DOSSIER = '' } = process.env
  fs.rmSync(RACINE, { recursive: true, force: true }); fs.mkdirSync(SORTIE, { recursive: true })
  Object.assign(etat, { env: {}, chemins: [], notes: [], fait: [], debut: Date.now(), genre: GENRE, dossier: DOSSIER })
  if (!/^[\w.-]+\/[\w.-]+$/.test(DEPOT) || !/^[\w][\w./+@-]*$/.test(VERSION) || /(^|\/)\.\.(\/|$)|^\//.test(DOSSIER)) throw new Arret('AUTRE', 'Demande incomplète')
  for (const forme of ['git@github.com:', 'ssh://git@github.com/', 'git://github.com/']) spawnSync('git', ['config', '--global', '--add', 'url.https://github.com/.insteadOf', forme])
  spawnSync('git', ['config', '--global', 'advice.detachedHead', 'false'])
  // Tout l'historique mais sans les vieux fichiers : beaucoup d'applis en tirent leur numéro de version.
  const adresse = `https://github.com/${DEPOT}`
  await exiger('git', ['clone', '--quiet', '--filter=blob:none', '--no-checkout', adresse, SRC], { cwd: RACINE })
  const cible = /^[0-9a-f]{40}$/.test(VERSION) ? VERSION : `refs/tags/${VERSION}`
  if (/^[0-9a-f]{40}$/.test(VERSION)) await lancer('git', ['fetch', '--quiet', 'origin', VERSION], { cwd: SRC })
  await exiger('git', ['checkout', '--quiet', cible], { cwd: SRC })
  if (existe(SRC, '.gitmodules') && !(await lancer('git', ['submodule', 'update', '--init', '--recursive', '--depth', '1'], { cwd: SRC })).ok) await lancer('git', ['submodule', 'update', '--init', '--recursive'], { cwd: SRC })
  etat.commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: SRC }).stdout.toString().trim()
  etat.date = spawnSync('git', ['log', '-1', '--format=%cI'], { cwd: SRC }).stdout.toString().trim()
}

// ---------------------------------------------------------------- 2. les outils

const android = () => (etat.genre === 'gradle' ? projet() : etat.genre === 'cordova' ? path.join(projet(), 'platforms/android') : path.join(projet(), 'android'))
/** Ce que l'auteur utilise lui-même pour compiler sur GitHub : le meilleur indice. */
const recettes = () => fichiers(path.join(SRC, '.github/workflows'), (n) => /\.ya?ml$/.test(n)).map((f) => lire(f)).join('\n')

function reglerJava(version) {
  const place = process.env[`JAVA_HOME_${version}_X64`]
  if (!place) return false
  etat.java = Number(version); etat.env.JAVA_HOME = place
  etat.chemins = [path.join(place, 'bin'), ...etat.chemins.filter((c) => !/[/\\](Java_|temurin|jdk)/i.test(c))]
  dire(`Java ${version}`)
  return true
}

function javaVoulus() {
  const textes = [recettes(), ...fichiers(SRC, (n) => /\.(gradle|gradle\.kts|kt)$/.test(n) && !/Test\.kt$/.test(n), 5).filter((f) => /gradle|buildSrc|build-logic/.test(f)).slice(0, 60).map((f) => lire(f)), lire(SRC, 'gradle/libs.versions.toml'), lire(SRC, 'gradle/gradle-daemon-jvm.properties')]
  return textes.flatMap((t) => [...t.matchAll(/java-version:\s*['"]?(\d+)|jvmToolchain\(\s*(\d+)|JavaLanguageVersion\.of\(\s*(\d+)|JavaVersion\.VERSION_(\d+)|toolchainVersion\s*=\s*(\d+)|^\s*(?:java|jdk|jvm)\w*\s*=\s*"(\d+)"/gm)].map((m) => m.slice(1).find(Boolean)))
}

async function outils() {
  await exiger('keytool', ['-genkeypair', '-keystore', CLE, '-storetype', 'JKS', '-alias', 'gitdock', '-storepass', 'gitdock', '-keypass', 'gitdock', '-dname', 'CN=GitDock', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000'], { cwd: RACINE })
  const init = path.join(os.homedir(), '.gradle/init.d'); fs.mkdirSync(init, { recursive: true })
  fs.copyFileSync(path.join(ICI, 'gitdock.init.gradle'), path.join(init, 'gitdock.gradle'))
  spawnSync('bash', ['-c', 'yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null 2>&1'])
  const wrapper = lire(android(), 'gradle/wrapper/gradle-wrapper.properties') || lire(SRC, 'gradle/wrapper/gradle-wrapper.properties')
  reglerJava(choisirJava(versionGradle(wrapper), javaVoulus()))
  // Un fichier de réglages privé que l'auteur ne publie pas, mais dont il donne un modèle.
  for (const d of new Set([SRC, projet(), android()])) for (const [vrai, modeles] of [['.env', ['.env.example', '.env.sample', '.env.template', '.env.dist']], ['local.properties', ['local.properties.example', 'local.properties.sample', 'local.defaults.properties']], ['keystore.properties', ['keystore.properties.example', 'keystore.properties.sample']], ['secrets.properties', ['secrets.defaults.properties', 'secrets.properties.example', 'local.defaults.properties']]]) {
    const modele = modeles.find((x) => existe(d, x))
    if (modele && !existe(d, vrai)) { fs.copyFileSync(path.join(d, modele), path.join(d, vrai)); noter('SECRET') }
  }
  if (etat.genre === 'flutter') await installerFlutter()
  if (['react', 'expo', 'capacitor', 'cordova'].includes(etat.genre)) await installerModules()
}

async function installerFlutter() {
  const dit = (texte, regle) => regle.exec(texte)?.[1]
  const releve = JSON.parse(await (await fetch('https://storage.googleapis.com/flutter_infra_release/releases/releases_linux.json')).text()).releases.filter((r) => r.channel === 'stable')
  // L'auteur a pu ranger son propre exemplaire de Flutter dans le projet : on prend exactement le même.
  const range = /path\s*=\s*(\S+)\s+url\s*=\s*\S*flutter\/flutter(?:\.git)?\s/.exec(lire(SRC, '.gitmodules') + '\n')?.[1]
  const empreinte = range && /commit (\w{40})/.exec(spawnSync('git', ['ls-tree', 'HEAD', range], { cwd: SRC }).stdout.toString())?.[1]
  let voulue = releve.find((r) => r.hash === empreinte)?.version ?? dit(lire(projet(), '.fvmrc') || lire(SRC, '.fvmrc'), /"flutter"\s*:\s*"([^"]+)"/) ?? dit(lire(projet(), '.fvm/fvm_config.json') || lire(SRC, '.fvm/fvm_config.json'), /"flutterSdkVersion"\s*:\s*"([^"]+)"/) ?? dit(lire(SRC, '.tool-versions'), /^flutter\s+([\d.]+)/m) ??
    dit(recettes(), /flutter[-_]version:\s*['"]?(\d[\w.]*)/i) ?? dit(lire(projet(), 'pubspec.yaml'), /^\s+flutter:\s*['"]?=?(\d+\.\d+\.\d+)['"]?\s*$/m)
  voulue = voulue?.replace(/^v|@.*$|-stable$/g, '')
  // Sans indication : la version qui existait quand l'auteur a écrit ce code. Les suivantes ont pu retirer ce qu'il utilise.
  const avant = releve.filter((r) => Date.parse(r.release_date) <= Date.parse(etat.date) + 14 * 86_400_000).sort((a, b) => Date.parse(b.release_date) - Date.parse(a.release_date))
  const morceaux = voulue?.split('.').filter((x) => /^\d+$/.test(x)) ?? []
  const choisie = (morceaux.length ? releve.find((r) => r.version === voulue) ?? releve.find((r) => morceaux.every((x, i) => r.version.split('.')[i] === x)) : null)?.version ?? avant[0]?.version ?? releve[0].version
  dire(`Flutter ${choisie}`)
  const place = path.join(RACINE, 'flutter')
  await exiger('git', ['clone', '--quiet', '--depth', '1', '-b', choisie, 'https://github.com/flutter/flutter', place], { cwd: RACINE })
  etat.chemins.push(path.join(place, 'bin'), path.join(os.homedir(), '.pub-cache/bin'))
  await exiger('flutter', ['--version'])
  if (/(^|[\s/])\.env\b/m.test(lire(projet(), 'pubspec.yaml')) && !existe(projet(), '.env')) { fs.writeFileSync(path.join(projet(), '.env'), ''); noter('SECRET') }
  await exiger('flutter', ['pub', 'get'])
  const manque = fichiers(path.join(projet(), 'lib'), (n) => n.endsWith('.dart'), 12).some((f) => [...lire(f).matchAll(/^part\s+['"]([^'"]+\.\w+\.dart)['"]/gm)].some((m) => !existe(path.dirname(f), m[1])))
  if (manque && /build_runner/.test(lire(projet(), 'pubspec.yaml'))) { dire('Fichiers à générer'); await exiger('dart', ['run', 'build_runner', 'build', '--delete-conflicting-outputs']) }
}

async function installerModules() {
  const la = (f) => [projet(), SRC].find((d) => existe(d, f))
  const node = /(\d+)/.exec(lire(projet(), '.nvmrc') || lire(SRC, '.nvmrc') || lire(projet(), '.node-version'))?.[1]
  if (node && Number(node) >= 16 && node !== process.versions.node.split('.')[0]) {
    const version = (await (await fetch('https://nodejs.org/dist/index.json')).json()).find((v) => v.version.startsWith(`v${node}.`))?.version
    if (version) {
      dire(`Node ${version}`)
      await exiger('bash', ['-c', `mkdir -p "${RACINE}/node" && curl -fsSL https://nodejs.org/dist/${version}/node-${version}-linux-x64.tar.xz | tar -xJ -C "${RACINE}/node" --strip-components=1`], { cwd: RACINE })
      etat.chemins.unshift(path.join(RACINE, 'node/bin'))
    }
  }
  await lancer('npm', ['install', '-g', '--force', 'corepack'], { cwd: RACINE }); await lancer('corepack', ['enable'], { cwd: RACINE })
  etat.env.COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
  const { packageManager = '' } = JSON.parse(lire(la('package.json') ?? '', 'package.json') || '{}')
  if (la('bun.lock') || la('bun.lockb')) { await exiger('npm', ['install', '-g', 'bun'], { cwd: RACINE }); etat.gestion = 'bun'; await exiger('bun', ['install'], { cwd: la('bun.lock') ?? la('bun.lockb') }) }
  else if (la('pnpm-lock.yaml') || packageManager.startsWith('pnpm')) { etat.gestion = 'pnpm'; await exiger('pnpm', ['install', '--no-frozen-lockfile'], { cwd: la('pnpm-lock.yaml') ?? projet() }) }
  else if (la('yarn.lock') || packageManager.startsWith('yarn')) { etat.gestion = 'yarn'; await exiger('yarn', ['install'], { cwd: la('yarn.lock') ?? projet(), env: { YARN_ENABLE_IMMUTABLE_INSTALLS: 'false' } }) }
  else {
    etat.gestion = 'npm'
    const r = la('package-lock.json') ? await lancer('npm', ['ci'], { cwd: la('package-lock.json') }) : { ok: false }
    if (!r.ok) await exiger('npm', ['install', '--legacy-peer-deps'], { cwd: la('package-lock.json') ?? projet() })
  }
}

// ---------------------------------------------------------------- 3. la compilation

/** Le lanceur Gradle du projet, ou un Gradle complet quand il manque des morceaux. */
async function gradle(racine) {
  const proprietes = lire(racine, 'gradle/wrapper/gradle-wrapper.properties')
  if (existe(racine, 'gradlew') && existe(racine, 'gradle/wrapper/gradle-wrapper.jar') && proprietes) {
    fs.writeFileSync(path.join(racine, 'gradlew'), lire(racine, 'gradlew').replace(/\r/g, ''))
    return ['bash', [path.join(racine, 'gradlew')]]
  }
  const agp = /com\.android\.(?:tools\.build:gradle:|application["')\s]+version\s*["'(]+)(\d+\.\d+)/.exec(fichiers(racine, (n) => /\.gradle(\.kts)?$/.test(n), 3).map((f) => lire(f)).join('\n'))?.[1] ?? /^\s*(?:agp|android-?gradle\w*|androidGradle\w*)\s*=\s*"(\d+\.\d+)/mi.exec(lire(racine, 'gradle/libs.versions.toml'))?.[1]
  // Cordova écrit la version voulue dans son propre fichier.
  const cordova = /"GRADLE_VERSION"\s*:\s*"([\d.]+)"/.exec(lire(racine, 'cdv-gradle-config.json'))?.[1]
  const version = versionGradle(proprietes) ?? cordova ?? gradlePourAgp(agp)
  if (!version) return ['gradle', []]
  dire(`Gradle ${version}, que le projet ne fournit pas`)
  reglerJava(choisirJava(version, javaVoulus()))
  const place = path.join(RACINE, `gradle-${version}`)
  if (!fs.existsSync(place)) await exiger('bash', ['-c', `curl -fsSL -o gradle.zip https://services.gradle.org/distributions/gradle-${version}-bin.zip && unzip -q gradle.zip && rm gradle.zip`], { cwd: RACINE })
  return [path.join(place, 'bin/gradle'), []]
}

/** De faux réglages Google : l'appli se compile, mais les services de l'auteur (notifications, connexion) ne répondront pas. */
function fauxGoogle(dossier, ids) {
  const place = path.join(dossier, 'google-services.json')
  if (fs.existsSync(place) && !etat.google) return
  etat.google = [...new Set([...(etat.google ?? []), ...ids])]
  const client = (id) => ({ client_info: { mobilesdk_app_id: '1:000000000000:android:0000000000000000', android_client_info: { package_name: id } }, oauth_client: [{ client_id: '000000000000-gitdock.apps.googleusercontent.com', client_type: 3 }], api_key: [{ current_key: 'AIza' + '0'.repeat(35) }], services: { appinvite_service: { other_platform_oauth_client: [] } } })
  fs.writeFileSync(place, JSON.stringify({ project_info: { project_number: '000000000000', project_id: 'gitdock-vide', storage_bucket: 'gitdock-vide.appspot.com', firebase_url: 'https://gitdock-vide.firebaseio.com' }, client: etat.google.map(client), configuration_version: '1' }, null, 2))
  noter('GOOGLE')
}

function reglage(nom, valeur) {
  const place = path.join(os.homedir(), '.gradle/gradle.properties')
  fs.writeFileSync(place, [...lire(place).split('\n').filter((l) => l && !l.startsWith(`${nom}=`)), `${nom}=${valeur}`].join('\n') + '\n')
}

/** Donne à la compilation les réglages de signature que l'auteur garde pour lui. [tout] : même ceux dont le projet dit pouvoir se passer. */
function signaturePrivee(racine, tout) {
  let change = false
  for (const f of fichiers(racine, (n) => /\.gradle(\.kts)?$/.test(n), 4)) {
    const texte = lire(f)
    for (const r of reglagesPrives(texte)) {
      // Beaucoup de projets disent pouvoir se passer de leur clé, puis échouent sans elle : autant la leur donner d'emblée.
      const signature = r.cles.some((c) => /alias/i.test(c)) && r.cles.some((c) => /file|store|path/i.test(c))
      if (r.garde && !tout && !signature) continue
      const place = path.resolve(r.racine ? racine : path.dirname(f), r.nom)
      if (!place.startsWith(SRC) || fs.existsSync(place) || !r.cles.length) continue
      fs.mkdirSync(path.dirname(place), { recursive: true })
      fs.writeFileSync(place, r.cles.map((c) => `${c}=${valeurPrivee(c, CLE)}`).join('\n') + '\n')
      dire(`Réglages remplacés : ${r.nom}`)
      change = true
      if (r.cles.some((c) => !/alias|pass|pwd|file|path|store|key$/i.test(c))) noter('SECRET')
    }
    if (tout) for (const [, nom] of texte.matchAll(/getenv\(?\)?[.(\[]*\s*["'](\w*(?:KEY|STORE|SIGN|ALIAS|PASS)\w*)["']/gi)) if (!process.env[nom] && !etat.env[nom] && !/BASE64|API/i.test(nom)) { etat.env[nom] = valeurPrivee(nom, CLE); change = true }
  }
  return change
}

async function soigner({ nom, valeur }, texte, racine) {
  etat.fait.push([nom, valeur].filter(Boolean).join(' '))
  dire(`Je corrige : ${nom} ${valeur ?? ''}`)
  if (nom === 'google') {
    const module = etat.modules?.find((m) => m.google) ?? choisirModule(etat.modules ?? [])
    const dossier = module?.dossier ?? path.join(racine, 'app')
    fauxGoogle(dossier, [valeur, ...(module?.ids ?? [])].filter(Boolean))
  } else if (nom === 'signature') return signaturePrivee(racine === projet() ? android() : racine, true)
  else if (nom === 'propriete') { reglage(valeur, 'gitdock'); noter('SECRET') } else if (nom === 'fichier') {
    if (!path.resolve(valeur).startsWith(RACINE)) return false
    fs.mkdirSync(path.dirname(valeur), { recursive: true }); if (!fs.existsSync(valeur)) fs.writeFileSync(valeur, valeur.endsWith('.json') ? '{}' : '')
    noter('SECRET')
  } else if (nom === 'java') return reglerJava(valeur)
  // Les anciens outils JavaScript comptent sur un chiffrement que Node a retiré.
  else if (nom === 'chiffrement') etat.env.NODE_OPTIONS = '--openssl-legacy-provider'
  else if (nom === 'memoire') { reglage('org.gradle.jvmargs', '-Xmx8g -XX:MaxMetaspaceSize=2g -Dfile.encoding=UTF-8'); reglage('kotlin.daemon.jvmargs', '-Xmx4g'); reglage('org.gradle.workers.max', '2') } else if (nom === 'simple') etat.env.GITDOCK_SIMPLE = '1'
  return true
}

/** Lance une commande et répare tant qu'un oubli connu l'arrête. */
async function insister(commande, args, racine, options = {}) {
  for (let tour = 0; ; tour++) {
    const r = await lancer(commande, args, { cwd: racine, ...options })
    if (r.ok || tour >= 7 || reste() < 60_000) return r
    const r2 = remede(r.texte, etat.fait)
    if (!r2 || !(await soigner(r2, r.texte, racine))) return r
  }
}

async function compilerGradle(racine, plus = []) {
  const [commande, base] = await gradle(racine)
  if (!existe(racine, 'local.properties') || !/^sdk\.dir/m.test(lire(racine, 'local.properties'))) fs.appendFileSync(path.join(racine, 'local.properties'), `\nsdk.dir=${process.env.ANDROID_HOME}\n`)
  if (!/^\s*org\.gradle\.jvmargs/m.test(lire(racine, 'gradle.properties'))) reglage('org.gradle.jvmargs', '-Xmx5g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8')
  // Ce dossier vient parfois d'être fabriqué : le bon Java n'est connu que maintenant.
  const version = versionGradle(lire(racine, 'gradle/wrapper/gradle-wrapper.properties'))
  if (version && !etat.fait.some((f) => f.startsWith('java')) && etat.java !== choisirJava(version, javaVoulus())) reglerJava(choisirJava(version, javaVoulus()))
  signaturePrivee(racine, false)
  const commun = [...base, ...(version && nombre(version) < 3 ? [] : ['--console=plain']), '-Dorg.gradle.configuration-cache=false', '-Dorg.gradle.unsafe.configuration-cache=false', '-Dorg.gradle.configureondemand=false', ...plus]
  dire('Je cherche l\'appli dans le projet')
  const vue = await insister(commande, [...commun, 'help'], racine)
  if (!vue.ok) throw new Arret(motif(vue.texte), extrait(vue.texte))
  etat.modules = [...vue.texte.matchAll(/^GITDOCK-MODULE (.+)$/gm)].map((m) => JSON.parse(m[1]))
  const module = choisirModule(etat.modules)
  if (!module) throw new Arret('RIEN', extrait(vue.texte))
  if (module.google && !fichiers(module.dossier, (n) => n === 'google-services.json', 4).length) fauxGoogle(module.dossier, module.ids)
  dire(`Appli ${module.module} : ${module.ids[0] ?? ''}`)
  // Inutile de compiler dix minutes une appli que le téléphone refusera d'installer.
  if (module.cible && module.cible < 24) throw new Arret('ANCIEN', `targetSdk ${module.cible}, minimum 24`)
  let dernier = null
  // La version finale est plus rapide sur le téléphone ; celle d'essai se compile plus facilement.
  // Une version d'essai React Native attend un ordinateur à côté d'elle : elle ne servirait à rien.
  for (const sorte of ['react', 'expo'].includes(etat.genre) ? ['Release'] : ['Release', 'Debug']) {
    const tache = choisirTache(module.taches, sorte)
    if (!tache || (dernier && (reste() < 10 * 60_000 || ['PRIVE', 'BIBLIOTHEQUE', 'TEMPS'].includes(dernier.motif)))) continue
    dire(`${module.module}:${tache}`)
    const r = await insister(commande, [...commun, `${module.module === ':' ? '' : module.module}:${tache}`], racine)
    if (r.ok) { etat.variante = tache.replace('assemble', ''); if (sorte === 'Debug') noter('ESSAI'); return path.join(module.dossier, 'build') }
    // La première erreur est la plus parlante, sauf si la seconde a une cause mieux connue.
    const arret = new Arret(motif(r.texte), extrait(r.texte))
    dernier = !dernier || (dernier.motif === 'AUTRE' && arret.motif !== 'AUTRE') ? arret : dernier
  }
  throw dernier ?? new Arret('RIEN', module.taches.join(' '))
}

async function compilerFlutter() {
  const gradles = ['build.gradle', 'build.gradle.kts'].map((f) => lire(projet(), 'android/app', f)).join('\n')
  const liste = saveurs(gradles)
  const saveur = liste.length ? choisirTache(liste.map((s) => `assemble${s[0].toUpperCase()}${s.slice(1)}Release`), 'Release').slice(8, -7) : null
  const nom = saveur ? liste.find((s) => s.toLowerCase() === saveur.toLowerCase()) : null
  const entree = ['lib/main.dart', nom && `lib/main_${nom}.dart`, 'lib/main_production.dart', 'lib/main_prod.dart', ...fichiers(path.join(projet(), 'lib'), (n) => /^main.*\.dart$/.test(n), 2).map((f) => path.relative(projet(), f))].find((f) => f && existe(projet(), f))
  if (/com\.google\.gms\.google-services/.test(gradles) && !fichiers(path.join(projet(), 'android/app'), (n) => n === 'google-services.json', 4).length) {
    const id = /applicationId\s*=?\s*["']([\w.]+)["']/.exec(gradles)?.[1]
    if (id) { const suffixes = ['', ...[...gradles.matchAll(/applicationIdSuffix\s*=?\s*["']([\w.]+)["']/g)].map((m) => m[1])]; fauxGoogle(path.join(projet(), 'android/app'), suffixes.map((s) => id + s)) }
  }
  if (!/^\s*org\.gradle\.jvmargs/m.test(lire(projet(), 'android/gradle.properties'))) reglage('org.gradle.jvmargs', '-Xmx5g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8')
  signaturePrivee(path.join(projet(), 'android'), false)
  const aide = spawnSync('flutter', ['build', 'apk', '-h', '-v'], { cwd: projet(), env: environnement() }).stdout?.toString() ?? ''
  const args = ['build', 'apk', '--target-platform', 'android-arm64', ...(aide.includes('--android-skip-build-dependency-validation') ? ['--android-skip-build-dependency-validation'] : []), ...(nom ? ['--flavor', nom] : []), ...(entree && entree !== 'lib/main.dart' ? ['-t', entree] : [])]
  let r = await insister('flutter', [...args, '--release'], projet())
  etat.variante = `${nom ?? ''}Release`
  if (!r.ok && reste() > 10 * 60_000 && motif(r.texte) !== 'CODE') { const r2 = await insister('flutter', [...args, '--debug'], projet()); if (r2.ok) { r = r2; etat.variante = `${nom ?? ''}Debug`; noter('ESSAI') } }
  if (!r.ok) throw new Arret(motif(r.texte), extrait(r.texte))
  return path.join(projet(), 'build/app/outputs')
}

async function compilerCordova() {
  if (!existe(projet(), 'www/index.html')) {
    const page = scriptPages()
    if (page) await exiger(etat.gestion, ['run', page])
  }
  // Celui du projet s'il en a un : ses modules ont été choisis pour cette version.
  const cordova = existe(projet(), 'node_modules/.bin/cordova') ? ['cordova'] : ['-y', 'cordova@latest']
  if (!existe(projet(), 'platforms/android')) await exiger('npx', [...cordova, 'platform', 'add', 'android', '--no-telemetry'])
  await exiger('npx', [...cordova, 'prepare', 'android', '--no-telemetry'])
  return compilerGradle(path.join(projet(), 'platforms/android'))
}

/** La commande du projet qui fabrique ses pages web. */
function scriptPages() {
  const scripts = JSON.parse(lire(projet(), 'package.json') || '{}').scripts ?? {}
  return ['build', 'build:prod', 'build:web', 'build:app', 'build:mobile', 'generate'].find((s) => scripts[s])
}

async function compiler() {
  const debut = Date.now()
  const { genre } = etat
  const scripts = JSON.parse(lire(projet(), 'package.json') || '{}').scripts ?? {}
  let sortie
  if (genre === 'flutter') sortie = await compilerFlutter()
  else if (genre === 'cordova') sortie = await compilerCordova()
  else if (genre === 'gradle') sortie = await compilerGradle(projet())
  else {
    if (genre === 'capacitor') {
      const page = scriptPages()
      if (page) await exiger(etat.gestion, ['run', page])
      if (!existe(projet(), 'android')) await exiger('npx', ['cap', 'add', 'android'])
      await exiger('npx', ['cap', 'sync', 'android'])
    }
    if (genre === 'expo' && !existe(projet(), 'android')) await exiger('npx', ['expo', 'prebuild', '-p', 'android', '--no-install'])
    if (genre === 'react' && scripts.codegen) await lancer(etat.gestion, ['run', 'codegen'])
    sortie = await compilerGradle(path.join(projet(), 'android'), ['-PreactNativeArchitectures=arm64-v8a'])
  }
  const apks = fichiers(sortie, (n) => n.endsWith('.apk'), 10).filter((f) => fs.statSync(f).mtimeMs >= debut - 5000)
  const choisi = choisirApk(apks)
  if (!choisi) throw new Arret('RIEN', `Aucun APK dans ${path.relative(SRC, sortie)}`)
  dire(`APK : ${path.relative(SRC, choisi)}`)
  fs.copyFileSync(choisi, path.join(SORTIE, 'appli.apk'))
  fs.writeFileSync(path.join(SORTIE, 'rapport.json'), JSON.stringify({ ok: true, commit: etat.commit, variante: etat.variante, fichier: path.basename(choisi), notes: etat.notes }))
}

// ----------------------------------------------------------------

const PHASES = { code, outils, compiler }
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) && PHASES[process.argv[2]]) {
  try {
    await PHASES[process.argv[2]]()
    garder()
    process.exit(0)
  } catch (e) {
    const { motif: raison = 'AUTRE', texte = String(e?.stack ?? e) } = e ?? {}
    fs.mkdirSync(SORTIE, { recursive: true })
    fs.writeFileSync(path.join(SORTIE, 'rapport.json'), JSON.stringify({ ok: false, motif: raison, detail: texte, commit: etat.commit, notes: etat.notes }))
    if (etat.debut) garder()
    console.log(`\n\x1b[1;31m» Arrêt : ${raison}\x1b[0m\n${texte}`)
    process.exit(1)
  }
}
