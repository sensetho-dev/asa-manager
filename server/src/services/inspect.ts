import type {
  ContainerInfo,
  DinoCensus,
  DinoFilter,
  PlayerContainers,
  PlayerDetail,
  PlayerInventory,
  PlayerStructures,
  ServerProfile,
  StoredCensus,
  StoredCreature,
  WorldPosition,
} from '../../../shared/types.js';
import { hasAsaApi } from './paths.js';
import { fusionnerEspeces, lireEspeces, type Calibrage } from './species.js';
import { exec } from './serverProcess.js';

/**
 * Inspection detaillee des joueurs.
 *
 * Le RCON natif d'ARK ne sait que lister les joueurs connectes : ni position,
 * ni inventaire, ni constructions. Ces informations viennent donc du plugin
 * AsaQoL, qui les renvoie en JSON. Sans le plugin, les fonctions ci-dessous
 * l'indiquent explicitement plutot que de renvoyer des donnees vides.
 */

export class InspectUnavailable extends Error {
  constructor(message = "Le plugin AsaQoL n'est pas disponible sur ce serveur") {
    super(message);
  }
}

/**
 * Execute une commande du plugin et analyse sa reponse JSON.
 *
 * ARK repond « Server received, But no response!! » aux commandes qu'il ne
 * connait pas : cette phrase n'etant pas du JSON, l'analyse echoue et signale
 * l'absence du plugin sans laisser croire a un serveur vide.
 */
export async function pluginJson<T>(profile: ServerProfile, command: string): Promise<T> {
  if (!hasAsaApi(profile)) throw new InspectUnavailable();

  return parsePluginResponse<T>((await exec(profile, command)).trim());
}

/**
 * rief Analyse la reponse d'une commande du plugin.
 *
 * Isolee pour etre eprouvee : c'est ici qu'un defaut a fait passer des remises
 * reussies pour des echecs.
 */
export function parsePluginResponse<T>(response: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(response);
  } catch {
    throw new InspectUnavailable(
      "Le plugin AsaQoL n'a pas repondu. Verifiez son chargement dans le journal d'AsaApi.",
    );
  }

  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    // C'est la valeur qui fait foi, jamais la seule presence de la cle :
    // certaines reponses la portent systematiquement, vide en cas de succes.
    // Se fier a sa presence transformait chaque remise reussie en erreur au
    // message vide, donc en « Erreur HTTP 400 » sans explication.
    const detail = String((parsed as { error: unknown }).error ?? '').trim();
    if (detail) throw new Error(detail);
  }

  return parsed as T;
}

interface RawPosition {
  x?: number;
  y?: number;
  z?: number;
  lat?: number;
  lon?: number;
}

function toPosition(raw: RawPosition | undefined): WorldPosition | null {
  if (!raw || raw.x === undefined || raw.lat === undefined) return null;

  return {
    x: raw.x,
    y: raw.y ?? 0,
    z: raw.z ?? 0,
    lat: raw.lat,
    lon: raw.lon ?? 0,
  };
}

export async function listPlayerDetails(profile: ServerProfile): Promise<PlayerDetail[]> {
  const payload = await pluginJson<{ players: (PlayerDetail & RawPosition)[] }>(profile, 'qol.players');

  return (payload.players ?? []).map((player) => ({
    index: player.index,
    name: player.name,
    platformName: player.platformName,
    eosId: player.eosId,
    playerId: player.playerId,
    tribeId: player.tribeId,
    dead: player.dead,
    riding: player.riding,
    position: toPosition(player),
  }));
}

/** Les identifiants EOS sont hexadecimaux : tout le reste est refuse avant d'atteindre le RCON */
function assertEosId(eosId: string): void {
  if (!/^[0-9a-f]{16,64}$/i.test(eosId)) {
    throw new Error('Identifiant EOS invalide');
  }
}

export async function playerInventory(profile: ServerProfile, eosId: string): Promise<PlayerInventory> {
  assertEosId(eosId);
  return pluginJson<PlayerInventory>(profile, `qol.inventory ${eosId}`);
}

export interface DinoQuery {
  filter: DinoFilter;
  species: string;
  minLevel: number;
  radius: number;
  offset: number;
  limit: number;
}

