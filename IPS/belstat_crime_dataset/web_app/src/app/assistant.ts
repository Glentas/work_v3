import { change, compareNeighbors, format, historicalDeviation, percent, signed, unit } from './atlas';
import type { District, Metric, Observation, Territory } from './atlas';

type Direction = 'rise' | 'fall';
type Intent = 'district' | 'change' | 'neighbors' | 'opposite' | 'history' | 'rank';
type Ranking = {
  level: 'regions' | 'oblasts' | 'districts';
  order: 'highest' | 'lowest';
  limit: number;
};
export type AssistantQuery = {
  intent: Intent;
  year: number;
  metric: Metric;
  region: string | null;
  district: District | null;
  direction: Direction | null;
  ranking: Ranking | null;
};

type AnswerRow = { territory: Pick<Territory, 'code' | 'name'>; detail: string; magnitude: number };
type Answer = {
  query: AssistantQuery;
  summary: string;
  method: string;
  rows: AnswerRow[];
};
type Reply = { answer: Answer } | { clarification: string };

type AnalysisPlan = {
  intent: Intent;
  year: number;
  metric: Metric;
  scope: string;
  direction: Direction | null;
  ranking: Ranking | null;
};

type Interpretation = (Omit<AnalysisPlan, 'intent'> & {
  intent: Intent | 'clarify' | 'unsupported';
  clarification: string | null;
});

export function queryContext(query: AssistantQuery | null): AnalysisPlan | null {
  if (!query) return null;
  return { intent: query.intent, year: query.year, metric: query.metric,
    scope: query.district?.code ?? query.region ?? 'all', direction: query.direction, ranking: query.ranking };
}

export async function interpretQuestion(
  question: string,
  year: number,
  metric: Metric,
  previous: AssistantQuery | null,
  pending: string | null,
  signal: AbortSignal,
): Promise<Interpretation> {
  const response = await fetch('/api/assistant/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: question, year, metric, previous: queryContext(previous), pending }),
    signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(typeof result?.detail === 'string' ? result.detail : 'Не удалось получить ответ от сервера помощника.');
  }
  return result;
}

