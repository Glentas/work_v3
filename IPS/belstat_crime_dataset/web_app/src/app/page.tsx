'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Atlas, District, Metric, Observation, bounds, capitalCode, change, changeScale, changeShade, colors,
  compareNeighbors, format, historicalDeviation, historicalSignal, median, percent, shade, signed, unit,
} from './atlas';
import { criteria, profiles, recommend, type Profile } from './recommendations';
import AnalysisAssistant from './analysis-assistant';
import type { AssistantQuery } from './assistant';
import { regionShapes } from './region-map';

const countryCode = '699961';
const regionCountBounds = [6000, 8000, 10000, 12000, 15000];
type MapLevel = 'districts' | 'regions';
type TerritoryType = 'all' | 'districts' | 'regions' | 'cities';
const territoryOrders = {
  name: 'По алфавиту',
  'value-desc': 'По показателю ↓',
  'value-asc': 'По показателю ↑',
  'change-desc': 'По изменению за год ↓',
  'change-asc': 'По изменению за год ↑',
};
type TerritoryOrder = keyof typeof territoryOrders;
type ChangeFilter = 'all' | 'rise' | 'fall' | 'flat' | 'missing';

function Trend({ rows, metric, year }: { rows: Observation[]; metric: Metric; year: number }) {
  const values = rows.filter(r => r.year <= year && r[metric] != null).slice(-11);
  if (!values.length) return <p>Нет наблюдений за этот период.</p>;
  const max = Math.max(1, ...values.map(r => r[metric]!));
  return <div className="trend" aria-label="Динамика показателя по годам">{values.map(r =>
    <div key={r.year} className={r.year === year ? 'bar current' : 'bar'} title={r.year + ' · ' + format(r[metric]) + ' ' + unit[metric]}>
      <span>{format(r[metric])}</span><i style={{height: 5 + r[metric]! / max * 55}}/><small>{r.year}</small>
    </div>)}</div>;
}