/**
 * Recense les creatures de la carte.
 *
 * Le filtrage par espece et par niveau est fait cote serveur de jeu : une carte
 * peuplee compte plusieurs dizaines de milliers de creatures, et tout rapatrier
 * pour filtrer ici prendrait plusieurs minutes.
 */
export async function listDinos(profile: ServerProfile, query: DinoQuery): Promise<DinoCensus> {
  const parts = [
    `filter=${query.filter}`,
    `radius=${Math.round(query.radius)}`,
    `offset=${Math.max(0, Math.round(query.offset))}`,
    `limit=${Math.max(1, Math.round(query.limit))}`,
  ];

  if (query.minLevel > 0) parts.push(`minlevel=${Math.round(query.minLevel)}`);

  // Les arguments sont separes par des espaces : un critere en contenant
  // casserait l'analyse cote plugin
  const species = query.species.trim().replace(/\s+/g, '');
  if (species) parts.push(`species=${species}`);

  const payload = await pluginJson<{
    filter: DinoFilter;
    radius: number;
    matched: number;
    offset: number;
    returned: number;
    truncated: boolean;
    dinos: {
      s: string;
      n: string;
      t: boolean;
      l: number;
      lb: number;
      f: boolean;
      g: number;
      lat: number;
      lon: number;
      // Renvoyes par le plugin depuis la 1.1, absents des versions anterieures
      tm?: string;
      im?: string;
      ow?: string;
      pw?: Record<string, number>;
      pt?: Record<string, number>;
      mv?: Record<string, number>;
    }[];
  }>(profile, `qol.dinos ${parts.join(' ')}`);

  return {
    filter: payload.filter,
    radius: payload.radius,
    matched: payload.matched,
    offset: payload.offset,
    returned: payload.returned,
    truncated: payload.truncated,
    dinos: (payload.dinos ?? []).map((raw) => ({
      species: raw.s,
      name: raw.n,
      tamed: raw.t,
      level: raw.l,
      baseLevel: raw.lb,
      female: raw.f,
      tribeId: raw.g,
      lat: raw.lat,
      lon: raw.lon,
      // Une chaine vide vaut absence : le plugin renvoie "" pour une creature
      // sauvage, et l'interface ne doit pas afficher un champ vide.
      tamer: raw.tm || undefined,
      imprinter: raw.im || undefined,
      owner: raw.ow || undefined,
      wildPoints: raw.pw,
      tamedPoints: raw.pt,
      maxValues: raw.mv,
    })),
  };
}

/**
 * Un cryopode range sa creature dans `CustomItemDatas`. Le bloc d'octets y est
 * une sauvegarde serialisee, hors de portee — mais la structure porte aussi
 * des chaines, et c'est la que tout se trouve. Les index ci-dessous ont ete
 * RELEVES sur un serveur reel, pas deduits : le plugin a d'abord vide la
 * structure telle quelle, et cette table en est la lecture.
 */
const CRYO = {
  classe: 0,
  /** « Argentavis - Lvl 224 (Argentavis) », ou le nom donne s'il y en a un */
  libelle: 1,
  couleurs: 2,
  sexe: 4,
  empreinteur: 8,
  espece: 9,
  traits: 11,
} as const;

/**
 * Les 35 flottants d'un cryopode : onze valeurs courantes, puis onze maxima,
 * puis treize champs non identifies qu'on laisse de cote.
 *
 * L'ordre suit `EPrimalCharacterStatusValue`, tronque avant la vitesse
 * d'artisanat. Il a ete RELEVE, et verifie sur deux betes : le poids porte y
 * tranche sans ambiguite — 1,7 contre 640 de capacite sur un Argentavis, 0
 * contre 199,2 sur un Pteranodon — la ou sante ou endurance, egales de part
 * et d'autre, n'auraient rien prouve.
 */
const STATS_CRYO = ['hp', 'st', 'to', 'ox', 'fo', 'wa', 'te', 'we', 'me', 'sp', 'tf'] as const;

