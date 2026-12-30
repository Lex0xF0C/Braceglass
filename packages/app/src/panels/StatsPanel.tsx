import type { JsonStats, ProfileMatch } from '@braceglass/core';
import type { Translate } from '../i18nContext';

export interface StatsPanelProps {
  readonly stats: JsonStats | null;
  readonly profile: ProfileMatch | null;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly onPointer: (pointer: string) => void;
}

/** Document statistics: counts, depth, keys, and the largest subtrees. */
export function StatsPanel({ stats, profile, t, formatNumber, onPointer }: StatsPanelProps) {
  if (!stats) {
    return <p class="panel-empty">{t('stats.none')}</p>;
  }
  const counts: [string, number][] = [
    ['stats.nodes', stats.nodes],
    ['stats.objects', stats.objects],
    ['stats.arrays', stats.arrays],
    ['stats.strings', stats.strings],
    ['stats.numbers', stats.numbers],
    ['stats.booleans', stats.booleans],
    ['stats.nulls', stats.nulls],
    ['stats.maxDepth', stats.maxDepth],
    ['stats.members', stats.members],
    ['stats.distinctKeys', stats.distinctKeys],
    ['stats.maxObjectMembers', stats.maxObjectMembers],
    ['stats.maxArrayLength', stats.maxArrayLength],
    ['stats.emptyContainers', stats.emptyContainers],
    ['stats.longestString', stats.longestString],
  ];
  return (
    <div class="stats">
      {profile ? (
        <ProfileSection profile={profile} t={t} formatNumber={formatNumber} onPointer={onPointer} />
      ) : null}
      <dl class="stats-counts">
        {counts.map(([key, value]) => (
          <div key={key} class="stats-item">
            <dt>{t(key)}</dt>
            <dd>{formatNumber(value)}</dd>
          </div>
        ))}
      </dl>
      <table class="data-table">
        <caption>{t('stats.topKeys')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('stats.key')}</th>
            <th scope="col">{t('stats.count')}</th>
          </tr>
        </thead>
        <tbody>
          {stats.topKeys.map((entry) => (
            <tr key={entry.key}>
              <td>
                <code>{entry.key === '' ? '""' : entry.key}</code>
              </td>
              <td class="numeric">{formatNumber(entry.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table class="data-table">
        <caption>{t('stats.largestSubtrees')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('stats.pointer')}</th>
            <th scope="col">{t('stats.kind')}</th>
            <th scope="col">{t('stats.length')}</th>
            <th scope="col">{t('stats.subtreeNodes')}</th>
          </tr>
        </thead>
        <tbody>
          {stats.largestSubtrees.map((entry) => (
            <tr key={entry.pointer}>
              <td>
                <button type="button" class="link-button" onClick={() => onPointer(entry.pointer)}>
                  <code>{entry.pointer}</code>
                </button>
              </td>
              <td>{t(`kind.${entry.kind}`)}</td>
              <td class="numeric">{formatNumber(entry.length)}</td>
              <td class="numeric">{formatNumber(entry.nodes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface ProfileSectionProps {
  readonly profile: ProfileMatch;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly onPointer: (pointer: string) => void;
}

/** Facts about a recognized CSAF, SARIF, CycloneDX, or SPDX document (plan: "Domain profiles"). */
function ProfileSection({ profile, t, formatNumber, onPointer }: ProfileSectionProps) {
  const name = t(`profile.name.${profile.id}`);
  return (
    <div class="profile">
      <table class="data-table profile-table">
        <caption>{t('profile.caption', { name, version: profile.version })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('profile.column.fact')}</th>
            <th scope="col">{t('profile.column.value')}</th>
          </tr>
        </thead>
        <tbody>
          {profile.facts.map((fact) => {
            const value = typeof fact.value === 'number' ? formatNumber(fact.value) : fact.value;
            return (
              <tr key={fact.key}>
                <th scope="row">{t(`profile.fact.${fact.key}`)}</th>
                <td class={typeof fact.value === 'number' ? 'numeric' : undefined}>
                  {fact.pointer === null ? (
                    value
                  ) : (
                    <button
                      type="button"
                      class="link-button"
                      title={t('profile.reveal', { pointer: fact.pointer })}
                      onClick={() => onPointer(fact.pointer ?? '')}
                    >
                      {value}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p class="profile-note">
        {profile.declaredSchema === null
          ? t('profile.schemaNote', { name })
          : t('profile.schemaDeclared', { name, schema: profile.declaredSchema })}
      </p>
    </div>
  );
}
