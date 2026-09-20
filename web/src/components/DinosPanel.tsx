import { useCallback, useEffect, useMemo, useState } from 'react';

import type { DinoCensus, DinoFilter, DinoInfo, ProfileRuntime, ServerProfile } from '../../../shared/types.js';
import { api } from '../api.js';

const PAGE_SIZE = 200;

type SortKey = 'species' | 'level' | 'sex' | 'lat' | 'lon' | 'status';

const FILTERS: { id: DinoFilter; label: string }[] = [
  { id: 'tamed', label: 'Apprivoisees' },
  { id: 'wild', label: 'Sauvages' },
  { id: 'all', label: 'Toutes' },
];

export function DinosPanel({
  profile,
  runtime,
}: {
  profile: ServerProfile;
  runtime: ProfileRuntime | undefined;
}) {
  const [filter, setFilter] = useState<DinoFilter>('tamed');
  const [species, setSpecies] = useState('');
  const [minLevel, setMinLevel] = useState(0);
  const [census, setCensus] = useState<DinoCensus | null>(null);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('level');
  const [ascending, setAscending] = useState(false);

  const running = runtime?.status === 'running';

  const load = useCallback(
    async (nextOffset: number) => {
      setLoading(true);
      setError(null);
      try {
        setCensus(
          await api.dinos(profile.id, { filter, species, minLevel, offset: nextOffset, limit: PAGE_SIZE }),
        );
        setOffset(nextOffset);
      } catch (cause) {
        setError((cause as Error).message);
        setCensus(null);
      } finally {
        setLoading(false);
      }
    },
    [profile.id, filter, species, minLevel],
  );

  // Chargement initial des seules creatures apprivoisees : leur nombre est borne,
  // contrairement aux sauvages qui se comptent par dizaines de milliers
  useEffect(() => {
    if (running) void load(0);
    // Les criteres ne relancent pas la requete : une recherche sur la carte
    // entiere est couteuse, elle reste declenchee a la demande
  }, [running]);

  const sorted = useMemo(() => {
    const rows = [...(census?.dinos ?? [])];
    const direction = ascending ? 1 : -1;

    rows.sort((a, b) => {
      switch (sort) {
        case 'species':
          return direction * a.species.localeCompare(b.species, 'fr');
        case 'sex':
          return direction * (Number(a.female) - Number(b.female));
        case 'status':
          return direction * (Number(a.tamed) - Number(b.tamed));
        case 'lat':
          return direction * (a.lat - b.lat);
        case 'lon':
          return direction * (a.lon - b.lon);
        default:
          return direction * (a.level - b.level);
      }
    });

    return rows;
  }, [census, sort, ascending]);

  function toggleSort(key: SortKey) {
    if (sort === key) setAscending((current) => !current);
    else {
      setSort(key);
      setAscending(false);
    }
  }

  const header = (key: SortKey, label: string, width?: number) => (
    <th
      style={{ width, cursor: 'pointer', userSelect: 'none' }}
      onClick={() => toggleSort(key)}
      title="Trier"
    >
      {label}
      {sort === key && <span style={{ marginLeft: 4 }}>{ascending ? '▲' : '▼'}</span>}
    </th>
  );

  const hasMore = census !== null && census.offset + census.returned < census.matched;

  return (
    <>
      {!running && <div className="message error">Le serveur n'est pas en ligne.</div>}
      {error && <div className="message error">{error}</div>}

      <div className="panel">
        <h3>Recensement</h3>
        <p className="hint">
          Espece et niveau sont filtres par le serveur de jeu : une carte peuplee compte plusieurs dizaines de
          milliers de creatures, tout rapatrier pour filtrer ici prendrait des minutes. Le tri, lui, s'applique
          a la page affichee.
        </p>

        <div className="row" style={{ flexWrap: 'wrap' }}>
          {FILTERS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={filter === entry.id ? 'primary' : ''}
              onClick={() => setFilter(entry.id)}
              disabled={!running || loading}
            >
              {entry.label}
            </button>
          ))}

          <input
            placeholder="Espece ou nom (ex. rex)"
            value={species}
            onChange={(e) => setSpecies(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && running && void load(0)}
            disabled={!running || loading}
            style={{ flex: 1, minWidth: 160 }}
          />

          <div className="field" style={{ width: 130, margin: 0 }}>
            <input
              type="number"
              min={0}
              value={minLevel}
              onChange={(e) => setMinLevel(Number(e.target.value) || 0)}
              disabled={!running || loading}
              title="Niveau minimum"
            />
          </div>

          <button type="button" className="primary" onClick={() => void load(0)} disabled={!running || loading}>
            {loading ? 'Recherche...' : 'Chercher'}
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="toolbar">
          <h3 style={{ margin: 0 }}>Creatures</h3>
          {census && (
            <span className="badge">
              {census.matched} sur la carte · {census.returned} affichees
            </span>
          )}
          <span className="spacer" />
          {census && census.offset > 0 && (
            <button type="button" onClick={() => void load(Math.max(0, offset - PAGE_SIZE))} disabled={loading}>
              Page precedente
            </button>
          )}
          {hasMore && (
            <button type="button" onClick={() => void load(offset + PAGE_SIZE)} disabled={loading}>
              Page suivante
            </button>
          )}
        </div>

        {census && census.matched > census.returned && (
          <p className="hint" style={{ marginTop: 0 }}>
            Resultats {census.offset + 1} a {census.offset + census.returned} sur {census.matched}. Affinez
            l'espece ou le niveau minimum pour reduire la liste.
          </p>
        )}

        {loading && <p className="log-empty">Recensement en cours...</p>}

        {!loading && sorted.length === 0 && !error && (
          <p className="log-empty" style={{ margin: 0 }}>
            {running ? 'Aucune creature ne correspond.' : 'Serveur hors ligne.'}
          </p>
        )}

        {sorted.length > 0 && (
          <div style={{ maxHeight: 520, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 28 }} />
                  {header('species', 'Espece')}
                  {header('status', 'Statut', 120)}
                  {header('level', 'Niveau', 90)}
                  {header('sex', 'Sexe', 100)}
                  <th style={{ width: 140 }}>Proprietaire</th>
                  {header('lat', 'Lat', 80)}
                  {header('lon', 'Lon', 80)}
                </tr>
              </thead>
              <tbody>
                {sorted.map((dino, index) => (
                  <DinoRow key={`${dino.species}-${dino.lat}-${dino.lon}-${index}`} dino={dino} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

/**
 * Noms des statistiques, dans l'ordre ou le plugin les indexe.
 *
 * Les codes courts viennent d'`EPrimalCharacterStatusValue` : les conserver
 * tels quels cote reseau evite d'expedier douze libelles par creature.
 */
const STATS: ReadonlyArray<readonly [string, string]> = [
  ['hp', 'Sante'],
  ['st', 'Endurance'],
  ['ox', 'Oxygene'],
  ['fo', 'Nourriture'],
  ['we', 'Poids'],
  ['me', 'Melee'],
  ['sp', 'Vitesse'],
  ['to', 'Torpeur'],
  ['cr', 'Artisanat'],
  ['wa', 'Eau'],
  ['te', 'Temperature'],
  ['tf', 'Resistance'],
];

function DinoRow({ dino }: { dino: DinoInfo }) {
  const [ouvert, setOuvert] = useState(false);

  // Le detail n'existe que si le plugin l'a renvoye. Sans lui, la fleche
  // n'apparait pas : mieux vaut pas de bouton qu'un bouton qui n'ouvre rien.
  const detail = Boolean(dino.wildPoints || dino.tamedPoints || dino.maxValues);

  return (
    <>
      <tr style={detail ? { cursor: 'pointer' } : undefined} onClick={() => detail && setOuvert(!ouvert)}>
        <td style={{ textAlign: 'center', color: 'var(--text-faint)' }}>
          {detail ? (ouvert ? '▾' : '▸') : ''}
        </td>
        <td>
          {dino.species}
          {dino.name && (
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>&laquo; {dino.name} &raquo;</div>
          )}
        </td>
        <td>
          <span className="badge">{dino.tamed ? 'apprivoisee' : 'sauvage'}</span>
        </td>
        <td>
          {dino.level}
          {dino.tamed && dino.level !== dino.baseLevel && (
            <span style={{ fontSize: 11, color: 'var(--text-faint)' }}> (base {dino.baseLevel})</span>
          )}
        </td>
        <td>{dino.female ? 'Femelle' : 'Male'}</td>
        <td style={{ fontSize: 12 }}>
          {dino.owner ?? <span style={{ color: 'var(--text-faint)' }}>&mdash;</span>}
        </td>
        <td className="mono">{dino.lat.toFixed(1)}</td>
        <td className="mono">{dino.lon.toFixed(1)}</td>
      </tr>

      {ouvert && detail && (
        <tr>
          <td colSpan={8} style={{ background: 'rgba(255,255,255,0.02)', padding: '10px 16px' }}>
            <DinoDetail dino={dino} />
          </td>
        </tr>
      )}
    </>
  );
}

function DinoDetail({ dino }: { dino: DinoInfo }) {
  const brut = dino.wildPoints ?? {};
  const tame = dino.tamedPoints ?? {};
  const valeurs = dino.maxValues ?? {};

  // On n'affiche que les statistiques qui portent une valeur : une creature
  // n'en utilise jamais les douze, et douze lignes vides noieraient les trois
  // qui comptent.
  const lignes = STATS.filter(([code]) => brut[code] || tame[code] || valeurs[code]);

  return (
    <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }}>
      <div style={{ minWidth: 200 }}>
        <div className="desc" style={{ marginBottom: 6 }}>
          {dino.tamer && (
            <div>
              Apprivoisee par <strong>{dino.tamer}</strong>
            </div>
          )}
          {dino.imprinter && (
            <div>
              Empreinte de <strong>{dino.imprinter}</strong>
            </div>
          )}
          <div>Tribu {dino.tribeId || '—'}</div>
        </div>
        <p className="desc" style={{ margin: 0, maxWidth: 260 }}>
          Les points <strong>sauvages</strong> font la valeur genetique de la bete : ce sont eux
          qui se transmettent a sa descendance. Les points <strong>apprivoises</strong>, montes
          apres capture, ne se transmettent pas.
        </p>
      </div>

      {lignes.length > 0 && (
        <table style={{ margin: 0, width: 'auto' }}>
          <thead>
            <tr>
              <th>Statistique</th>
              <th style={{ width: 90, textAlign: 'right' }}>Sauvages</th>
              <th style={{ width: 100, textAlign: 'right' }}>Apprivoises</th>
              <th style={{ width: 110, textAlign: 'right' }}>Valeur</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map(([code, nom]) => (
              <tr key={code}>
                <td>{nom}</td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {brut[code] ?? <span style={{ color: 'var(--text-faint)' }}>&mdash;</span>}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {tame[code] ?? <span style={{ color: 'var(--text-faint)' }}>&mdash;</span>}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {valeurs[code] !== undefined
                    ? Math.round(valeurs[code] * 10) / 10
                    : <span style={{ color: 'var(--text-faint)' }}>&mdash;</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