function statsDepuisFlottants(floats: number[] | undefined): {
  values?: Record<string, number>;
  maxValues?: Record<string, number>;
} {
  // Moins de deux series completes : on ne tente rien plutot que d'afficher
  // des colonnes decalees.
  if (!floats || floats.length < STATS_CRYO.length * 2) return {};

  const values: Record<string, number> = {};
  const maxValues: Record<string, number> = {};

  STATS_CRYO.forEach((code, i) => {
    const courant = floats[i];
    const maxi = floats[STATS_CRYO.length + i];
    if (courant !== undefined && courant !== 0) values[code] = courant;
    if (maxi !== undefined && maxi !== 0) maxValues[code] = maxi;
  });

  return { values, maxValues };
}

function texte(source: string[] | undefined, index: number): string {
  return (source?.[index] ?? '').trim();
}

/**
 * Extrait le niveau du libelle, seul endroit ou il figure.
 *
 * Le jeu ecrit « Argentavis - Lvl 224 (Argentavis) ». On ne cherche donc pas
 * un nombre quelconque — le nom donne a la bete peut en contenir un — mais
 * celui qui suit « Lvl ».
 */
function niveauDepuisLibelle(libelle: string): number {
  const m = /\bLvl\s+(\d+)/i.exec(libelle);
  return m ? Number(m[1]) : 0;
}

/**
 * Le nom propre de la creature, s'il diffère de son espece.
 *
 * Le libelle vaut « <nom> - Lvl <n> (<espece>) ». Quand la bete n'a pas ete
 * renommee, le jeu y remet l'espece : on ne veut pas l'afficher deux fois.
 */
function nomDepuisLibelle(libelle: string, espece: string): string {
  const avant = libelle.split(' - Lvl')[0]?.trim() ?? '';
  if (!avant || avant === espece) return '';
  // Un bebe s'annonce « Baby Phiomia » : le prefixe n'est pas un nom donne
  if (avant === `Baby ${espece}`) return '';
  return avant;
}

function especeDepuisLibelle(libelle: string, repli: string): string {
  const m = /\(([^)]+)\)\s*$/.exec(libelle);
  return (m?.[1] ?? repli).trim();
}

/** « TRAITS:Distracting[0] » ou une liste separee par des virgules */
function traitsDepuis(brut: string): string[] {
  const corps = brut.replace(/^TRAITS:/i, '').trim();
  if (!corps) return [];
  return corps
    .split(',')
    .map((t) => t.replace(/\[\d+\]\s*$/, '').trim())
    .filter(Boolean);
}

/** « PrimalItemConsumable_Egg_Baryonyx_Fertilized » -> « Baryonyx » */
function especeDepuisOeuf(item: string): string {
  const m = /Egg_(.+?)_Fertilized/i.exec(item);
  return m?.[1]?.replace(/_/g, ' ') ?? item;
}



/**
 * Statistiques dont l'inversion est fiable.
 *
 * Melee et vitesse en sont exclues, et pas par prudence excessive : elles
 * portent le bonus d'efficacite d'apprivoisement et celui de l'empreinte.
 * L'inversion y rend 39,22 point la ou les cinq autres rendent des entiers
 * exacts — le signe que l'equation y a une inconnue de plus.
 */
const INVERSIBLES = ['hp', 'st', 'ox', 'fo', 'we'] as const;

/**
 * Mesure les coefficients des especes presentes vivantes autour du joueur.
 *
 * La formule d'ARK s'ecrit `valeur = base x (1 + increment x points)`. Points
 * et valeur etant connus sur une bete vivante, la base s'en deduit — et elle
 * vaut ensuite pour toute l'espece, y compris ce qui dort au froid.
 *
 * Les betes ayant gagne des niveaux APRES apprivoisement sont ecartees : leurs
 * valeurs incluent ces montees, et la base qu'on en tirerait serait fausse.
 */
