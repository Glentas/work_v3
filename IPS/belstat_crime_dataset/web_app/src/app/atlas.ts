export type Metric = 'rate' | 'count';
export const capitalCode = '919071';
export type Observation = { code: string; year: number; count: number | null; rate: number | null };
export type Territory = { code: string; name: string; level: number; region: string | null };
export type District = { code: string; name: string; region: string; path: string; neighbors: string[] };
export type Atlas = {
  observations: Observation[];
  territories: Territory[];
  source: {
    title: string;
    url: string;
    archive: boolean;
    publications?: { title: string; url: string; years: number[] }[];
  };
};
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
export const format = (n: number | null | undefined) =>
  n == null ? 'Нет данных' : numberFormat.format(n);
export const unit = { rate: 'на 100 тыс. жителей', count: 'случаев' };
export const colors = ['#d4e9e1', '#a8d1c2', '#75b39d', '#469078', '#266c58', '#12483c'];
export const bounds = { rate: [600, 750, 900, 1050, 1200], count: [150, 250, 400, 650, 1000] };
export function shade(value: number | null | undefined, metric: Metric, thresholds = bounds[metric]) {
  if (value == null) return 'url(#missing)';
  return colors[thresholds.filter(threshold => value >= threshold).length];
}
export function change(now?: number | null, before?: number | null) {
  if (now == null || before == null || before === 0) return null;
  return (now - before) / before * 100;
}
export function percent(n: number) {
  return signed(n) + ' %';
}
export function signed(n: number) {
  const rounded = Math.round(Math.abs(n) * 10) / 10;
  return (rounded === 0 ? '' : n > 0 ? '+' : '−') + format(rounded);
}
export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
}

export const changeScale = [
  { ceiling: -20, color: '#185888', label: '< −20 %' },
  { ceiling: -5, color: '#81b5d5', label: '−20…< −5 %' },
  { ceiling: 5, color: '#e5e9dd', label: '−5…< +5 %' },
  { ceiling: 20, color: '#e4a775', label: '+5…< +20 %' },
  { ceiling: Infinity, color: '#a44a25', label: '≥ +20 %' },
];

export function changeShade(value: number | null) {
  return value == null ? 'url(#missing)' : changeScale.find(group => value < group.ceiling)!.color;
}

export function compareNeighbors(growth: number | null, neighbors: Array<number | null>) {
  const values = neighbors.filter((value): value is number => value != null);
  const typical = values.length >= 3 && values.length * 2 >= neighbors.length ? median(values) : null;
  return {
    measured: values.length,
    total: neighbors.length,
    typical,
    difference: growth == null || typical == null ? null : growth - typical,
    rose: values.filter(value => value > 0).length,
    fell: values.filter(value => value < 0).length,
  };
}

export function historicalDeviation(rows: Observation[], metric: Metric, year: number) {
  const values = new Map(rows.map(row => [row.year, row[metric]]));
  const value = values.get(year);
  if (value == null) return null;
  const baseline: number[] = [];
  for (let y = year - 5; y < year; y++) {
    const sample = values.get(y);
    if (sample == null) return null;
    baseline.push(sample);
  }
  const center = median(baseline)!;
  const dispersion = median(baseline.map(v => Math.abs(v - center)))!;
  if (dispersion === 0) return null;
  return { value, center, score: 0.6745 * (value - center) / dispersion };
}

export function historicalSignal(rows: Observation[], metric: Metric, year: number) {
  const deviation = historicalDeviation(rows, metric, year);
  return deviation && Math.abs(deviation.score) > 3.5 ? deviation : null;
}
