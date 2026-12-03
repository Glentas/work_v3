import { District, format, percent, signed } from './atlas';

type Criterion = 'growth' | 'neighbors' | 'history';
export type Profile = 'overview' | Criterion;
type Candidate = {
  district: District;
  growth: number | null;
  neighbors: number | null;
  history: number | null;
};
type Weight = { criterion: Criterion; weight: number };
export const profiles: Record<Profile, { label: string; weights: Weight[] }> = {
  overview: { label: 'Общий приоритет', weights: [
    { criterion: 'growth', weight: 0.4 },
    { criterion: 'neighbors', weight: 0.35 },
    { criterion: 'history', weight: 0.25 },
  ]},
  growth: { label: 'Где показатель вырос', weights: [{ criterion: 'growth', weight: 1 }] },
  neighbors: { label: 'Где динамика отличается от соседей', weights: [{ criterion: 'neighbors', weight: 1 }] },
  history: { label: 'Где год выделяется на фоне истории', weights: [{ criterion: 'history', weight: 1 }] },
};

export const criteria = {
  growth: { label: 'Изменение за год', show: percent },
  neighbors: { label: 'Разница с соседями', show: (value: number) => signed(value) + ' п. п.' },
  history: { label: 'Отклонение от истории', show: (value: number) => 'z = ' + format(value) },
};

function strength(value: number, criterion: Criterion) {
  return criterion === 'growth' ? Math.max(0, value) : Math.abs(value);
}

export function recommend(candidates: Candidate[], profile: Profile) {
  const { weights } = profiles[profile];
  const references = weights.map(({criterion}) => candidates.flatMap(candidate => {
    const value = candidate[criterion];
    return value == null ? [] : [strength(value, criterion)];
  }));
  return candidates.flatMap(candidate => {
    if (weights.some(({criterion}) => candidate[criterion] == null)) return [];
    const factors = weights.map(({criterion, weight}, index) => {
      const value = candidate[criterion]!;
      const magnitude = strength(value, criterion);
      const reference = references[index]!;
      const percentile = magnitude === 0 ? 0
        : reference.reduce((rank, other) => rank + (other < magnitude ? 1 : other === magnitude ? 0.5 : 0), 0) / reference.length;
      return { criterion, value, points: 100 * weight * percentile };
    });
    const score = factors.reduce((total, factor) => total + factor.points, 0);
    return score > 0 ? [{ district: candidate.district, score, factors }] : [];
  }).sort((a, b) => b.score - a.score || a.district.name.localeCompare(b.district.name, 'ru'));
}
