import { t, useLanguage } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';

export default function SequelFinder({ seriesId, active = true, timeoutMs = 25000, inline = false, autoFind = false }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState('next');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(false);
  const [atFirstSeason, setAtFirstSeason] = useState(false);
  const [opening, setOpening] = useState('');
  const request = useRef(0);
  const openingRef = useRef(false);
  const timer = useRef(0);
  const clearTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = 0; } };

  useEffect(() => {
    request.current++;
    openingRef.current = false;
    clearTimer();
    setOpen(false); setDirection('next'); setLoading(false); setOpening(''); setResults([]); setError(''); setPartial(false); setAtFirstSeason(false);
    return () => { request.current++; openingRef.current = false; clearTimer(); };
  }, [seriesId, active]);

  const close = () => {
    request.current++;
    openingRef.current = false;
    clearTimer();
    setOpen(false); setLoading(false); setOpening(''); setAtFirstSeason(false);
  };

  const find = async (targetDirection = direction) => {
    if (!active || !seriesId || openingRef.current) return;
    const nextDirection = targetDirection === 'prev' ? 'prev' : 'next';
    const isPrev = nextDirection === 'prev';
    const version = ++request.current;
    clearTimer();
    setDirection(nextDirection);
    setOpen(true); setLoading(true); setError(''); setPartial(false); setAtFirstSeason(false); setResults([]);
    // 主进程查询可能因为站点页面卡住而长时间不返回；前端兜底，避免一直转圈。
    const timerId = setTimeout(() => {
      if (version !== request.current) return;
      if (timer.current === timerId) timer.current = 0;
      request.current++;
      setLoading(false);
      setError('查询超时，请稍后重试。');
    }, Math.max(1, Number(timeoutMs) || 25000));
    timer.current = timerId;
    const localOptions = isPrev ? { localOnly: true, direction: 'prev' } : { localOnly: true };
    try {
      const local = await window.electronAPI.findSeriesSequels(seriesId, localOptions);
      if (version !== request.current) return;
      if (local?.success) {
        setResults(local.results || []);
        if (isPrev && local.atFirstSeason) {
          setAtFirstSeason(true);
          return;
        }
      }
      const result = isPrev
        ? await window.electronAPI.findSeriesSequels(seriesId, { direction: 'prev' })
        : await window.electronAPI.findSeriesSequels(seriesId);
      if (version !== request.current) return;
      if (!result?.success) throw new Error(result?.error || '查询失败，请重试');
      if (isPrev && result.atFirstSeason) {
        setAtFirstSeason(true);
        setResults([]);
        setPartial(false);
        setError('');
        return;
      }
      setResults(current => {
        const merged = new Map((result.results || []).map(item => [String(item.series_id), item]));
        for (const item of current) if (!merged.has(String(item.series_id))) merged.set(String(item.series_id), item);
        return [...merged.values()];
      });
      setPartial(result.partial === true);
      setError(result.error || '');
    } catch (failure) {
      if (version === request.current) setError(failure.message || '查询失败，请重试');
    } finally {
      // 只清理本次查询自己的计时器；旧请求晚到不能打断新查询的超时保护。
      if (timer.current === timerId) { clearTimeout(timerId); timer.current = 0; }
      if (version === request.current) setLoading(false);
    }
  };

  const findRef = useRef(null);
  findRef.current = find;

  // 到达本季最后一集时自动查一次下一季；只在剧集/激活状态变化时触发。
  useEffect(() => {
    if (!inline || !autoFind || !active || !seriesId) return;
    findRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline, autoFind, active, seriesId]);

  const play = async (sequel) => {
    if (openingRef.current) return;
    openingRef.current = true;
    const isPrev = direction === 'prev';
    const version = ++request.current;
    clearTimer();
    setOpening(sequel.series_id); setLoading(false); setError('');
    try {
      let result = await window.electronAPI.playSeries({ seriesId: sequel.series_id, vidIndex: 1 });
      if (version !== request.current) return;
      if (!result?.success && result?.code === 'SERIES_NOT_FOUND') {
        const detail = await window.electronAPI.searchResolve(sequel.series_id);
        if (version !== request.current) return;
        if (!detail?.success) throw new Error(detail?.error || (isPrev ? '前作详情暂不可用' : '续作详情暂不可用'));
        const episode = detail.data?.episodes?.find(item => !item.locked);
        if (!episode) throw new Error(isPrev ? '前作暂时没有可播放的分集' : '续作暂时没有可播放的分集');
        result = await window.electronAPI.playSeries({ seriesId: sequel.series_id, vidIndex: episode.vid_index });
        if (version !== request.current) return;
      }
      if (!result?.success) throw new Error(result?.error || '打开播放器失败，请重试');
      setOpen(false);
    } catch (failure) {
      if (version === request.current) setError(failure.message || '打开失败，请重试');
    } finally {
      if (version === request.current) { setOpening(''); openingRef.current = false; }
    }
  };

  if (!active || !seriesId) return null;
  const isPrev = direction === 'prev';
  const buttonLabel = target => {
    const selected = open && direction === target;
    if (selected && loading) return '正在查找…';
    if (selected) return error ? '重试' : '重新查找';
    return target === 'prev' ? '查找上一季' : '查找下一季';
  };

  if (inline) {
    return <section className="sequel-inline" aria-label={t("关联上一季与下一季")}>
      <div className="sequel-inline-head">
        <div>
          <h3>{t(isPrev ? "上一季" : "下一季")}</h3>
          <p>{t("放在本季最后一集下方，按剧名与季数自动关联，请核对后再播放。")}</p>
        </div>
        <div className="sequel-inline-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => find('prev')} disabled={loading || !!opening}>
            {t(buttonLabel('prev'))}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => find('next')} disabled={loading || !!opening}>
            {t(buttonLabel('next'))}
          </button>
        </div>
      </div>
      {loading && <p className="sequel-inline-status" role="status">{t(results.length ? '已找到本地记录，正在补充查询…' : isPrev ? '正在查找上一季…' : '正在查找下一季…')}</p>}
      {!!error && <p className="sequel-finder-error" role="alert">{t(error)}</p>}
      {partial && !loading && <p className="sequel-inline-status" role="status">{t("部分来源未完成，结果可能不完整。")}</p>}
      {!!results.length && <div className="sequel-inline-list">
        {results.map(sequel => <button key={sequel.series_id} type="button" className="sequel-card"
          onClick={() => play(sequel)} disabled={!!opening}
          aria-label={t(isPrev ? `播放可能的前作《${sequel.series_title}》` : `播放后续剧集《${sequel.series_title}》`)}>
          {sequel.cover
            ? <img src={sequel.cover} alt="" loading="lazy" referrerPolicy="no-referrer" />
            : <span className="sequel-card-cover" aria-hidden="true">{String(sequel.series_title || '剧').slice(0, 1)}</span>}
          <span className="sequel-card-body">
            <span className="sequel-card-title">{sequel.series_title}</span>
            <span className="sequel-card-meta">
              {Number(sequel.episode_count || sequel.total) > 0 ? t("共 {0} 集", [Number(sequel.episode_count || sequel.total)]) : t(isPrev ? '前作' : '后续剧集')}
              {opening === sequel.series_id ? t(" · 打开中…") : ''}
            </span>
          </span>
          <span className="sequel-card-play" aria-hidden="true">▶</span>
        </button>)}
      </div>}
      {open && !loading && !results.length && !error && <p className="sequel-inline-status" role="status">
        {t(isPrev
          ? (atFirstSeason ? '当前已是第一季，没有上一季。' : '暂未找到上一季，可稍后重试。')
          : '暂未找到下一季，可稍后重试。')}
      </p>}
      {!open && !loading && !results.length && <p className="sequel-inline-status">
        {t(autoFind ? "这是本季最后一集，到达片尾时会自动查找下一季；也可以现在手动查找。" : "本季最后一集下方会自动关联下一季；也可以现在手动查找。")}
      </p>}
    </section>;
  }

  return <section className="sequel-finder" aria-label={t("查找当前剧的上一季或下一季")}>
    <div className="sequel-finder-actions">
      <button type="button" className="btn btn-outline btn-sm" onClick={() => find('prev')} disabled={loading || !!opening}
        aria-expanded={open && isPrev} aria-controls="sequel-finder-results">{t(buttonLabel('prev'))}</button>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => find('next')} disabled={loading || !!opening}
        aria-expanded={open && !isPrev} aria-controls="sequel-finder-results">{t(buttonLabel('next'))}</button>
      {open && <button type="button" className="btn btn-outline btn-sm" onClick={close}>{t("收起")}</button>}
    </div>
    {open && <div id="sequel-finder-results" className="sequel-finder-results">
      <p>{t(isPrev ? '可能的前作，请核对剧名' : '可能的续作，请核对剧名')}</p>
      {loading && <p role="status">{t(results.length ? '已找到本地记录，正在补充查询…' : isPrev ? '正在查找上一季…' : '正在查找下一季…')}</p>}
      {error && <p className="sequel-finder-error" role="alert">{t(error)}</p>}
      {partial && <p role="status">{t("部分查询未完成，可稍后重试。")}</p>}
      {!loading && !results.length && <p role="status">{t(error || partial
        ? (isPrev ? '查询未完成，暂时无法判断是否有上一季。' : '查询未完成，暂时无法判断是否有下一季。')
        : (isPrev ? (atFirstSeason ? '当前已是第一季，没有上一季。' : '暂未找到上一季，可稍后再查。') : '暂未找到下一季，可稍后再查。'))}</p>}
      {!!results.length && <ul className="sequel-finder-list">{results.map(sequel => <li key={sequel.series_id}>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => play(sequel)} disabled={!!opening}
          aria-label={t(isPrev ? `播放可能的前作《${sequel.series_title}》` : `播放可能的续作《${sequel.series_title}》`)}>{sequel.series_title}{t(opening === sequel.series_id ? ' · 打开中…' : '')}</button>
      </li>)}</ul>}
    </div>}
  </section>;
}