function Dashboard({ atlas, shapes }: { atlas: Atlas; shapes: District[] }) {
  const years = useMemo(() => Array.from(new Set(atlas.observations.filter(r => r.rate != null || r.count != null).map(r => r.year))).sort((a,b) => b-a), [atlas]);
  const [year, setYear] = useState(years[0] ?? 0);
  const publication = atlas.source.publications?.find(source => source.years.includes(year));
  const [metric, setMetric] = useState<Metric>(atlas.observations.some(r => r.year === year && r.rate != null) ? 'rate' : 'count');
  const defaultDistrict = shapes.find(s => s.name === 'Минский район') ?? shapes[0]!;
  const [selection, setSelection] = useState(() => ({
    code: defaultDistrict.code,
    locked: false,
  }));
  const detailsBody = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('');
  const [territoryType, setTerritoryType] = useState<TerritoryType>('all');
  const [tableOrder, setTableOrder] = useState<TerritoryOrder>('name');
  const [changeFilter, setChangeFilter] = useState<ChangeFilter>('all');
  const [tab, setTab] = useState<'map'|'table'>('map');
  const tableBody = useRef<HTMLDivElement>(null);
  const [layer, setLayer] = useState<'level'|'change'>('level');
  const [mapLevel, setMapLevel] = useState<MapLevel>('districts');
  const [mapAnswer, setMapAnswer] = useState<{ year: number; metric: Metric; codes: Set<string>; level: MapLevel } | null>(null);
  const highlighted = mapAnswer?.year === year && mapAnswer.metric === metric && mapAnswer.level === mapLevel ? mapAnswer : null;
  const regionalMap = mapLevel === 'regions';
  const regionsOnMap = useMemo(() => regionShapes(shapes, atlas.territories), [shapes, atlas.territories]);
  const mapShapes = regionalMap ? regionsOnMap : shapes;
  const mapBounds = regionalMap && metric === 'count' ? regionCountBounds : bounds[metric];
  const [profile, setProfile] = useState<Profile>('overview');
  const [recommendationRegion, setRecommendationRegion] = useState('');
  const [analysisOrder, setAnalysisOrder] = useState<'priority' | TerritoryOrder>('priority');
  const shapeByCode = useMemo(() => new Map(shapes.map(shape => [shape.code, shape])), [shapes]);
  const territoryByCode = useMemo(() => new Map(atlas.territories.map(territory => [territory.code, territory])), [atlas.territories]);
  const byCode = useMemo(() => {
    const data = new Map<string, Observation[]>();
    for (const row of atlas.observations) {
      const group = data.get(row.code) ?? [];
      group.push(row);
      data.set(row.code, group);
    }
    return data;
  }, [atlas]);
  const thisYear = useMemo(() => new Map(atlas.observations.filter(row => row.year === year).map(row => [row.code, row])), [atlas, year]);
  const annualChanges = useMemo(() => {
    const result = new Map<string, number>();
    for (const [code, row] of thisYear) {
      const previous = byCode.get(code)?.find(observation => observation.year === year - 1);
      const growth = change(row[metric], previous?.[metric]);
      if (growth != null) result.set(code, growth);
    }
    return result;
  }, [byCode, metric, thisYear, year]);
  const comparisons = useMemo(() => new Map(shapes.map(district => [
    district.code,
    compareNeighbors(annualChanges.get(district.code) ?? null,
      district.neighbors.map(code => annualChanges.get(code) ?? null)),
  ])), [annualChanges, shapes]);
  const recommendationRegions = useMemo(() => [...new Set(shapes
    .filter(district => district.code !== capitalCode).map(district => district.region))]
    .sort((a, b) => a.localeCompare(b, 'ru')), [shapes]);
  const recommendations = useMemo(() => recommend(shapes
    .filter(district => district.code !== capitalCode)
    .map(district => ({
      district,
      growth: annualChanges.get(district.code) ?? null,
      neighbors: comparisons.get(district.code)?.difference ?? null,
      history: historicalDeviation(byCode.get(district.code) ?? [], metric, year)?.score ?? null,
    })), profile), [annualChanges, byCode, comparisons, metric, profile, shapes, year]);
  const valueFor = (code: string) => thisYear.get(code)?.[metric];
  const growthFor = (code: string) => annualChanges.get(code);
  const growthLabel = (code: string) => {
    const growth = growthFor(code);
    return growth == null ? '—' : percent(growth);
  };
  function compareTerritories(a: { code: string; name: string }, b: { code: string; name: string }, order: TerritoryOrder) {
    const alphabetical = () => a.name.localeCompare(b.name, 'ru');
    if (order === 'name') return alphabetical();
    const read = order.startsWith('value-') ? valueFor : growthFor;
    const left = read(a.code);
    const right = read(b.code);
    if (left == null) return right == null ? alphabetical() : 1;
    if (right == null) return -1;
    const difference = order.endsWith('-asc') ? left - right : right - left;
    return difference || alphabetical();
  }
  const matchingRecommendations = recommendations
    .filter(({district}) => !recommendationRegion || district.region === recommendationRegion);
  const visibleRecommendations = (analysisOrder === 'priority' ? matchingRecommendations
    : matchingRecommendations.sort((a, b) => compareTerritories(a.district, b.district, analysisOrder))).slice(0, 3);
  const selected = selection.locked ? selection.code : hover ?? selection.code;
  const mapSelection = mapShapes.find(item => item.code === selected);
  useEffect(() => {
    if (detailsBody.current) detailsBody.current.scrollTop = 0;
  }, [selected]);
  useEffect(() => {
    if (tableBody.current) tableBody.current.scrollTop = 0;
  }, [query, region, territoryType, changeFilter, tableOrder, year, metric]);
  const shape = shapeByCode.get(selected);
  const territory = territoryByCode.get(selected);
  const history = byCode.get(selected) ?? [];
  const now = thisYear.get(selected);
  const previous = history.find(r => r.year === year - 1);
  const growth = annualChanges.get(selected) ?? null;
  const countGrowth = change(now?.count, previous?.count);
  const rateGrowth = change(now?.rate, previous?.rate);
  const opposite = countGrowth != null && rateGrowth != null && countGrowth * rateGrowth < 0;
  const comparison = comparisons.get(selected);
  const changing = layer === 'change';
  const national = thisYear.get(countryCode);
  const nationalBefore = byCode.get(countryCode)?.find(r => r.year === year - 1);
  const nationalChange = change(national?.count, nationalBefore?.count);
  const districts = shapes.filter(s => s.code !== capitalCode);
  const mapTerritories = regionalMap ? regionsOnMap : districts;
  const covered = mapTerritories.filter(s => valueFor(s.code) != null).length;
  const changesCovered = mapTerritories.filter(s => annualChanges.has(s.code)).length;
  const largestGaps = districts.flatMap(district => {
    const difference = comparisons.get(district.code)?.difference;
    return difference == null ? [] : [{district, difference}];
  }).sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference)).slice(0, 3);
  const comparable = shape && selected !== capitalCode
    ? districts.filter(s => s.region === shape.region && s.code !== selected)
      .map(s => thisYear.get(s.code)?.rate).filter((v): v is number => v != null) : [];
  const signal = historicalSignal(history, metric, year);
  const reference = median(comparable);
  const gap = change(now?.rate, reference);
  const regions = atlas.territories.filter(t => t.level === 1).sort((a,b) => a.name.localeCompare(b.name, 'ru'));
  const detailTitle = shape?.name ?? territory?.name ?? 'Территория';
  const filterText = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
  const search = filterText(query.trim());
  const list = tab === 'table' ? atlas.territories.flatMap(t => {
    const isDistrict = t.level === 2 && shapeByCode.has(t.code);
    const typeMatches = territoryType === 'all'
      || (territoryType === 'districts' && isDistrict)
      || (territoryType === 'regions' && t.level === 1)
      || (territoryType === 'cities' && (t.code === capitalCode || (t.level === 2 && !isDistrict)));
    if (!typeMatches || (region && t.code !== region && t.region !== region)) return [];
    const name = shapeByCode.get(t.code)?.name ?? t.name;
    if (!filterText(name).includes(search)) return [];
    const growth = growthFor(t.code);
    const direction = growth == null ? 'missing' : growth > 0 ? 'rise' : growth < 0 ? 'fall' : 'flat';
    return changeFilter === 'all' || changeFilter === direction ? [{ ...t, name }] : [];
  }).sort((a, b) => compareTerritories(a, b, tableOrder)) : [];
  const pick = (code: string) => {
    setSelection({code, locked: true});
    setHover(null);
  };
  const release = () => {
    setSelection({code: selection.code, locked: false});
    detailsBody.current?.focus({preventScroll: true});
  };
  const changeMapLevel = (level: MapLevel) => {
    setMapLevel(level);
    setHover(null);
    setSelection(current => {
      if (level === 'regions') {
        const code = territoryByCode.get(current.code)?.region;
        const next = regionsOnMap.find(item => item.code === code) ?? regionsOnMap[0];
        return next ? { code: next.code, locked: current.locked } : current;
      }
      if (shapeByCode.has(current.code)) return current;
      const district = districts.find(item => territoryByCode.get(item.code)?.region === current.code) ?? defaultDistrict;
      return { code: district.code, locked: false };
    });
  };
  const showTerritories = (answer: AssistantQuery, codes: string[], selected?: string) => {
    setYear(answer.year);
    setMetric(answer.metric);
    setLayer(answer.intent === 'district' || answer.intent === 'history' || answer.intent === 'rank' ? 'level' : 'change');
    setTab('map');
    setHover(null);
    const regional = answer.ranking?.level === 'regions' || answer.ranking?.level === 'oblasts';
    const level = regional ? 'regions' : 'districts';
    setMapLevel(level);
    setMapAnswer({year: answer.year, metric: answer.metric, codes: new Set(codes), level});
    const selectedCode = selected ?? (regional || regionalMap ? codes[0] : undefined);
    if (selectedCode) pick(selectedCode);
    else setSelection(current => ({ ...current, locked: false }));
  };
  const mapValue = (code: string) => {
    const growth = growthFor(code);
    if (changing) return growth == null ? 'Нет сравнения' : percent(growth);
    const value = valueFor(code);
    return value == null ? 'Нет данных' : format(value) + ' ' + unit[metric];
  };
  const orderOptions = Object.entries(territoryOrders).map(([order, label]) => <option key={order} value={order}>{label}</option>);
  const direction = (ascending: boolean) => ascending ? 'ascending' : 'descending';
  return <>
    <div className="intro"><div><p className="kicker"><i/> РЕСПУБЛИКА БЕЛАРУСЬ</p><h1>Атлас преступности</h1>
      <p className="subtitle">Зарегистрированные преступления по районам, городам и областям.</p>
      <nav className="atlas-links" aria-label="Разделы атласа"><a href="#assistant">Помощник</a><a href="#recommendations">Анализ районов</a></nav></div>
      <label className="year">Отчётный год<select value={year} onChange={e => setYear(Number(e.target.value))}>
        {years.map(y => <option key={y}>{y}</option>)}</select></label></div>
    {!years.length && <p role="status">В выбранной базе нет годовых итогов для карты.</p>}
    <section className="metrics" aria-label="Статистика по Беларуси">
      <article><span>Зарегистрировано в стране</span><strong>{format(national?.count)}</strong>
        <small>{nationalChange != null ? <><b className="chip">{percent(nationalChange)}</b> к {year-1} году</> : 'Годовой итог по Беларуси'}</small></article>
      <article><span>На 100 тыс. жителей</span><strong>{format(national?.rate)}</strong><small>Уровень преступности по стране</small></article>
      <article><span>{regionalMap ? 'Регионы с данными' : 'Районы с данными'}</span><strong>{covered}<em> / {mapTerritories.length}</em></strong><small>По выбранному показателю за {year || '—'} год</small></article>
    </section>
    <AnalysisAssistant shapes={shapes} territories={atlas.territories} observations={byCode} years={years} year={year}
      metric={metric} source={atlas.source} showTerritories={showTerritories} />
    <div id="district-map" className="work">
      <section className="panel map-panel">
        <div className="panelhead"><div><span className="kicker plain">ТЕРРИТОРИИ</span><h2>{tab === 'table' ? 'Таблица территорий' : regionalMap ? 'Карта областей и Минска' : 'Карта районов'}</h2></div>
          <div className="switch"><button aria-pressed={tab === 'map'} onClick={() => setTab('map')}>Карта</button><button aria-pressed={tab === 'table'} onClick={() => {setTab('table'); setHover(null);}}>Таблица</button></div></div>
        <div className="tools">
          {tab === 'map' && <label>Территории <select value={mapLevel} onChange={e => changeMapLevel(e.target.value as MapLevel)}>
            <option value="districts">Районы</option><option value="regions" disabled={!regionsOnMap.length}>Области и Минск</option>
          </select></label>}
          <label>Показатель <select value={metric} onChange={e => setMetric(e.target.value as Metric)}><option value="rate">На 100 тыс. жителей</option><option value="count">Число преступлений</option></select></label>
          {tab === 'map' && <label>Слой <select value={layer} onChange={e => setLayer(e.target.value as typeof layer)}><option value="level">Значение за год</option><option value="change">Изменение за год</option></select></label>}
        </div>
        {tab === 'map' && changing && <p className="comparison-status" role="status">{changesCovered
          ? `Сравнение с ${year - 1} годом доступно для ${changesCovered} из ${mapTerritories.length} ${regionalMap ? 'регионов' : 'районов'}.`
          : 'За предыдущий календарный год нет сопоставимых данных.'}</p>}
        {tab === 'map' && highlighted && <div className="assistant-map-status">
          <span>Территорий в ответе: {highlighted.codes.size}</span>
          <button type="button" className="assistant-action" onClick={() => setMapAnswer(null)}>Убрать подсветку</button>
        </div>}
        {tab === 'map' ? <><div className="mapbox"><svg className="map" viewBox="-12 -10 655 555" aria-label={regionalMap ? 'Карта областей и Минска. Выберите территорию мышью или клавиатурой.' : 'Карта Беларуси. Выберите район мышью или клавиатурой.'} onPointerLeave={() => setHover(null)}>
          <defs><pattern id="missing" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#e7ece9"/><path d="M0 6L6 0" stroke="#b3c1b9"/></pattern></defs>
          {mapShapes.map(s => <path key={s.code} d={s.path} fill={changing ? changeShade(annualChanges.get(s.code) ?? null) : shade(thisYear.get(s.code)?.[metric], metric, mapBounds)} fillRule="evenodd" className={regionalMap ? 'map-region' : 'district'}
            tabIndex={0} role="button" aria-label={s.name + ', ' + mapValue(s.code)}
            aria-pressed={selection.locked && selection.code === s.code}
            onPointerEnter={e => { if (!selection.locked && e.pointerType === 'mouse') setHover(s.code); }}
            onFocus={e => { if (!selection.locked && e.currentTarget.matches(':focus-visible')) setHover(s.code); }}
            onBlur={() => setHover(null)}
            onClick={() => pick(s.code)} onKeyDown={e => { if (['Enter',' '].includes(e.key)) { e.preventDefault(); pick(s.code); } }}/>)}
          {changing && !regionalMap && shapes.filter(s => shape?.neighbors.includes(s.code)).map(s =>
            <path key={s.code} d={s.path} className="neighbor-outline" fill="none" pointerEvents="none"/>)}
          {highlighted && mapShapes.filter(s => highlighted.codes.has(s.code)).map(s =>
            <path key={s.code} d={s.path} className="assistant-map-outline" fill="none" pointerEvents="none"/>)}
          {mapSelection && <path d={mapSelection.path} className="outline" fill="none" pointerEvents="none"/>}
        </svg><div className="north" aria-hidden="true">С<br/>↑</div></div>
        <div className="legend" aria-label="Шкала окраски">{changing
          ? changeScale.map(group => <span key={group.color}><i style={{background:group.color}}/>{group.label}</span>)
          : colors.map((c,i) => <span key={c}><i style={{background:c}}/>{i === 0 ? '< '+format(mapBounds[0]) : i === colors.length - 1 ? '≥ '+format(mapBounds[i-1]) : format(mapBounds[i-1])+'–<'+format(mapBounds[i])}</span>)}
          <span><i className="hatch"/>{changing ? 'Нет сравнения' : 'Нет данных'}</span>
          {changing && !regionalMap && <span><i className="neighbor-key"/>Соседние районы</span>}
          {highlighted && <span><i className="assistant-map-key"/>Территории из ответа</span>}</div>
        <p className="maphint">{selection.locked
          ? 'Карточка закреплена. Нажмите на другую территорию, чтобы сменить выбор.'
          : 'Наведите на территорию для просмотра. Нажмите, чтобы закрепить карточку.'}</p></> :
        <div className="tablebox">
          <div className="tablefilters">
            <input aria-label="Поиск территории" placeholder="Найти территорию" value={query} onChange={e => setQuery(e.target.value)}/>
            <select aria-label="Тип территории" value={territoryType} onChange={e => setTerritoryType(e.target.value as TerritoryType)}>
              <option value="all">Все типы</option><option value="districts">Районы</option>
              <option value="regions">Области и Минск</option><option value="cities">Города</option>
            </select>
            <select aria-label="Регион" value={region} onChange={e => setRegion(e.target.value)}>
              <option value="">Все регионы</option>{regions.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}
            </select>
            <select aria-label="Динамика за год" value={changeFilter} onChange={e => setChangeFilter(e.target.value as ChangeFilter)}>
              <option value="all">Вся динамика</option><option value="rise">Только рост</option><option value="fall">Только снижение</option>
              <option value="flat">Без изменений</option><option value="missing">Нет сравнения</option>
            </select>
            <select aria-label="Порядок в таблице" value={tableOrder} onChange={e => setTableOrder(e.target.value as TerritoryOrder)}>{orderOptions}</select>
          </div>
          <div ref={tableBody} className="scrolltable"><table><thead><tr>
            <th aria-sort={tableOrder === 'name' ? 'ascending' : undefined}>Территория</th>
            <th aria-sort={tableOrder.startsWith('value-') ? direction(tableOrder === 'value-asc') : undefined}>{metric === 'rate' ? 'На 100 тыс.' : 'Случаев'}</th>
            <th aria-sort={tableOrder.startsWith('change-') ? direction(tableOrder === 'change-asc') : undefined}>Изменение за год</th>
          </tr></thead><tbody>
            {list.map(t => <tr key={t.code} className={t.code === selection.code ? 'active' : ''}>
                <td><button onClick={() => pick(t.code)}>{t.name}</button></td>
                <td>{format(valueFor(t.code))}</td><td>{growthLabel(t.code)}</td>
              </tr>)}
          </tbody></table>
            {!list.length && <p>По вашему запросу ничего не найдено.</p>}</div></div>}
        {tab === 'map' && changing && !regionalMap && largestGaps.length > 0 && <section className="largest-gaps">
          <h3>Где изменение сильнее всего отличается от соседей</h3>
          <ul>{largestGaps.map(({district, difference}) => <li key={district.code}>
            <button onClick={() => pick(district.code)}>{district.name}</button>
            <span>{signed(difference)} п. п.</span>
          </li>)}</ul>
        </section>}
      </section>
      <aside className="panel details" aria-labelledby="territory-title">
        <div className="details-heading">
          <div className="details-controls">
            <span className="kicker plain">КАРТОЧКА ТЕРРИТОРИИ</span>
            {selection.locked && <button className="unpin" onClick={release}>Открепить</button>}
          </div>
          <h2 id="territory-title">{detailTitle}</h2>
        </div>
        <div ref={detailsBody} className={selection.locked ? 'details-body locked' : 'details-body'} tabIndex={0} role="region" aria-label="Статистика и аналитика">
        <p className="muted">{shape?.region === detailTitle || territory?.level === 0 ? 'Республика Беларусь' : shape?.region ?? atlas.territories.find(t => t.code === territory?.region && t.code !== selected)?.name ?? 'Республика Беларусь'} · {year || '—'}</p>
        <div className="detailnum">{format(now?.[metric])}</div><div className="muted">{unit[metric]}</div>
        <dl><div><dt>{metric === 'rate' ? 'Зарегистрировано всего' : 'На 100 тыс. жителей'}</dt><dd>{format(metric === 'rate' ? now?.count : now?.rate)}</dd></div>
        <div><dt>Изменение за год</dt><dd>{growth == null ? 'Нет сравнения' : percent(growth)}</dd></div></dl>
        <h3>Динамика по годам</h3><Trend rows={history} year={year} metric={metric}/>
        <div className="insight"><h3><span aria-hidden="true">✧</span> Аналитический вывод</h3>
          {gap != null && reference != null ? <p>Уровень {gap === 0 ? 'совпадает с медианой' : (gap > 0 ? 'выше' : 'ниже')+' медианы на '+format(Math.abs(gap))+' %'} по сравнению с другими районами области. Медиана по {comparable.length} районам составляет {format(reference)} на 100 тыс.</p> :
          <p>{growth == null ? 'Недостаточно сопоставимых данных для вывода за выбранный год.' : 'По сравнению с '+(year-1)+' годом показатель '+(growth === 0 ? 'сохранился на прежнем уровне.' : (growth > 0 ? 'вырос' : 'снизился')+' на '+format(Math.abs(growth))+' %.')}</p>}
          {comparison && comparison.total > 0 && <div className="signal">
            <h3>Сравнение с соседями</h3>
            {comparison.difference == null || comparison.typical == null
              ? <p>Для сравнения недостаточно данных. Изменение известно для {comparison.measured} из {comparison.total} соседних районов.</p>
              : <><p>В этом районе {percent(growth!)} за год, медиана соседей {percent(comparison.typical)}. Разница {signed(comparison.difference)} п. п.</p>
                <p>Среди соседей рост в {comparison.rose}, снижение в {comparison.fell}. Данные есть по {comparison.measured} из {comparison.total} районов.</p></>}
          </div>}
          {opposite && <p className="signal"><strong>Показатели изменились в разные стороны.</strong> Число преступлений {percent(countGrowth)}, уровень на 100 тыс. жителей {percent(rateGrowth)}.</p>}
          {signal && <p className="signal"><strong>Необычное отклонение.</strong> Значение {format(signal.value)} выходит за обычный разброс предыдущих пяти лет. Медиана за {year-5}–{year-1} годы — {format(signal.center)} {unit[metric]}.</p>}</div>
        </div>
      </aside>
    </div>
    <section id="recommendations" className="panel recommendations" aria-labelledby="recommendations-title">
      <h2 id="recommendations-title">Анализ районов</h2>
      <p className="muted">{year || '—'} · {metric === 'rate' ? 'На 100 тыс. жителей' : 'Число преступлений'}</p>
      <div className="recommendation-filters">
        <label>Цель анализа<select value={profile} onChange={event => setProfile(event.target.value as Profile)}>
          {(Object.keys(profiles) as Profile[]).map(key => <option key={key} value={key}>{profiles[key].label}</option>)}
        </select></label>
        <label>Область<select value={recommendationRegion} onChange={event => setRecommendationRegion(event.target.value)}>
          <option value="">Все области</option>
          {recommendationRegions.map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label>Порядок<select value={analysisOrder} onChange={event => setAnalysisOrder(event.target.value as typeof analysisOrder)}>
          <option value="priority">По баллу приоритета</option>{orderOptions}
        </select></label>
      </div>
      {visibleRecommendations.length ? <ol className="recommendation-list">
        {visibleRecommendations.map(({ district, score, factors }) => <li key={district.code}>
          <a href="#territory-title" onClick={() => pick(district.code)}>{district.name}</a>
          <span className="recommendation-score" title="Балл приоритета анализа">{format(score)} / 100</span>
          {analysisOrder.startsWith('value-') && <span className="muted">{format(valueFor(district.code))} {unit[metric]}</span>}
          {analysisOrder.startsWith('change-') && !factors.some(factor => factor.criterion === 'growth') &&
            <span className="muted">Изменение за год {growthLabel(district.code)}</span>}
          <ul>{factors.map(({ criterion, value, points }) => <li key={criterion}>
            {criteria[criterion].label} <strong>{criteria[criterion].show(value)}</strong>
            <span> · {format(points)} балла</span>
          </li>)}</ul>
        </li>)}
      </ol> : <p role="status">Для этой цели и области нет подходящих районов за выбранный год. Проверьте другой год или цель.</p>}
      <details className="recommendation-method">
        <summary>Как рассчитан балл</summary>
        <p>Система переводит каждый показатель в процентиль среди районов Беларуси за тот же год. Снижение даёт ноль баллов по критерию роста. Для сравнения с соседями и историей учитывается величина отклонения в обе стороны.</p>
        <p>В общем приоритете рост даёт до 40 баллов, отклонение от соседей до 35, отклонение от истории до 25. Для отдельной цели весь вес отводится выбранному критерию. Для каждого критерия нужны исходные данные. Фильтр области применяется после подсчёта баллов.</p>
      </details>
    </section>
    <details id="method" className="method"><summary>Источники и методика</summary>
      <p>Статистика МВД в публикации Белстата. {atlas.source.archive ? 'Данные по городам и районам приведены без транспортных преступлений.' : 'Используются годовые итоги локальной выгрузки портала.'} <a href={publication?.url ?? atlas.source.url}>{publication?.title ?? atlas.source.title} ↗</a></p>
      <p>Годовое изменение рассчитано к непосредственно предшествующему календарному году. Сравнение использует опубликованные уровни на 100 тыс. жителей и медиану остальных районов той же области. При пропуске или нулевой базе процент не рассчитывается. Для поиска необычных значений система сравнивает выбранный год с пятью предыдущими последовательными годами. Отметка появляется при абсолютном модифицированном z-показателе выше 3,5 (0,6745 × отклонение от медианы / медианное абсолютное отклонение). При неполном ряде или нулевом разбросе проверка пропускается. Минск и города областного подчинения учитываются отдельно. Данные по городам доступны в таблице.</p>
      <p>Границы обобщены для масштаба страны. Адаптация контуров проекта «Население Беларуси, 1897–2026» (BY Maps, CC BY 4.0). Источники геометрии — geoBoundaries (CC BY 3.0) и участники OpenStreetMap (ODbL, Дрибинский район). <a href="https://github.com/sergeionlyart/BY_maps/blob/13af7ecdbb32e4d686ce100d31b06d6314d11a24/docs/SOURCES.md">Картографические источники ↗</a></p>
      <p>Соседство определяется по обобщённым контурам районов, включая соседей в других областях. Используется не менее 2 км сближения контуров с допуском около 300 м. Разница с медианой соседей выражается в процентных пунктах. Медиана выводится при наличии годовых изменений хотя бы для трёх соседей и не менее половины всех соседей. Список на карте упорядочен по абсолютной величине этой разницы.</p>
    </details>
  </>;
}

export default function Home() {
  const [data,setData] = useState<{atlas: Atlas; shapes: District[]} | null>(null);
  const [error,setError] = useState(false);
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    async function read(url: string) {
      const res = await fetch(url,{signal:ctrl.signal,cache:'no-store'});
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    }
    Promise.all([read('/api/atlas'),read('/districts.json')]).then(([atlas,shapes])=>{
      if (!ctrl.signal.aborted) setData({atlas,shapes});
    }).catch(()=>{if (!ctrl.signal.aborted) setError(true);});
    return ()=>ctrl.abort();
  },[attempt]);
  return <><header className="mast"><div><Link className="brand" href="/"><span className="brandmark" aria-hidden="true">◈</span> Контур</Link><nav><Link href="/" aria-current="page">Атлас</Link><Link href="/catalog">Каталог данных</Link></nav></div></header>
    <main className="atlas-main">{data ? <Dashboard {...data}/> : <div className="loading" role="status">{error ? <>Не удалось загрузить карту или статистику. <button onClick={()=>{setError(false);setAttempt(a=>a+1);}}>Повторить</button></> : 'Загружается карта Беларуси…'}</div>}</main></>;
}
