import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, Clock, History, RefreshCw, RotateCcw, Save, ShieldCheck, TrendingUp, X } from 'lucide-react';
import '../styles/exchange-rate.css';

const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const money = value => number(value).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
const dateText = value => value ? new Date(value + (String(value).length === 10 ? 'T00:00:00' : '')).toLocaleDateString('ru-RU') : '—';
const timeText = value => value ? new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—';
// Keep the effective calendar date, but use the record creation time to separate
// multiple rate changes made during the same day on the chart's X axis.
const chartTimestamp = item => {
  const date = new Date(String(item.effective_on) + 'T00:00:00');
  const created = item.created_at ? new Date(item.created_at) : null;
  if (Number.isNaN(date.getTime())) return created && !Number.isNaN(created.getTime()) ? created.getTime() : 0;
  if (created && !Number.isNaN(created.getTime())) {
    date.setHours(created.getHours(), created.getMinutes(), created.getSeconds(), created.getMilliseconds());
  }
  return date.getTime();
};
const pointDateTimeText = item => dateText(item.effective_on) + ' · ' + timeText(item.created_at);

export default function ExchangeRatePage({ supabase, branchId, isAdmin, branchArchived, actorId }) {
  const [settings, setSettings] = useState({ mode: 'manual', current_rate: null, max_daily_change_pct: 5 });
  const [history, setHistory] = useState([]);
  const [pending, setPending] = useState([]);
  const [rateInput, setRateInput] = useState('');
  const [effectiveOn, setEffectiveOn] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [threshold, setThreshold] = useState('5');
  const [usdInput, setUsdInput] = useState('100');
  const [vrInput, setVrInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [chartPeriod, setChartPeriod] = useState('all');
  const [hoveredPoint, setHoveredPoint] = useState(null);

  async function load() {
    if (!supabase || !branchId) return;
    setError('');
    const historyQuery = () => supabase.from('exchange_rate_history').select('*')
      .eq('branch_id', branchId)
      .order('effective_on', { ascending: false })
      .order('created_at', { ascending: false });
    const [settingResult, firstHistoryResult] = await Promise.all([
      supabase.from('exchange_rate_settings').select('*').eq('branch_id', branchId).maybeSingle(),
      historyQuery().range(0, 999)
    ]);
    if (settingResult.error || firstHistoryResult.error) {
      setError((settingResult.error || firstHistoryResult.error).message + ' — проверьте, что SQL-миграция курса валют выполнена.');
      return;
    }
    const nextSettings = { mode: 'manual', current_rate: null, max_daily_change_pct: 5, ...(settingResult.data || {}) };
    setSettings(nextSettings);
    setThreshold(String(nextSettings.max_daily_change_pct ?? 5));
    const records = [...(firstHistoryResult.data || [])];
    // Fetch every page so the all-time graph is not silently limited to the newest 120 entries.
    while (records.length > 0 && records.length % 1000 === 0) {
      const { data: nextPage, error: pageError } = await historyQuery().range(records.length, records.length + 999);
      if (pageError) { setError(pageError.message); return; }
      records.push(...(nextPage || []));
      if (!nextPage || nextPage.length < 1000) break;
    }
    setHistory(records);
    setPending(records.filter(item => item.status === 'pending'));
    const current = records.find(item => item.status === 'active' &&
      (!nextSettings.reset_at || new Date(item.created_at) > new Date(nextSettings.reset_at)));
    setRateInput(current ? String(current.rate) : '');
  }

  useEffect(() => {
    let alive = true;
    async function init() {
      if (!supabase || !branchId) return;
      // Daily calculation is idempotent. The database catches up for elapsed days on first visit.
      const { data: dailyResult, error: dailyError } = await supabase.rpc('via_exchange_rate_daily', { p_branch_id: branchId, p_force: false });
      if (alive && dailyError) setError(dailyError.message);
      if (alive && dailyResult?.message && ['missing_inflation','pending','pending_exists','no_initial_rate'].includes(dailyResult.status)) setMessage(dailyResult.message);
      if (alive) await load();
    }
    init();
    return () => { alive = false; };
  }, [supabase, branchId]);

  const allActiveHistory = useMemo(() => [...history]
    .filter(item => item.status === 'active')
    .sort((a, b) => String(a.effective_on).localeCompare(String(b.effective_on)) || String(a.created_at).localeCompare(String(b.created_at))), [history]);
  // The current rate starts a new timeline after reset, but the chart keeps the complete archive.
  const activeHistory = useMemo(() => allActiveHistory.filter(item =>
    !settings.reset_at || new Date(item.created_at) > new Date(settings.reset_at)
  ), [allActiveHistory, settings.reset_at]);
  const currentRate = number(settings.current_rate) > 0 ? number(settings.current_rate) : number(activeHistory.at(-1)?.rate);
  // Archived records before the last reset stay in the database but are hidden from the current timeline.
  const visibleHistory = useMemo(() => history.filter(item =>
    !settings.reset_at || new Date(item.created_at) > new Date(settings.reset_at)
  ), [history, settings.reset_at]);
  const chart = useMemo(() => {
    let records = activeHistory;
    if (chartPeriod !== 'all') {
      const days = Number(chartPeriod);
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const cutoffDate = cutoff.toISOString().slice(0, 10);
      records = records.filter(item => String(item.effective_on) >= cutoffDate);
    }
    if (!records.length) return null;
    const values = records.map(item => number(item.rate));
    const minValue = Math.min(...values), maxValue = Math.max(...values);
    const padding = (maxValue - minValue) * 0.16 || Math.max(maxValue * 0.04, 0.01);
    const min = Math.max(0, minValue - padding), max = maxValue + padding;
    const span = max - min || 1;
    const timestamps = records.map(chartTimestamp);
    const firstTimestamp = Math.min(...timestamps);
    const lastTimestamp = Math.max(...timestamps);
    const timeSpan = lastTimestamp - firstTimestamp;
    const points = records.map((item, index) => ({
      x: 66 + (timeSpan > 0 ? (chartTimestamp(item) - firstTimestamp) / timeSpan : index / Math.max(1, records.length - 1)) * 650,
      y: 218 - (number(item.rate) - min) / span * 176,
      item
    }));
    const ticks = Array.from({ length: 5 }, (_, index) => ({
      y: 218 - index * 44,
      value: min + (span * index / 4)
    }));
    const labelIndexes = [...new Set([0, Math.floor((points.length - 1) / 3), Math.floor((points.length - 1) * 2 / 3), points.length - 1])];
    return {
      points, ticks,
      line: points.map(point => point.x + ',' + point.y).join(' '),
      area: 'M ' + points[0].x + ' 218 L ' + points.map(point => point.x + ' ' + point.y).join(' L ') + ' L ' + points[points.length - 1].x + ' 218 Z',
      labels: labelIndexes.map(index => ({ ...points[index], label: records.every(item => item.effective_on === records[0].effective_on) ? timeText(points[index].item.created_at) : dateText(points[index].item.effective_on) }))
    };
  }, [activeHistory, chartPeriod]);
  const selectedChartPoint = hoveredPoint && chart?.points.find(point => point.item.id === hoveredPoint.item.id)
    ? hoveredPoint : chart?.points.at(-1);

  async function saveManual(event) {
    event.preventDefault();
    if (!isAdmin || branchArchived || !branchId) return;
    const rate = Number(rateInput);
    if (!Number.isFinite(rate) || rate <= 0) { setError('Курс должен быть числом больше нуля.'); return; }
    setBusy(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('via_set_exchange_rate', {
      p_branch_id: branchId, p_rate: rate, p_effective_on: effectiveOn, p_note: note.trim()
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setMessage('Курс сохранён вручную. Автоматический режим отключён.');
    setNote('');
    await load();
  }

  async function changeMode(mode) {
    if (!isAdmin || branchArchived || !branchId) return;
    if (mode === 'auto' && currentRate <= 0) { setError('Сначала задайте начальный курс вручную.'); return; }
    setBusy(true); setError(''); setMessage('');
    if (mode === 'manual') {
      const { error: pendingError } = await supabase.from('exchange_rate_history').update({ status: 'rejected', note: 'Отменено отключением автоматического режима' }).eq('branch_id', branchId).eq('status', 'pending');
      if (pendingError) { setBusy(false); setError(pendingError.message); return; }
    }
    const { error: updateError } = await supabase.from('exchange_rate_settings').upsert({
      branch_id: branchId, mode, current_rate: currentRate || null,
      max_daily_change_pct: number(threshold) || 5, updated_by: actorId || null, updated_at: new Date().toISOString()
    }, { onConflict: 'branch_id' });
    setBusy(false);
    if (updateError) { setError(updateError.message); return; }
    setMessage(mode === 'auto' ? 'Автоматический режим включён.' : 'Автоматический режим отключён. Курс больше не будет изменяться автоматически.');
    await load();
  }

  async function saveThreshold(event) {
    event.preventDefault();
    const value = Number(threshold);
    if (!isAdmin || branchArchived || !Number.isFinite(value) || value <= 0 || value > 100) { setError('Порог должен быть больше 0 и не превышать 100%.'); return; }
    const { error: updateError } = await supabase.from('exchange_rate_settings').upsert({
      branch_id: branchId, mode: settings.mode, current_rate: currentRate || null,
      max_daily_change_pct: value, updated_by: actorId || null, updated_at: new Date().toISOString()
    }, { onConflict: 'branch_id' });
    if (updateError) setError(updateError.message);
    else { setMessage('Порог резкого изменения сохранён.'); await load(); }
  }

  async function recalculate(force = true) {
    if (!isAdmin || branchArchived) return;
    setBusy(true); setError(''); setMessage('');
    const { data, error: runError } = await supabase.rpc('via_exchange_rate_daily', { p_branch_id: branchId, p_force: force });
    setBusy(false);
    if (runError) { setError(runError.message); return; }
    setMessage(data?.message || data?.status || 'Проверка автоматического курса завершена.');
    await load();
  }

  async function review(item, decision) {
    if (!isAdmin || branchArchived) return;
    setBusy(true); setError(''); setMessage('');
    const { error: reviewError } = await supabase.rpc('via_review_exchange_rate', {
      p_history_id: item.id, p_decision: decision
    });
    setBusy(false);
    if (reviewError) { setError(reviewError.message); return; }
    setMessage(decision === 'approve' ? 'Предложенный курс подтверждён.' : 'Предложенный курс отклонён.');
    await load();
  }

  async function resetRate() {
    if (!isAdmin || branchArchived || !branchId || !window.confirm('Полностью сбросить курс этой РП-ветки? Текущий курс и настройки будут сброшены, автоматический режим отключится. История изменений останется в архиве.')) return;
    setBusy(true); setError(''); setMessage('Выполняется полный сброс курса…');
    try {
      const { data, error: resetError } = await supabase.rpc('via_reset_exchange_rate', {
        p_branch_id: branchId, p_note: 'Полный сброс курса администратором'
      });
      if (resetError) throw resetError;
      if (data?.status !== 'reset') {
        throw new Error(data?.message || 'Supabase не подтвердил сброс курса. Проверьте SQL-миграцию сброса.');
      }
      setRateInput('');
      setThreshold('5');
      setSettings(previous => ({
        ...previous,
        mode: 'manual',
        current_rate: null,
        max_daily_change_pct: 5,
        reset_at: data.reset_at || new Date().toISOString()
      }));
      setHistory([]);
      setPending([]);
      setHoveredPoint(null);
      setMessage('Курс полностью сброшен. Архив истории сохранён.');

    } catch (resetError) {
      setMessage('');
      setError(resetError?.message || String(resetError) || 'Не удалось выполнить сброс курса.');
    } finally {
      setBusy(false);
    }
  }

  async function rollback() {
    if (!isAdmin || branchArchived || !window.confirm('Восстановить предыдущий действовавший курс?')) return;
    setBusy(true); setError(''); setMessage('');
    const { error: rollbackError } = await supabase.rpc('via_rollback_exchange_rate', { p_branch_id: branchId });
    setBusy(false);
    if (rollbackError) { setError(rollbackError.message); return; }
    setMessage('Предыдущий курс восстановлен. Операция сохранена в истории.');
    await load();
  }

  const convertedVr = currentRate > 0 ? number(usdInput) * currentRate : 0;
  const convertedUsd = currentRate > 0 ? number(vrInput) / currentRate : 0;

  return <section className="content-panel exchange-page">
    <div className="panel-heading"><div><h2>Курс валют и экономические графики</h2><p>История курса верхославского рубля к доллару США для выбранной РП-ветки.</p></div><span className={'exchange-mode ' + (settings.mode === 'auto' ? 'is-auto' : 'is-manual')}>{settings.mode === 'auto' ? 'Автоматический режим' : 'Ручной режим'}</span></div>
    <div className="exchange-current-grid">
      <div className="exchange-current-card"><span>Текущий курс</span><strong>{currentRate > 0 ? '1 $ = ' + money(currentRate) + ' НВ' : 'Курс не задан'}</strong><small>{activeHistory.at(-1) ? 'Действует с ' + dateText(activeHistory.at(-1).effective_on) : 'Добавьте начальное значение курса.'}</small></div>
      <div className="exchange-current-card"><span>Режим формирования</span><strong>{settings.mode === 'auto' ? 'Автоматический' : 'Ручной'}</strong><small>{settings.mode === 'auto' ? 'Ежедневный расчёт по инфляции.' : 'Курс меняется только администратором.'}</small></div>
      <div className="exchange-current-card"><span>История изменений</span><strong>{activeHistory.length}</strong><small>Подтверждённых значений курса</small></div>
    </div>

    <div className="exchange-chart-card">
      <div className="exchange-block-heading"><div><h3><TrendingUp/> График курса НВ</h3><p>Стоимость 1 доллара США в национальной валюте.</p></div><span>USD / НВ</span></div>
      <div className="exchange-chart-toolbar">
        <div className="exchange-chart-periods" aria-label="Период графика">
          {[['30','1 мес.'],['90','3 мес.'],['180','6 мес.'],['365','1 год'],['all','Всё время']].map(([value,label]) =>
            <button type="button" key={value} className={chartPeriod === value ? 'is-selected' : ''} onClick={() => { setChartPeriod(value); setHoveredPoint(null); }}>{label}</button>
          )}
        </div>
        {chart && selectedChartPoint && <div className="exchange-chart-selected"><strong>{money(selectedChartPoint.item.rate)} НВ</strong><span>за 1 $ · {pointDateTimeText(selectedChartPoint.item)}</span></div>}
      </div>
      {chart ? <div className="exchange-chart">
        <svg viewBox="0 0 760 270" role="img" aria-label="История курса доллара к верхославскому рублю. Наведите курсор на точку, чтобы увидеть значение." onMouseLeave={() => setHoveredPoint(null)}>
          <defs><linearGradient id="exchange-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--accent,#2f6f9f)" stopOpacity=".25"/><stop offset="100%" stopColor="var(--accent,#2f6f9f)" stopOpacity="0"/></linearGradient></defs>
          {chart.ticks.map((tick,index) => <g key={index}><line x1="66" y1={tick.y} x2="716" y2={tick.y} className="exchange-grid-line"/><text x="54" y={tick.y+4} textAnchor="end" className="exchange-y-label">{money(tick.value)}</text></g>)}
          <path d={chart.area} className="exchange-area"/>
          <polyline points={chart.line} className="exchange-line" fill="none"/>
          {selectedChartPoint && <line x1={selectedChartPoint.x} y1="42" x2={selectedChartPoint.x} y2="218" className="exchange-crosshair"/>}
          {chart.points.map(point => <g key={point.item.id}>
            <circle cx={point.x} cy={point.y} r={selectedChartPoint?.item.id === point.item.id ? 7 : 4.5}
              className={'exchange-point' + (selectedChartPoint?.item.id === point.item.id ? ' is-active' : '')}
              tabIndex="0" role="button"
              aria-label={dateText(point.item.effective_on) + ': 1 доллар = ' + money(point.item.rate) + ' НВ'}
              onMouseEnter={() => setHoveredPoint(point)} onFocus={() => setHoveredPoint(point)} onClick={() => setHoveredPoint(point)}>
              <title>{dateText(point.item.effective_on)} · 1 $ = {money(point.item.rate)} НВ</title>
            </circle>
          </g>)}
          {chart.labels.map((point,index) => <text key={index} x={point.x} y="246" textAnchor={index===0?'start':index===chart.labels.length-1?'end':'middle'} className="exchange-chart-label">{point.label}</text>)}
        </svg>
      </div> : <div className="exchange-empty"><Activity/><b>Нет данных за выбранный период</b><span>Выберите «Всё время» или добавьте значения курса за нужные даты.</span></div>}
    </div>

    <div className="exchange-converter">
      <div className="exchange-block-heading"><div><h3><ArrowLeftRight/> Конвертер валют</h3><p>Пересчёт по курсу, действующему на текущий момент.</p></div></div>
      <div className="exchange-converter-grid"><label>Сумма в долларах ($)<input type="number" min="0" step="any" value={usdInput} onChange={event=>setUsdInput(event.target.value)}/><b>{currentRate > 0 ? money(convertedVr) + ' НВ' : 'Курс не задан'}</b></label><label>Сумма в национальной валюте (НВ)<input type="number" min="0" step="any" value={vrInput} onChange={event=>setVrInput(event.target.value)}/><b>{currentRate > 0 ? '$ ' + money(convertedUsd) : 'Курс не задан'}</b></label></div>
    </div>

    {isAdmin && <div className="exchange-admin">
      <div className="exchange-block-heading"><div><h3><ShieldCheck/> Управление курсом</h3><p>Ручное вмешательство всегда доступно, даже если автоматический режим включён.</p></div></div>
      {branchArchived && <p className="inline-error">Архивная РП-ветка доступна только для просмотра.</p>}
      <div className="exchange-mode-actions"><button type="button" className={settings.mode === 'auto' ? 'action-button' : 'secondary-submit'} disabled={busy || branchArchived} onClick={()=>changeMode('auto')}>Включить автоматический режим</button><button type="button" className={settings.mode === 'manual' ? 'action-button' : 'secondary-submit'} disabled={busy || branchArchived} onClick={()=>changeMode('manual')}>Отключить автоматический режим</button><button type="button" className="secondary-submit" disabled={busy || branchArchived || settings.mode !== 'auto'} onClick={()=>recalculate(true)}><RefreshCw/> Пересчитать сейчас</button></div>
      <form className="exchange-manual-form" onSubmit={saveManual}><h3><Save/> Ручная установка / корректировка курса</h3><label>Курс: 1 $ = сколько НВ?<input type="number" min="0.000001" step="any" required value={rateInput} onChange={event=>setRateInput(event.target.value)} placeholder="Например: 75"/></label><label>Дата действия<input type="date" required value={effectiveOn} onChange={event=>setEffectiveOn(event.target.value)}/></label><label>Причина изменения<input value={note} onChange={event=>setNote(event.target.value)} placeholder="Например: решение Центрального банка"/></label><button className="action-button" disabled={busy || branchArchived}>Сохранить курс вручную</button></form>
      <form className="exchange-threshold-form" onSubmit={saveThreshold}><label>Порог подозрительного изменения (%)<input type="number" min="0.01" max="100" step="0.01" value={threshold} onChange={event=>setThreshold(event.target.value)}/></label><button className="secondary-submit" disabled={busy || branchArchived}>Сохранить порог</button></form>
      <div className="exchange-safety-note"><AlertTriangle/><span>Если автоматический расчёт изменит курс сильнее установленного порога, значение попадёт в очередь на подтверждение и не станет действующим без решения администратора.</span></div>
      <button type="button" className="secondary-submit exchange-rollback" disabled={busy || branchArchived || activeHistory.length < 2} onClick={rollback}><RotateCcw/> Откатить к предыдущему курсу</button>
      <button type="button" className="secondary-submit exchange-reset" disabled={busy || branchArchived} onClick={resetRate}>Полностью сбросить курс</button>
      <p className="exchange-formula-note">Полный сброс очищает действующий курс и возвращает настройки к ручному режиму. Записи истории не удаляются и остаются доступны ниже.</p>
      {pending.length > 0 && <div className="exchange-pending"><h3><AlertTriangle/> Требуют подтверждения</h3>{pending.map(item=><div className="exchange-history-row" key={item.id}><div><b>1 $ = {money(item.rate)} НВ</b><small>{dateText(item.effective_on)} · изменение {money(item.change_pct)}%</small><p>{item.note || 'Автоматическое изменение курса'}</p></div><div className="exchange-history-actions"><button type="button" className="action-button" disabled={busy || branchArchived} onClick={()=>review(item,'approve')}><Check/> Подтвердить</button><button type="button" className="secondary-submit" disabled={busy || branchArchived} onClick={()=>review(item,'reject')}><X/> Отклонить</button></div></div>)}</div>}
    </div>}

    <div className="exchange-history"><div className="exchange-block-heading"><div><h3><History/> История курса</h3><p>Сохраняются ручные изменения, автоматические расчёты и откаты.</p></div></div>{visibleHistory.length ? visibleHistory.map(item=><div className="exchange-history-row" key={item.id}><div><b>1 $ = {money(item.rate)} НВ</b><small>{dateText(item.effective_on)} · {item.source === 'automatic' ? 'Автоматически' : item.source === 'rollback' ? 'Откат' : 'Вручную'} · {settings.reset_at && new Date(item.created_at) <= new Date(settings.reset_at) ? 'До полного сброса' : item.status === 'pending' ? 'Ожидает подтверждения' : item.status === 'rejected' ? 'Отклонено' : 'Действует'}</small><p>{item.note || 'Без примечания'}</p></div>{item.change_pct !== null && <span className={number(item.change_pct) >= 0 ? 'exchange-change-up' : 'exchange-change-down'}>{number(item.change_pct) > 0 ? '+' : ''}{money(item.change_pct)}%</span>}</div>) : <div className="exchange-empty"><Clock/><span>История курса пока пуста.</span></div>}</div>
    <p className="exchange-formula-note">Автоматическая модель использует последний опубликованный показатель инфляции вашего проекта: курс меняется пропорционально годовой инфляции, пересчитанной на число прошедших дней. Это упрощённая модель для РП, а не прогноз реального валютного рынка. Ежедневная проверка запускается при открытии этой страницы; если подключён планировщик Supabase, расчёт также выполняется ежедневно по расписанию.</p>
    {message && <p className="success-message">{message}</p>}
    {error && <p className="inline-error">{error}</p>}
  </section>;
}
