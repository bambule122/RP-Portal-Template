import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, Clock, History, RefreshCw, RotateCcw, Save, ShieldCheck, TrendingUp, X } from 'lucide-react';
import './exchange-rate.css';

const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const money = value => number(value).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
const dateText = value => value ? new Date(value + (String(value).length === 10 ? 'T00:00:00' : '')).toLocaleDateString('ru-RU') : '—';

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

  async function load() {
    if (!supabase || !branchId) return;
    setError('');
    const [settingResult, historyResult] = await Promise.all([
      supabase.from('exchange_rate_settings').select('*').eq('branch_id', branchId).maybeSingle(),
      supabase.from('exchange_rate_history').select('*').eq('branch_id', branchId).order('effective_on', { ascending: false }).order('created_at', { ascending: false }).limit(120)
    ]);
    if (settingResult.error || historyResult.error) {
      setError((settingResult.error || historyResult.error).message + ' — проверьте, что SQL-миграция курса валют выполнена.');
      return;
    }
    const nextSettings = { mode: 'manual', current_rate: null, max_daily_change_pct: 5, ...(settingResult.data || {}) };
    setSettings(nextSettings);
    setThreshold(String(nextSettings.max_daily_change_pct ?? 5));
    const records = historyResult.data || [];
    setHistory(records);
    setPending(records.filter(item => item.status === 'pending'));
    const current = records.find(item => item.status === 'active');
    if (current) setRateInput(String(current.rate));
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

  const activeHistory = useMemo(() => [...history].filter(item => item.status === 'active').sort((a, b) => String(a.effective_on).localeCompare(String(b.effective_on)) || String(a.created_at).localeCompare(String(b.created_at))), [history]);
  const currentRate = number(settings.current_rate) > 0 ? number(settings.current_rate) : number(activeHistory.at(-1)?.rate);
  const chart = useMemo(() => {
    if (activeHistory.length < 2) return null;
    const values = activeHistory.map(item => number(item.rate));
    const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
    const points = activeHistory.map((item, index) => ({
      x: 28 + index / Math.max(1, activeHistory.length - 1) * 544,
      y: 154 - (number(item.rate) - min) / span * 120,
      item
    }));
    return { points, min, max, line: points.map(point => point.x + ',' + point.y).join(' ') };
  }, [activeHistory]);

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
      <div className="exchange-current-card"><span>Текущий курс</span><strong>{currentRate > 0 ? '1 $ = ' + money(currentRate) + ' ВР' : 'Курс не задан'}</strong><small>{activeHistory.at(-1) ? 'Действует с ' + dateText(activeHistory.at(-1).effective_on) : 'Добавьте начальное значение курса.'}</small></div>
      <div className="exchange-current-card"><span>Режим формирования</span><strong>{settings.mode === 'auto' ? 'Автоматический' : 'Ручной'}</strong><small>{settings.mode === 'auto' ? 'Ежедневный расчёт по инфляции.' : 'Курс меняется только администратором.'}</small></div>
      <div className="exchange-current-card"><span>История изменений</span><strong>{activeHistory.length}</strong><small>Подтверждённых значений курса</small></div>
    </div>

    <div className="exchange-chart-card">
      <div className="exchange-block-heading"><div><h3><TrendingUp/> График курса ВР</h3><p>Стоимость 1 доллара США в верхославских рублях.</p></div><span>USD / ВР</span></div>
      {chart ? <div className="exchange-chart"><svg viewBox="0 0 600 190" role="img" aria-label="История курса доллара к верхославскому рублю"><line x1="28" y1="154" x2="572" y2="154" className="exchange-axis"/><line x1="28" y1="24" x2="28" y2="154" className="exchange-axis"/><polyline points={chart.line} className="exchange-line" fill="none"/>{chart.points.map((point,index)=><g key={point.item.id}><circle cx={point.x} cy={point.y} r="4" className="exchange-point"/>{(index===0||index===chart.points.length-1||index%Math.ceil(chart.points.length/6)===0)&&<text x={point.x} y="178" textAnchor="middle" className="exchange-chart-label">{dateText(point.item.effective_on)}</text>}</g>)}</svg></div> : <div className="exchange-empty"><Activity/><b>Пока недостаточно данных для графика</b><span>Добавьте два или более значения курса за разные даты.</span></div>}
    </div>

    <div className="exchange-converter">
      <div className="exchange-block-heading"><div><h3><ArrowLeftRight/> Конвертер валют</h3><p>Пересчёт по курсу, действующему на текущий момент.</p></div></div>
      <div className="exchange-converter-grid"><label>Сумма в долларах ($)<input type="number" min="0" step="any" value={usdInput} onChange={event=>setUsdInput(event.target.value)}/><b>{currentRate > 0 ? money(convertedVr) + ' ВР' : 'Курс не задан'}</b></label><label>Сумма в верхославских рублях (ВР)<input type="number" min="0" step="any" value={vrInput} onChange={event=>setVrInput(event.target.value)}/><b>{currentRate > 0 ? '$ ' + money(convertedUsd) : 'Курс не задан'}</b></label></div>
    </div>

    {isAdmin && <div className="exchange-admin">
      <div className="exchange-block-heading"><div><h3><ShieldCheck/> Управление курсом</h3><p>Ручное вмешательство всегда доступно, даже если автоматический режим включён.</p></div></div>
      {branchArchived && <p className="inline-error">Архивная РП-ветка доступна только для просмотра.</p>}
      <div className="exchange-mode-actions"><button type="button" className={settings.mode === 'auto' ? 'action-button' : 'secondary-submit'} disabled={busy || branchArchived} onClick={()=>changeMode('auto')}>Включить автоматический режим</button><button type="button" className={settings.mode === 'manual' ? 'action-button' : 'secondary-submit'} disabled={busy || branchArchived} onClick={()=>changeMode('manual')}>Отключить автоматический режим</button><button type="button" className="secondary-submit" disabled={busy || branchArchived || settings.mode !== 'auto'} onClick={()=>recalculate(true)}><RefreshCw/> Пересчитать сейчас</button></div>
      <form className="exchange-manual-form" onSubmit={saveManual}><h3><Save/> Ручная установка / корректировка курса</h3><label>Курс: 1 $ = сколько ВР?<input type="number" min="0.000001" step="any" required value={rateInput} onChange={event=>setRateInput(event.target.value)} placeholder="Например: 75"/></label><label>Дата действия<input type="date" required value={effectiveOn} onChange={event=>setEffectiveOn(event.target.value)}/></label><label>Причина изменения<input value={note} onChange={event=>setNote(event.target.value)} placeholder="Например: решение Центрального банка"/></label><button className="action-button" disabled={busy || branchArchived}>Сохранить курс вручную</button></form>
      <form className="exchange-threshold-form" onSubmit={saveThreshold}><label>Порог подозрительного изменения (%)<input type="number" min="0.01" max="100" step="0.01" value={threshold} onChange={event=>setThreshold(event.target.value)}/></label><button className="secondary-submit" disabled={busy || branchArchived}>Сохранить порог</button></form>
      <div className="exchange-safety-note"><AlertTriangle/><span>Если автоматический расчёт изменит курс сильнее установленного порога, значение попадёт в очередь на подтверждение и не станет действующим без решения администратора.</span></div>
      <button type="button" className="secondary-submit exchange-rollback" disabled={busy || branchArchived || activeHistory.length < 2} onClick={rollback}><RotateCcw/> Откатить к предыдущему курсу</button>
      {pending.length > 0 && <div className="exchange-pending"><h3><AlertTriangle/> Требуют подтверждения</h3>{pending.map(item=><div className="exchange-history-row" key={item.id}><div><b>1 $ = {money(item.rate)} ВР</b><small>{dateText(item.effective_on)} · изменение {money(item.change_pct)}%</small><p>{item.note || 'Автоматическое изменение курса'}</p></div><div className="exchange-history-actions"><button type="button" className="action-button" disabled={busy || branchArchived} onClick={()=>review(item,'approve')}><Check/> Подтвердить</button><button type="button" className="secondary-submit" disabled={busy || branchArchived} onClick={()=>review(item,'reject')}><X/> Отклонить</button></div></div>)}</div>}
    </div>}

    <div className="exchange-history"><div className="exchange-block-heading"><div><h3><History/> История курса</h3><p>Сохраняются ручные изменения, автоматические расчёты и откаты.</p></div></div>{history.length ? history.map(item=><div className="exchange-history-row" key={item.id}><div><b>1 $ = {money(item.rate)} ВР</b><small>{dateText(item.effective_on)} · {item.source === 'automatic' ? 'Автоматически' : item.source === 'rollback' ? 'Откат' : 'Вручную'} · {item.status === 'pending' ? 'Ожидает подтверждения' : item.status === 'rejected' ? 'Отклонено' : 'Действует'}</small><p>{item.note || 'Без примечания'}</p></div>{item.change_pct !== null && <span className={number(item.change_pct) >= 0 ? 'exchange-change-up' : 'exchange-change-down'}>{number(item.change_pct) > 0 ? '+' : ''}{money(item.change_pct)}%</span>}</div>) : <div className="exchange-empty"><Clock/><span>История курса пока пуста.</span></div>}</div>
    <p className="exchange-formula-note">Автоматическая модель использует последний опубликованный показатель инфляции СВР: курс меняется пропорционально годовой инфляции, пересчитанной на число прошедших дней. Это упрощённая модель для РП, а не прогноз реального валютного рынка. Ежедневная проверка запускается при открытии этой страницы; если подключён планировщик Supabase, расчёт также выполняется ежедневно по расписанию.</p>
    {message && <p className="success-message">{message}</p>}
    {error && <p className="inline-error">{error}</p>}
  </section>;
}
