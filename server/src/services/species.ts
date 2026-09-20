import { promises as fs } from 'node:fs';
import path from 'node:path';

import { dataDir } from './paths.js';

/**
 * Coefficients de statistique par espece, mesures et conserves.
 *
 * La valeur de base d'une espece est une CONSTANTE du jeu : la sante de base
 * de l'Argentavis vaut 365 aujourd'hui, demain, et sur n'importe quel serveur.
 * La remesurer a chaque recherche n'apporte rien — et surtout, la perdre des
 * qu'aucun exemplaire vivant n'est a portee prive d'une reponse qu'on detient
 * deja.
 *
 * Le fichier s'enrichit donc au fil des observations. Une espece vue vivante
 * une seule fois reste lisible ensuite, y compris pour les betes qui dorment
 * au froid alors qu'aucune de leur espece ne se promene.
 */

export type Calibrage = { base: Record<string, number>; inc: Record<string, number> };

/** Ce qu'on sait d'une espece, et quand on l'a appris */
type Entree = Calibrage & {
  /** Build du serveur au moment de la mesure : une mise a jour peut deplacer les bases */
  build?: string;
  measured: string;
};

type Fichier = { species: Record<string, Entree> };

function fichier(): string {
  return path.join(dataDir(), 'species.json');
}

export async function lireEspeces(): Promise<Record<string, Entree>> {
  try {
    const brut = await fs.readFile(fichier(), 'utf8');
    const parse = JSON.parse(brut) as Fichier;
    return parse.species ?? {};
  } catch {
    // Absent au premier lancement, ou illisible : on repart d'une table vide
    // plutot que d'empecher la lecture des cryopodes.
    return {};
  }
}

/**
 * Fusionne de nouvelles mesures dans la table conservee.
 *
 * Une mesure fraiche l'emporte TOUJOURS sur une mesure gardee. C'est ce qui
 * rend la table auto-corrigeante : si une mise a jour du jeu deplace la base
 * d'une espece, la valeur se corrige des qu'un exemplaire vivant repasse a
 * portee, sans intervention ni invalidation a decider.
 *
 * Les anciennes valeurs ne servent qu'a combler les trous.
 */
export async function fusionnerEspeces(
  fraiches: Record<string, Calibrage>,
  build?: string,
): Promise<Record<string, Calibrage>> {
  const connues = await lireEspeces();
  const quand = new Date().toISOString();
  let change = false;

  for (const [espece, mesure] of Object.entries(fraiches)) {
    const ancienne = connues[espece];
    const base = { ...(ancienne?.base ?? {}), ...mesure.base };
    const inc = { ...(ancienne?.inc ?? {}), ...mesure.inc };

    const identique =
      ancienne !== undefined
      && JSON.stringify(base) === JSON.stringify(ancienne.base)
      && JSON.stringify(inc) === JSON.stringify(ancienne.inc);

    if (identique) continue;

    connues[espece] = { base, inc, build, measured: quand };
    change = true;
  }

  if (change) {
    try {
      const cible = fichier();
      const temp = `${cible}.tmp`;
      await fs.mkdir(path.dirname(cible), { recursive: true });
      await fs.writeFile(temp, JSON.stringify({ species: connues }, null, 2), 'utf8');
      await fs.rename(temp, cible);
    } catch {
      // Un disque en lecture seule ne doit pas faire echouer la consultation :
      // la table reste valable pour cette requete, simplement pas conservee.
    }
  }

  const table: Record<string, Calibrage> = {};
  for (const [espece, e] of Object.entries(connues)) {
    table[espece] = { base: e.base, inc: e.inc };
  }
  return table;
}
