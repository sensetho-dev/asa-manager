import { useCallback, useEffect, useMemo, useState } from 'react';

import { api } from '../api.js';
import type { PlayerInfo, ProfileRuntime, ServerProfile, StoredCreature } from '../../../shared/types.js';

/**
 * Creatures en cryopode et oeufs fecondes.
 *
 * Ils echappent au recensement des creatures, et pour une raison de fond :
 * ce sont des OBJETS, pas des acteurs du monde. Or une base d'elevage garde
 * l'essentiel de sa valeur genetique au froid — sans cette vue, la partie la
 * plus precieuse du cheptel reste invisible.
 *
 * La lecture part d'un joueur connecte : le plugin fouille son inventaire,
 * puis les coffres et montures de sa tribu dans un rayon. Il n'y a pas de vue
 * « serveur entier », et c'est voulu : le controle d'acces reste par tribu.
 */
export function StoredPanel({
  profile,
  runtime,
}: {
  profile: ServerProfile;
  runtime: ProfileRuntime | undefined;
}) {
  const [joueurs, setJoueurs] = useState<PlayerInfo[]>([]);
  const [eos, setEos] = useState('');
  const [rayon, setRayon] = useState(30000);
  const [recherche, setRecherche] = useState('');
  const [trouves, setTrouves] = useState<StoredCreature[] | null>(null);
  const [vides, setVides] = useState(0);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);

  const enLigne = runtime?.status === 'running';

  useEffect(() => {
    if (!enLigne) return;
    api
      .players(profile.id)
      .then((liste) => {
        setJoueurs(liste);
        setEos((actuel) => actuel || (liste[0]?.id ?? ''));
      })
      .catch(() => setJoueurs([]));
  }, [profile.id, enLigne]);

  const chercher = useCallback(async () => {
    if (!eos) return;
    setCharge(true);
    setErreur(null);
    try {
      const reponse = await api.storedCreatures(profile.id, eos, rayon);
      // Les cryopodes vides sont comptes, jamais listes : quinze lignes
      // « Empty Cryopod » noieraient les quatre qui portent une creature.
      setTrouves(reponse.found.filter((e) => !e.empty));
      setVides(reponse.found.filter((e) => e.empty).length);
    } catch (cause) {
      setErreur((cause as Error).message);
      setTrouves(null);
    } finally {
      setCharge(false);
    }
  }, [profile.id, eos, rayon]);

  const besoin = recherche.trim().toLowerCase();
  const visibles = useMemo(() => {
    if (!trouves) return [];
    if (!besoin) return trouves;
    return trouves.filter(
      (e) =>
        e.species.toLowerCase().includes(besoin)
        || e.name.toLowerCase().includes(besoin)
        || e.traits.some((t) => t.toLowerCase().includes(besoin))
        || (e.container ?? '').toLowerCase().includes(besoin),
    );
  }, [trouves, besoin]);

  const pods = visibles.filter((e) => e.kind === 'cryopod');
  const oeufs = visibles.filter((e) => e.kind === 'egg');

  return (
    <div className="panel">
      <div className="toolbar">
        <h3 style={{ margin: 0 }}>Cryopodes et oeufs</h3>
        {trouves && (
          <span className="badge">
            {pods.length} creature(s) au froid &middot; {oeufs.length} oeuf(s)
          </span>
        )}
        <span className="spacer" />
        <div className="field" style={{ width: 200, margin: 0 }}>
          <select value={eos} onChange={(e) => setEos(e.target.value)} disabled={!enLigne}>
            {joueurs.length === 0 && <option value="">Aucun joueur connecte</option>}
            {joueurs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ width: 110, margin: 0 }}>
          <input
            type="number"
            min={1000}
            step={5000}
            value={rayon}
            onChange={(e) => setRayon(Number(e.target.value) || 30000)}
            title="Rayon de fouille, en unites Unreal (100 = 1 metre)"
          />
        </div>
        <button type="button" className="primary" onClick={() => void chercher()} disabled={!eos || charge}>
          {charge ? 'Lecture...' : 'Chercher'}
        </button>
      </div>

      <p className="hint">
        La fouille part du joueur choisi : son inventaire, puis les coffres, cryofrigos et montures de sa
        tribu dans le rayon. Un cryopode s&rsquo;appelle <span className="mono">Empty Cryopod</span> meme
        plein &mdash; seule la presence de donnees distingue un pod occupe.
      </p>

      {!enLigne && <div className="message">Serveur hors ligne : la lecture passe par le plugin.</div>}
      {erreur && <div className="message error">{erreur}</div>}

      {trouves && (
        <>
          <div className="field" style={{ maxWidth: 320 }}>
            <input
              type="search"
              placeholder="Filtrer par espece, nom, trait ou contenant"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
            />
          </div>

          {vides > 0 && (
            <p className="desc" style={{ marginTop: 0 }}>
              {vides} cryopode(s) vide(s), comptes mais non listes.
            </p>
          )}

          {pods.length > 0 && (
            <>
              <h4>Au froid</h4>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 28 }} />
                    <th>Espece</th>
                    <th style={{ width: 80 }}>Niveau</th>
                    <th style={{ width: 90 }}>Sexe</th>
                    <th style={{ width: 130 }}>Empreinte</th>
                    <th>Traits</th>
                    <th style={{ width: 150 }}>Ou</th>
                  </tr>
                </thead>
                <tbody>
                  {pods.map((e, i) => (
                    <PodRow key={`pod-${i}`} pod={e} />
                  ))}
                </tbody>
              </table>
            </>
          )}

          {oeufs.length > 0 && <EggTable oeufs={oeufs} />}

          {visibles.length === 0 && (
            <p className="log-empty" style={{ margin: 0 }}>
              {besoin
                ? `Rien ne correspond a « ${recherche.trim()} ».`
                : 'Aucun cryopode plein ni oeuf feconde.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Code, libelle, et vrai si la valeur est un multiplicateur plutot qu'une quantite */
const CRYO_STATS: ReadonlyArray<readonly [string, string, boolean]> = [
  ['hp', 'Sante', false],
  ['st', 'Endurance', false],
  ['ox', 'Oxygene', false],
  ['fo', 'Nourriture', false],
  ['we', 'Poids', false],
  ['me', 'Melee', true],
  ['sp', 'Vitesse', true],
  ['to', 'Torpeur', false],
];

function nombre(v: number | undefined, multiplicateur: boolean): string {
  if (v === undefined) return '—';
  return multiplicateur ? `×${v.toFixed(2)}` : String(Math.round(v));
}

function PodRow({ pod }: { pod: StoredCreature }) {
  const [ouvert, setOuvert] = useState(false);
  const detail = Boolean(pod.maxValues && Object.keys(pod.maxValues).length > 0);

  return (
    <>
      <tr
        style={detail ? { cursor: 'pointer' } : undefined}
        onClick={() => detail && setOuvert(!ouvert)}
      >
        <td style={{ textAlign: 'center', color: 'var(--text-faint)' }}>
          {detail ? (ouvert ? '▾' : '▸') : ''}
        </td>
        <td>
          {pod.species}
          {pod.name && (
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>&laquo; {pod.name} &raquo;</div>
          )}
        </td>
        <td className="mono">{pod.level || '—'}</td>
        <td>{pod.female === undefined ? '—' : pod.female ? 'Femelle' : 'Male'}</td>
        <td style={{ fontSize: 12 }}>{pod.imprinter ?? '—'}</td>
        <td style={{ fontSize: 12 }}>{pod.traits.length > 0 ? pod.traits.join(', ') : '—'}</td>
        <td style={{ fontSize: 12 }}>
          {pod.container ?? pod.where}
          {pod.lat !== undefined && (
            <div className="mono" style={{ color: 'var(--text-faint)' }}>
              {pod.lat.toFixed(1)} ; {pod.lon?.toFixed(1)}
            </div>
          )}
        </td>
      </tr>

      {ouvert && detail && (
        <tr>
          <td colSpan={7} style={{ background: 'rgba(255,255,255,0.02)', padding: '10px 16px' }}>
            <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <table style={{ margin: 0, width: 'auto' }}>
                <thead>
                  <tr>
                    <th>Statistique</th>
                    <th style={{ width: 80, textAlign: 'right' }}>Points</th>
                    <th style={{ width: 100, textAlign: 'right' }}>Maximum</th>
                    <th style={{ width: 100, textAlign: 'right' }}>Actuel</th>
                  </tr>
                </thead>
                <tbody>
                  {CRYO_STATS.filter(([c]) => pod.maxValues?.[c] !== undefined).map(([c, nom, mult]) => (
                    <tr key={c}>
                      <td>{nom}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {pod.points?.[c] ?? <span style={{ color: 'var(--text-faint)' }}>&mdash;</span>}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {nombre(pod.maxValues?.[c], mult)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', color: 'var(--text-dim)' }}>
                        {nombre(pod.values?.[c], mult)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ maxWidth: 300 }}>
                {pod.points ? (
                  <p className="desc" style={{ marginTop: 0 }}>
                    Les <strong>points</strong> sont retrouves par calcul : la valeur d&rsquo;une
                    statistique vaut <span className="mono">base &times; (1 + increment &times; points)</span>,
                    et la base de l&rsquo;espece a ete mesuree sur un exemplaire vivant present autour de
                    toi. Ce sont eux qui se transmettent a la descendance.
                  </p>
                ) : (
                  <p className="desc" style={{ marginTop: 0 }}>
                    Points non calcules : cette espece n&rsquo;a jamais ete mesuree. Sors-en une du
                    froid, ou approche-toi d&rsquo;un exemplaire vivant, puis relance la recherche. Une
                    seule observation suffit &mdash; elle est conservee et servira ensuite a toutes les
                    betes de cette espece, meme si aucune n&rsquo;est a portee.
                  </p>
                )}
                <p className="desc">
                  Melee et vitesse restent sans points : elles portent le bonus d&rsquo;apprivoisement et
                  celui de l&rsquo;empreinte, ce qui ajoute une inconnue a l&rsquo;equation.
                </p>
                {pod.colours.length > 0 && (
                  <p className="desc" style={{ marginBottom: 0 }}>
                    Couleurs : {pod.colours.join(', ')}
                  </p>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

const EGG_STATS: ReadonlyArray<readonly [string, string]> = [
  ['hp', 'Sante'],
  ['st', 'End.'],
  ['ox', 'Oxy.'],
  ['fo', 'Nour.'],
  ['we', 'Poids'],
  ['me', 'Melee'],
  ['sp', 'Vit.'],
];

function EggTable({ oeufs }: { oeufs: StoredCreature[] }) {
  return (
    <>
      <h4 style={{ marginTop: 20 }}>Oeufs fecondes</h4>
      <p className="desc" style={{ marginTop: 0 }}>
        Les points affiches sont ceux dont heritera la creature a l&rsquo;eclosion : leur somme donne son
        niveau. C&rsquo;est ce qui permet de trier une couvee sans faire eclore.
      </p>
      <table>
        <thead>
          <tr>
            <th>Espece</th>
            <th style={{ width: 80 }}>Niveau</th>
            {EGG_STATS.map(([code, nom]) => (
              <th key={code} style={{ width: 62, textAlign: 'right' }}>
                {nom}
              </th>
            ))}
            <th style={{ width: 90 }}>Mutations</th>
            <th style={{ width: 130 }}>Ou</th>
          </tr>
        </thead>
        <tbody>
          {oeufs.map((e, i) => {
            const mutations = Object.values(e.mutations ?? {}).reduce((a, b) => a + b, 0);
            return (
              <tr key={`egg-${i}`}>
                <td>{e.species}</td>
                <td className="mono">{e.level || '—'}</td>
                {EGG_STATS.map(([code]) => (
                  <td key={code} className="mono" style={{ textAlign: 'right' }}>
                    {e.points?.[code] ?? <span style={{ color: 'var(--text-faint)' }}>&mdash;</span>}
                  </td>
                ))}
                <td className="mono">{mutations || '—'}</td>
                <td style={{ fontSize: 12 }}>{e.container ?? e.where}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
