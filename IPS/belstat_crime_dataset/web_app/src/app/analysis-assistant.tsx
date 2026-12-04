import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { answerQuestion, interpretQuestion } from './assistant';
import type { AssistantQuery } from './assistant';
import type { Atlas, District, Metric, Observation, Territory } from './atlas';

const examples = [
  'Как изменился уровень преступности в Минском районе?',
  'В каких пяти регионах был самый высокий уровень преступности в 2023 году?',
  'Где в Минской области уровень вырос, хотя у большинства соседей снизился?',
  'Какие районы отличаются от своей пятилетней истории?',
];

type Props = {
  shapes: District[];
  territories: Territory[];
  observations: ReadonlyMap<string, Observation[]>;
  years: number[];
  year: number;
  metric: Metric;
  source: Atlas['source'];
  showTerritories: (query: AssistantQuery, codes: string[], selected?: string) => void;
};

export default function AnalysisAssistant({ shapes, territories, observations, years, year, metric, source, showTerritories }: Props) {
  const [input, setInput] = useState('');
  const [asked, setAsked] = useState('');
  const [previous, setPrevious] = useState<AssistantQuery | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [reply, setReply] = useState<ReturnType<typeof answerQuestion> | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), []);
  const answer = reply && 'answer' in reply ? reply.answer : null;
  const publication = source.publications?.find(entry => entry.years.includes(answer?.query.year ?? year));
  const rankingLevel = answer?.query.ranking?.level;
  const territoryLabel = answer?.query.district?.name ?? answer?.query.region
    ?? (rankingLevel === 'regions' ? 'Области и г. Минск' : rankingLevel === 'oblasts' ? 'Области Беларуси' : 'Районы Беларуси');
  const ResultList = rankingLevel ? 'ol' : 'ul';
  const resultCodes = answer?.rows.map(row => row.territory.code) ?? [];

  async function ask(question: string, context: AssistantQuery | null, clarification: string | null) {
    if (activeRequest.current || !years.length) return;
    const request = new AbortController();
    activeRequest.current = request;
    setAsked(question);
    setInput('');
    setReply(null);
    setExpanded(false);
    setBusy(true);
    try {
      const plan = await interpretQuestion(question, year, metric, context, clarification, request.signal);
      if (request.signal.aborted) return;
      const result = answerQuestion(plan, shapes, territories, observations, years);
      setReply(result);
      setPending(plan.intent === 'clarify' ? clarification ?? question : null);
      if ('answer' in result) setPrevious(result.answer.query);
    } catch (error) {
      if (!request.signal.aborted) {
        setInput(question);
        setReply({ clarification: error instanceof Error ? error.message : 'Не удалось получить ответ от модели.' });
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setBusy(false);
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const question = input.trim();
    if (question) void ask(question, previous, pending);
  }

  function reset() {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setBusy(false);
    setPrevious(null);
    setPending(null);
    setReply(null);
    setAsked('');
    setInput('');
  }

  return <section id="assistant" className="panel assistant" aria-labelledby="assistant-title">
    <div className="assistant-heading">
      <h2 id="assistant-title">Помощник по анализу</h2>
      {(reply || busy) && <button className="assistant-action" type="button" onClick={reset}>Новый диалог</button>}
    </div>
    <form className="assistant-form" onSubmit={submit}>
      <label htmlFor="assistant-question">Вопрос о статистике преступлений</label>
      <div>
        <input id="assistant-question" type="text" value={input} maxLength={600} disabled={busy || !years.length}
          placeholder={previous ? 'Например, «А в 2024 году?»' : 'Например, «Где вырос уровень преступности?»'}
          onChange={event => setInput(event.target.value)} />
        <button type="submit" disabled={busy || !input.trim() || !years.length}>Спросить</button>
      </div>
    </form>
    <div className="assistant-examples" aria-label="Примеры вопросов">
      {examples.map(example => <button key={example} type="button" className="assistant-action"
        disabled={busy || !years.length} onClick={() => void ask(example, null, null)}>{example}</button>)}
    </div>
    <div aria-live="polite">
      {busy && <p className="assistant-reply" role="status">Помощник разбирает вопрос…</p>}
      {reply && <div className="assistant-reply">
        <p className="assistant-question">{asked}</p>
        {'clarification' in reply && <p>{reply.clarification}</p>}
        {answer && <>
          <p className="muted">{answer.query.year} · {answer.query.metric === 'rate' ? 'На 100 тыс. жителей' : 'Число преступлений'} · {territoryLabel}</p>
          <p>{answer.summary}</p>
          {answer.rows.length > 0 && <>
            <a href="#district-map" onClick={() => showTerritories(answer.query, resultCodes, answer.query.district?.code)}>Показать на карте</a>
            <ResultList className="assistant-results">
              {(expanded ? answer.rows : answer.rows.slice(0, 5)).map(row => <li key={row.territory.code}>
                <a href="#district-map" onClick={() => showTerritories(answer.query, resultCodes, row.territory.code)}>{row.territory.name}</a>
                <span>{row.detail}</span>
              </li>)}
            </ResultList>
            {answer.rows.length > 5 && <button type="button" className="assistant-action" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Свернуть список' : `Показать все (${answer.rows.length})`}
            </button>}
          </>}
          <details className="assistant-method">
            <summary>Как получен ответ</summary>
            <p>{answer.method}</p>
          </details>
          <a className="assistant-source" href={publication?.url ?? source.url}>{publication?.title ?? source.title}</a>
        </>}
      </div>}
    </div>
  </section>;
}