async function calibrer(
  profile: ServerProfile,
  eosId: string,
  radius: number,
): Promise<Record<string, Calibrage>> {
  const payload = await pluginJson<{
    species: Record<
      string,
      {
        extraLevel: number;
        maxValues: Record<string, number>;
        perWildLevel: Record<string, number>;
        wildPoints: Record<string, number>;
        tamedPoints?: Record<string, number>;
      }
    >;
  }>(profile, `qol.species live ${eosId} ${Math.round(radius)}`);

  const table: Record<string, Calibrage> = {};

  for (const [espece, v] of Object.entries(payload.species ?? {})) {
    const base: Record<string, number> = {};
    const inc: Record<string, number> = {};

    for (const code of INVERSIBLES) {
      // Une statistique montee apres apprivoisement porte ces montees dans sa
      // valeur : elle ne peut plus servir d'etalon. On ecarte la STATISTIQUE,
      // pas la bete — un Parasaure monte en poids reste un bon etalon pour sa
      // sante, son endurance, son oxygene et sa nourriture.
      if ((v.tamedPoints?.[code] ?? 0) > 0) continue;

      const increment = v.perWildLevel?.[code] ?? 0;
      const valeur = v.maxValues?.[code];
      if (!increment || valeur === undefined || valeur <= 0) continue;

      const points = v.wildPoints?.[code] ?? 0;
      const facteur = 1 + increment * points;
      if (facteur <= 0) continue;

      base[code] = valeur / facteur;
      inc[code] = increment;
    }

    const connu = table[espece];
    if (Object.keys(base).length > Object.keys(connu?.base ?? {}).length) {
      table[espece] = { base, inc };
    }
  }

  return table;
}

/** Points de niveau d'une bete au froid, retrouves depuis ses valeurs */
function pointsDepuisValeurs(
  valeurs: Record<string, number> | undefined,
  calibrage: Calibrage | undefined,
): Record<string, number> | undefined {
  if (!valeurs || !calibrage) return undefined;

  const points: Record<string, number> = {};
  for (const code of INVERSIBLES) {
    const v = valeurs[code];
    const b = calibrage.base[code];
    const i = calibrage.inc[code];
    if (v === undefined || !b || !i) continue;

    const brut = (v / b - 1) / i;
    // Un point est un entier. Un ecart de plus d'un dixieme signale une
    // formule qui ne s'applique pas — bonus d'empreinte, mutation, espece mal
    // calibree — et il vaut mieux ne rien afficher qu'un nombre invente.
    const arrondi = Math.round(brut);
    if (arrondi < 0 || Math.abs(brut - arrondi) > 0.1) continue;

    points[code] = arrondi;
  }

  return Object.keys(points).length > 0 ? points : undefined;
}

export async function storedCreatures(
  profile: ServerProfile,
  eosId: string,
  radius: number,
): Promise<StoredCensus> {
  assertEosId(eosId);

  const payload = await pluginJson<{
    radius: number;
    cryopods: number;
    eggs: number;
    truncated: boolean;
    found: {
      kind: 'cryopod' | 'egg';
      item: string;
      label: string;
      custom: string;
      where: string;
      container?: string;
      lat?: number;
      lon?: number;
      points?: Record<string, number>;
      mutations?: Record<string, number>;
      data?: { name: string; strings: string[]; floats: number[]; names: string[] }[];
    }[];
  }>(profile, `qol.stored ${eosId} ${Math.round(radius)}`);

  // Ce qu'on a deja mesure une fois reste acquis : la base d'une espece est
  // une constante du jeu. Les betes vivantes presentes maintenant ne servent
  // qu'a enrichir cette table, et a corriger ce qu'une mise a jour aurait
  // deplace.
  let table: Record<string, Calibrage> = {};
  try {
    const fraiches = await calibrer(profile, eosId, radius);
    table = await fusionnerEspeces(fraiches);
  } catch {
    // Sans serveur ou sans bete a portee, la table conservee suffit souvent
    try {
      const gardees = await lireEspeces();
      table = Object.fromEntries(
        Object.entries(gardees).map(([k, v]) => [k, { base: v.base, inc: v.inc }]),
      );
    } catch {
      table = {};
    }
  }

  const found = (payload.found ?? []).map((raw): StoredCreature => {
    const commun = {
      where: raw.where,
      container: raw.container,
      lat: raw.lat,
      lon: raw.lon,
      traits: [] as string[],
      colours: [] as string[],
    };

    if (raw.kind === 'egg') {
      return {
        ...commun,
        kind: 'egg',
        species: especeDepuisOeuf(raw.item),
        name: '',
        // Un oeuf n'a pas de niveau : il a des points, dont la somme donnera
        // le niveau de la creature a l'eclosion.
        level: Object.values(raw.points ?? {}).reduce((a, b) => a + b, 0),
        points: raw.points,
        mutations: raw.mutations,
        empty: false,
      };
    }

    // L'objet s'appelle « Empty Cryopod » meme plein : c'est la presence des
    // donnees, et elle seule, qui distingue un pod occupe d'un pod vide.
    const bloc = raw.data?.find((d) => d.name === 'Dino');
    if (!bloc) {
      return { ...commun, kind: 'cryopod', species: '', name: '', level: 0, empty: true };
    }

    const libelle = texte(bloc.strings, CRYO.libelle);
    const espece = especeDepuisLibelle(libelle, texte(bloc.strings, CRYO.espece));
    const sexe = texte(bloc.strings, CRYO.sexe).toUpperCase();

    return {
      ...commun,
      kind: 'cryopod',
      species: espece,
      name: nomDepuisLibelle(libelle, espece),
      level: niveauDepuisLibelle(libelle),
      female: sexe === 'FEMALE' ? true : sexe === 'MALE' ? false : undefined,
      imprinter: texte(bloc.strings, CRYO.empreinteur) || undefined,
      traits: traitsDepuis(texte(bloc.strings, CRYO.traits)),
      colours: (bloc.names ?? []).filter((n) => n && n !== 'Unused'),
      ...(() => {
        const stats = statsDepuisFlottants(bloc.floats);
        // La classe est dans la premiere chaine, suffixee de l'identifiant
        // d'instance : « Argent_Character_BP_C_2146995208 ».
        const classe = texte(bloc.strings, CRYO.classe).replace(/_\d+$/, '');
        return { ...stats, points: pointsDepuisValeurs(stats.maxValues, table[classe]) };
      })(),
      empty: false,
    };
  });

  return {
    radius: payload.radius,
    cryopods: payload.cryopods,
    eggs: payload.eggs,
    truncated: payload.truncated,
    found,
  };
}

