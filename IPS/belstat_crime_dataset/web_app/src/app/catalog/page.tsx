'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import {format} from '../atlas';

type Indicator = { indicator_code:string; name_ru:string };
type Territory = { geo_code:string; name_ru:string };
type Fact = { fact_id:string; year:number; time_period:string; value:number|null; unit_code:string|null; unit_name_ru:string; breakdown_key:string; breakdown_value_ru:string };
async function read<T>(path:string, signal:AbortSignal):Promise<T[]> {
  const response = await fetch('/api/'+path,{signal,cache:'no-store'});
  if (!response.ok) throw new Error('API');
  return (await response.json()).data;
}
const seriesKey = (f:Fact) => JSON.stringify([f.breakdown_key,f.unit_code,f.unit_name_ru]);
const seriesName = (f:Fact) => [f.breakdown_value_ru || 'Всего',f.unit_name_ru].filter(Boolean).join(' · ');
function HistoryChart({data,kind}: {data:Fact[];kind:string}) {
  const axes = <><CartesianGrid stroke="#e1e9e3" strokeDasharray="3 3"/><XAxis dataKey="time_period" tick={{fontSize:12}}/><YAxis tick={{fontSize:12}}/><Tooltip formatter={(v:number)=>[format(v),data[0]?.unit_name_ru || 'Значение']}/></>;
  return <div style={{height:220}}><ResponsiveContainer width="100%" height="100%">
    {kind === 'bar' ? <BarChart data={data}>{axes}<Bar dataKey="value" fill="#469078"/></BarChart> :
     kind === 'area' ? <AreaChart data={data}>{axes}<Area dataKey="value" stroke="#22694e" fill="#c6dfcf"/></AreaChart> :
     <LineChart data={data}>{axes}<Line dataKey="value" stroke="#22694e" strokeWidth={2}/></LineChart>}
  </ResponsiveContainer></div>;
}
export default function Catalog() {
  const [indicators,setIndicators] = useState<Indicator[]>([]);
  const [territories,setTerritories] = useState<Territory[]>([]);
  const [indicator,setIndicator] = useState('');
  const [geo,setGeo] = useState('');
  const [facts,setFacts] = useState<Fact[]>([]);
  const [series,setSeries] = useState('');
  const [kind,setKind] = useState('line');
  const [year,setYear] = useState('');
  const [page,setPage] = useState(0);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState(false);
  const [retry,setRetry] = useState(0);
  useEffect(()=>{
    const c = new AbortController();
    Promise.all([read<Indicator>('indicators',c.signal),read<Territory>('territories',c.signal)]).then(([i,t])=>{
      if (c.signal.aborted) return;
      setIndicators(i);setTerritories(t);setIndicator(current=>current || i[0]?.indicator_code || '');setGeo(current=>current || t[0]?.geo_code || '');
      if (!i.length || !t.length) setBusy(false);
    }).catch(()=>{if(!c.signal.aborted){setError(true);setBusy(false);}});
    return ()=>c.abort();
  },[retry]);
  useEffect(()=>{
    if (!indicator || !geo) return;
    const c = new AbortController();
    setBusy(true);setError(false);
    async function load() {
      const result:Fact[] = [];
      const params = new URLSearchParams({indicator_code:indicator,geo_code:geo,limit:'1000'});
      for (;;) {
        params.set('offset',String(result.length));
        const batch = await read<Fact>('facts?'+params,c.signal);
        result.push(...batch);
        if(batch.length<1000) break;
      }
      if(!c.signal.aborted){setFacts(result);setPage(0);setSeries('');setYear('');setBusy(false);}
    }
    load().catch(()=>{if(!c.signal.aborted){setError(true);setBusy(false);}});
    return ()=>c.abort();
  },[indicator,geo,retry]);
  const groups = useMemo(()=>new Map(facts.map(f=>[seriesKey(f),seriesName(f)])),[facts]);
  const years = useMemo(()=>Array.from(new Set(facts.map(f=>f.year))).sort((a,b)=>b-a),[facts]);
  const filtered = facts.filter(f=>(!series || seriesKey(f)===series) && (!year || f.year===Number(year)));
  const chartSeries = series || (facts[0] && seriesKey(facts[0]));
  const chart = filtered.filter(f=>seriesKey(f)===chartSeries);
  return <><header className="mast"><div><Link className="brand" href="/"><span className="brandmark">◈</span> Контур</Link><nav><Link href="/">Атлас</Link><Link href="/catalog" aria-current="page">Каталог данных</Link></nav></div></header>
    <main><div className="intro"><div><p className="kicker"><i/> РЕСПУБЛИКА БЕЛАРУСЬ</p><h1>Каталог данных</h1><p className="subtitle">Исходные наблюдения Белстата по выбранной территории.</p></div></div>
    <section className="panel catalog"><div className="cat-actions"><label>Показатель<select value={indicator} onChange={e=>setIndicator(e.target.value)}>{indicators.map(i=><option key={i.indicator_code} value={i.indicator_code}>{i.name_ru}</option>)}</select></label>
    <label>Территория<select value={geo} onChange={e=>setGeo(e.target.value)}>{territories.map(t=><option key={t.geo_code} value={t.geo_code}>{t.name_ru}</option>)}</select></label></div>
    {busy ? <p role="status">Загрузка наблюдений…</p> : error ? <p role="alert">Не удалось загрузить данные. <button onClick={()=>{setBusy(true);setError(false);setRetry(v=>v+1);}}>Повторить</button></p> : <>
    <div className="cat-actions"><label>Разбивка<select value={series} onChange={e=>{setSeries(e.target.value);setPage(0);}}><option value="">Все ряды</option>{Array.from(groups).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label>Год<select value={year} onChange={e=>{setYear(e.target.value);setPage(0);}}><option value="">Весь период</option>{years.map(y=><option key={y}>{y}</option>)}</select></label><label>График<select value={kind} onChange={e=>setKind(e.target.value)}><option value="line">Линия</option><option value="bar">Столбцы</option><option value="area">Область</option></select></label></div>
    {chart.length>0 && <><h3>{groups.get(chartSeries!)}</h3><HistoryChart data={chart} kind={kind}/></>}
    <div className="scrolltable"><table><thead><tr><th>Период</th><th>Разбивка</th><th>Значение</th><th>Единица</th></tr></thead><tbody>
    {filtered.slice(page*100,(page+1)*100).map(f=><tr key={f.fact_id}><td>{f.time_period}</td><td>{f.breakdown_value_ru || 'Всего'}</td><td>{format(f.value)}</td><td>{f.unit_name_ru}</td></tr>)}</tbody></table></div>
    {!filtered.length && <p>Наблюдений для выбранного сочетания нет.</p>}
    {filtered.length>100 && <div className="cat-actions"><button disabled={!page} onClick={()=>setPage(v=>v-1)}>Назад</button><button disabled={(page+1)*100>=filtered.length} onClick={()=>setPage(v=>v+1)}>Далее</button></div>}</>}</section></main></>;
}