export function answerQuestion(
  plan: Interpretation,
  shapes: District[],
  territories: Territory[],
  observations: ReadonlyMap<string, Observation[]>,
  years: number[],
): Reply {
  if (plan.intent === 'clarify' || plan.intent === 'unsupported') {
    return { clarification: plan.clarification ?? 'Уточните вопрос о годовой статистике районов Беларуси.' };
  }
  if (!years.length) return { clarification: 'В атласе пока нет данных для анализа.' };
  if (!years.includes(plan.year)) {
    return { clarification: `За ${plan.year} год данных нет. Доступный период: ${Math.min(...years)}–${Math.max(...years)}.` };
  }
  const districts = shapes.filter(shape => shape.name.endsWith(' район'));
  const selectedDistrict = districts.find(shape => shape.code === plan.scope) ?? null;
  const selectedRegion = districts.find(shape => shape.region === plan.scope)?.region ?? null;
  if ((!selectedDistrict && !selectedRegion && plan.scope !== 'all') || (plan.intent === 'district' && !selectedDistrict)) {
    return { clarification: 'Уточните название района или области Беларуси.' };
  }
  const query: AssistantQuery = { intent: plan.intent, year: plan.year, metric: plan.metric,
    district: selectedDistrict, region: selectedRegion, direction: plan.direction, ranking: plan.ranking ?? null };
  const { intent, district, region, year, metric, direction } = query;
  const candidates = district ? [district] : districts.filter(item => !region || item.region === region);
  if (intent === 'rank') {
    const ranking = query.ranking;
    if (!ranking) return { clarification: 'Уточните, какие территории включить в рейтинг.' };
    const rankedTerritories = ranking.level === 'districts' ? candidates
      : territories.filter(item => item.level === 1 && (ranking.level === 'regions' || item.name.endsWith(' область')));
    const rows = rankedTerritories.flatMap(territory => {
      const value = observations.get(territory.code)?.find(row => row.year === year)?.[metric];
      return value == null ? [] : [{ territory, detail: `${format(value)} ${unit[metric]}`, magnitude: value }];
    });
    const highest = ranking.order === 'highest';
    rows.sort((a, b) => (highest ? b.magnitude - a.magnitude : a.magnitude - b.magnitude)
      || a.territory.name.localeCompare(b.territory.name, 'ru'));
    const coverage = `Данные есть по ${rows.length} из ${rankedTerritories.length} территорий.`;
    const summary = rows.length ? coverage : `За ${year} год для выбранных территорий нет данных.`;
    const method = `Годовые значения Белстата отсортированы ${highest ? 'по убыванию' : 'по возрастанию'}. Территории без значения пропущены.`;
    return { answer: { query, summary, method, rows: rows.slice(0, ranking.limit) } };
  }
  const annualChange = (code: string) => {
    const history = observations.get(code);
    return change(history?.find(row => row.year === year)?.[metric], history?.find(row => row.year === year - 1)?.[metric]);
  };
  const values = (code: string) => {
    const history = observations.get(code);
    const value = history?.find(row => row.year === year)?.[metric];
    const before = history?.find(row => row.year === year - 1)?.[metric];
    return { value, before, growth: change(value, before) };
  };
  const changeMethod = `Изменение = (значение за ${year} − значение за ${year - 1}) / значение за ${year - 1} × 100 %.`;
  const historyMethod = 'z = 0,6745 × (значение − медиана) / медианное абсолютное отклонение. База — пять предыдущих лет. Условие — |z| > 3,5.';
  const oppositeMethod = 'Большинство означает строго больше половины соседей с данными. Нужны данные о годовой динамике минимум трёх соседей и хотя бы половины всех соседей.';
  const neighborMethod = 'Разница в процентных пунктах равна изменению района минус медианное изменение соседей. Нужны данные минимум трёх соседей и хотя бы половины всех соседей.';
  const rows: AnswerRow[] = [];
  let evaluated = 0;
  let loneDetail = '';

  for (const candidate of candidates) {
    const { value, before, growth } = values(candidate.code);
    if (value == null) continue;
    const level = `${format(value)} ${unit[metric]}`;
    const dynamics = growth == null ? 'Для годового изменения нужны данные предыдущего года и ненулевая база.'
      : `${format(before)} → ${format(value)} (${percent(growth)})`;
    if (intent === 'district') {
      evaluated++;
      rows.push({ territory: candidate, detail: `${level}. ${dynamics}`, magnitude: 0 });
    } else if (intent === 'history') {
      const historical = historicalDeviation(observations.get(candidate.code) ?? [], metric, year);
      if (!historical) continue;
      evaluated++;
      const detail = `${level}. Медиана за ${year - 5}–${year - 1} годы — ${format(historical.center)}. z = ${signed(historical.score)}.`;
      loneDetail = detail;
      const matches = direction === 'rise' ? historical.score > 3.5
        : direction === 'fall' ? historical.score < -3.5 : Math.abs(historical.score) > 3.5;
      if (matches) rows.push({ territory: candidate, detail, magnitude: Math.abs(historical.score) });
    } else if (growth != null && intent === 'change') {
      evaluated++;
      if (direction === 'rise' ? growth > 0 : growth < 0) {
        rows.push({ territory: candidate, detail: dynamics, magnitude: Math.abs(growth) });
      }
    } else if (growth != null) {
      const neighbors = compareNeighbors(growth, candidate.neighbors.map(annualChange));
      loneDetail = `Данные есть по ${neighbors.measured} из ${neighbors.total} соседей.`;
      if (neighbors.typical == null || neighbors.difference == null) continue;
      evaluated++;
      const coverage = `Рост у ${neighbors.rose}, снижение у ${neighbors.fell}. ${loneDetail}`;
      if (intent === 'opposite') {
        const oppositeCount = direction === 'rise' ? neighbors.fell : neighbors.rose;
        if (oppositeCount * 2 > neighbors.measured && (direction === 'rise' ? growth > 0 : growth < 0)) {
          rows.push({ territory: candidate, detail: `Район ${percent(growth)}. ${coverage}`, magnitude: Math.abs(growth) });
        }
      } else {
        rows.push({ territory: candidate,
          detail: `Район ${percent(growth)}, медиана соседей ${percent(neighbors.typical)}. Разница ${signed(neighbors.difference)} п. п. ${coverage}`,
          magnitude: Math.abs(neighbors.difference) });
      }
    }
  }

  rows.sort((a, b) => b.magnitude - a.magnitude || a.territory.name.localeCompare(b.territory.name, 'ru'));
  const coverage = `Проверено ${evaluated} из ${candidates.length} районов.`;
  const summary = evaluated === 0
    ? `За выбранный год недостаточно данных для расчёта.${district && loneDetail ? ' ' + loneDetail : ''} ${coverage}`
    : rows.length ? (district ? district.name : `Найдено районов: ${rows.length}. ${coverage}`)
    : `Условию не соответствует ни один из проверенных районов. ${district && loneDetail ? loneDetail : coverage}`;
  const method = intent === 'history' ? historyMethod : intent === 'neighbors' ? `${changeMethod} ${neighborMethod}`
    : intent === 'opposite' ? `${changeMethod} ${oppositeMethod}` : changeMethod;
  return { answer: { query, summary, method, rows } };
}