export async function playerContainers(
  profile: ServerProfile,
  eosId: string,
  radius: number,
): Promise<PlayerContainers> {
  assertEosId(eosId);

  const safeRadius = Number.isFinite(radius) && radius > 0 ? Math.min(radius, 500_000) : 30_000;
  const payload = await pluginJson<
    Omit<PlayerContainers, 'containers' | 'center'> & {
      center: RawPosition;
      containers: (RawPosition & Omit<ContainerInfo, 'position'>)[];
    }
  >(profile, `qol.containers ${eosId} ${Math.round(safeRadius)}`);

  return {
    ...payload,
    center: toPosition(payload.center) ?? { x: 0, y: 0, z: 0, lat: 0, lon: 0 },
    containers: (payload.containers ?? []).map((container) => ({
      kind: container.kind,
      name: container.name,
      itemCount: container.itemCount,
      returned: container.returned,
      items: container.items,
      position: toPosition(container) ?? { x: 0, y: 0, z: 0, lat: 0, lon: 0 },
    })),
  };
}

export async function playerStructures(
  profile: ServerProfile,
  eosId: string,
  radius: number,
): Promise<PlayerStructures> {
  assertEosId(eosId);

  const safeRadius = Number.isFinite(radius) && radius > 0 ? Math.min(radius, 500_000) : 30_000;
  const payload = await pluginJson<
    Omit<PlayerStructures, 'structures' | 'center'> & {
      center: RawPosition;
      structures: (RawPosition & { name: string })[];
    }
  >(profile, `qol.structures ${eosId} ${Math.round(safeRadius)}`);

  return {
    ...payload,
    center: toPosition(payload.center) ?? { x: 0, y: 0, z: 0, lat: 0, lon: 0 },
    structures: (payload.structures ?? []).map((structure) => ({
      name: structure.name,
      position: toPosition(structure) ?? { x: 0, y: 0, z: 0, lat: 0, lon: 0 },
    })),
  };
}

/**
 * Valeurs reellement appliquees par le serveur.
 *
 * Une cle ecrite dans la mauvaise section d'un .ini est ignoree sans message :
 * la configuration parait juste et n'a aucun effet. Lire la valeur vivante
 * transforme cette supposition en fait observable — c'est la seule facon de
 * savoir si un reglage a pris.
 */
export async function readGameModeSettings(
  profile: ServerProfile,
): Promise<Record<string, number | boolean>> {
  const payload = await pluginJson<{ settings: Record<string, number | boolean> }>(
    profile,
    'qol.gamemode',
  );
  return payload.settings ?? {};
}
