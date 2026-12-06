import { Buffer } from 'buffer/';
import request from './transport.js';
import { fetchAppPlayUrl } from '../../src/native/app-source.js';
import { decryptMp4Buffer } from 'android-decrypt';
import { website, parsePublicPlay } from './public.js';
let preparationSequence = 0;
const PUBLIC_FALLBACK_API = 'https://hongguoduanju.com/api/video/protected/fallback-play-info';
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const WEB_REFERER = 'https://hongguoduanju.com/';

/** App 取源被拒时，用官网公开兜底接口直接取明文 MP4；这是桌面 8.5 起的主回退链路。 */
async function fetchPublicFallbackPlayUrl(vid, signal) {
  const response = await request({
    url: PUBLIC_FALLBACK_API, method: 'POST', signal, timeout: 6000,
    headers: { 'User-Agent': WEB_UA, Accept: 'application/json', 'Content-Type': 'application/json', Referer: WEB_REFERER },
    data: JSON.stringify({ item_id: String(vid) }),
  });
  let payload = null;
  try { payload = JSON.parse(response?.data || 'null'); } catch { /* 非 JSON 视为不可用 */ }
  if (response?.status !== 200 || !payload || typeof payload !== 'object'
      || Number(payload.base_resp?.StatusCode ?? payload.code ?? 0) !== 0) {
    throw new Error('官网公开片源不可用');
  }
  let media;
  try { media = new URL(payload.main_url); } catch { throw new Error('官网公开片源地址无效'); }
  if (media.protocol !== 'https:' || media.username || media.password
      || !/(^|\.)(?:qznovelvod|fqnovelvod|douyinvod)\.com$/i.test(media.hostname)) {
    throw new Error('官网公开片源地址不受信任');
  }
  const expires = Number(payload.url_expire);
  if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= Date.now() + 5000) throw new Error('官网公开片源已过期');
  return { url: media.href, contentKey: null, codec: 'h264', source: 'web', referer: WEB_REFERER, userAgent: WEB_UA };
}

// Match desktop requestMedia: App sources start without a website Referer.
export async function requestMedia(source, signal, onProgress) {
  const headers = { 'User-Agent': source.userAgent || 'Mozilla/5.0' };
  if (source.referer) headers.Referer = source.referer;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await request({ url: source.url, headers, signal, media: true,
        encrypted: !!source.contentKey, timeout: 30000, onProgress });
    } catch (error) {
      if (signal?.aborted || error.code !== 'HTTP_403' || attempt || !['app', 'api'].includes(source.source)) throw error;
      if (headers.Referer) delete headers.Referer;
      else headers.Referer = 'https://novelquickapp.com/';
    }
  }
}

export async function prepareMedia(vid, quality, signal, progress, playback = false, seriesId = '') {
  const source = await fetchMediaSource(vid, quality, signal, progress, playback, seriesId);
  return prepareSource(source, quality, signal, progress, playback);
}

export async function prepareTvMedia(sid, vid, signal, progress) {
  if (!/^\d{1,30}$/.test(sid) || !/^\d{1,30}$/.test(vid)) throw new Error('剧集或分集编号无效');
  let source;
  try { source = await fetchMediaSource(vid, 'auto', signal, progress, true); }
  catch (error) {
    if (signal.aborted || ['BUSINESS_REJECTED', 'DEVICE_REGISTRATION_FAILED', 'ERR_CANCELED'].includes(error.code)) throw error;
    source = { ...parsePublicPlay(await website(`/player/${sid}/${vid}`, signal), sid, vid),
      source: 'web', referer: 'https://hongguoduanju.com/' };
  }
  return prepareSource(source, 'auto', signal, progress, true);
}

async function fetchMediaSource(vid, quality, signal, progress, playback, seriesId = '') {
  const diagnosticId = ++preparationSequence, sourceStartedAt = Date.now();
  console.info(`HG:prepare:${diagnosticId}:${playback ? 'playback' : 'download'}:source_start`);
  let source;
  try {
    // 官网 v1_ token 不是 App vid，直接走公开兜底，避免一次注定失败的签名请求。
    if (!/^v\d+_/.test(String(vid))) for (let attempt = 0; attempt < 2; attempt++) {
      if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
      if (attempt) progress?.('preparing');
      try {
        source = await fetchAppPlayUrl(vid, { quality, signal });
        console.info(`HG:prepare:${diagnosticId}:source_ready:${Date.now() - sourceStartedAt}`);
        break;
      } catch (error) {
        if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
        if (error.code === 'DEVICE_REGISTRATION_FAILED') {
          const reason = /^(HTTP_[3-5]\d\d|TIMEOUT|NETWORK_ERROR|EMPTY_RESPONSE|INVALID_RESPONSE|BUSINESS_REJECTED|SECURITY_BLOCKED|UNKNOWN)$/.test(error.registrationFailure || '') ? error.registrationFailure : 'UNKNOWN';
          console.info(`HG:prepare:${diagnosticId}:register_failed:${reason}:${Date.now() - sourceStartedAt}`);
        }
        if (attempt || error.code !== 'DEVICE_REGISTRATION_FAILED' || !['TIMEOUT', 'NETWORK_ERROR'].includes(error.registrationFailure)) throw error;
        console.info(`HG:prepare:${diagnosticId}:registration_cooldown:10000`);
        progress?.('registration-retry', { retryAfterMs: 10000 });
        // Respect the shared registration cooldown; cancellation must not start another request.
        await new Promise((resolve, reject) => {
          const cancel = () => {
            clearTimeout(timer); signal.removeEventListener('abort', cancel);
            reject(Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' }));
          };
          const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 10000);
          signal.addEventListener('abort', cancel, { once: true });
          if (signal.aborted) cancel();
        });
      }
    }
    if (!source) throw new Error('App 片源不可用');
  } catch (error) {
    if (signal.aborted || error.code === 'ERR_CANCELED') throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
    // App 接口空响应或签名被拒时，用官网公开播放页兜底；这是手机端目前最可靠的回退链路。
    if (!seriesId) throw error;
    console.info(`HG:prepare:${diagnosticId}:public_fallback`);
    progress?.('preparing');
    try {
      try {
        source = await fetchPublicFallbackPlayUrl(vid, signal);
      } catch (apiError) {
        if (signal.aborted) throw apiError;
        console.info(`HG:prepare:${diagnosticId}:public_api_failed`);
        source = { ...parsePublicPlay(await website(`/player/${seriesId}/${vid}`, signal), seriesId, vid),
          source: 'web', referer: WEB_REFERER, userAgent: WEB_UA };
      }
      console.info(`HG:prepare:${diagnosticId}:public_ready:${Date.now() - sourceStartedAt}`);
    } catch (fallbackError) {
      if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
      error.publicFallback = fallbackError.message;
      throw error;
    }
  }
  return source;
}

async function prepareSource(source, quality, signal, progress, playback) {
  if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
  const variants = (source.variants || [source]).filter(item => ['h264', 'avc', 'avc1', 'hevc', 'h265', 'hvc1', 'hev1'].includes(item.codec));
  if (!variants.length) throw Object.assign(new Error('本集为 ByteVC2，安卓兼容转换尚未接入；可选择其他画质'), { code: 'UNSUPPORTED_CODEC' });
  let failure;
  // Source-provided alternates only; never alter signed URLs or encryption metadata.
  for (const item of variants.slice(0, 4)) {
    let token, url;
    try {
      progress?.('downloading');
      const transferStarted = Date.now();
      const response = await requestMedia(item, signal, value => progress?.('downloading', {
        ...value, bytesPerSecond: value.received * 1000 / Math.max(1,Date.now()-transferStarted),
      }));
      token = response.token;
      if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
      let decoded;
      if (item.contentKey) {
        progress?.('decrypting',{ received:response.bytes,total:response.bytes });
        await new Promise(resolve => setTimeout(resolve, 0));
        if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
        decoded = decryptMp4Buffer(Buffer.from(response.data, 'base64'), Buffer.from(item.contentKey, 'hex'));
        token = Native.writeMedia(decoded.toString('base64'));
      }
      if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
      if (!/^[0-9a-f-]{36}\.mp4$/.test(token || '')) throw new Error('视频准备失败');
      const bytes = Number(Native.mediaSize(token));
      if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 64 * 1024 * 1024) throw new Error('视频文件无效或超过64MB上限');
      url = `https://app.local/media/${token}`;
      if (playback) {
        const data = decoded || Buffer.from(Native.readMedia(token), 'base64');
        if (!data.length || data.length > 64 * 1024 * 1024) throw new Error('视频文件无效或超过64MB上限');
        if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
        url = URL.createObjectURL(new Blob([data], { type: 'video/mp4' }));
      }
      if (signal.aborted) throw Object.assign(new Error('已取消'), { code: 'ERR_CANCELED' });
      return { token, codec: item.codec, quality: item.quality || quality, bytes, url };
    } catch (error) {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      if (/^[0-9a-f-]{36}\.mp4$/.test(token || '')) {
        try { Native.deleteMedia(token); } catch { console.info('HG:media:cleanup_failed'); }
      }
      failure = error;
      if (signal.aborted || !['HTTP_403', 'HTTP_404', 'HTTP_410', 'MEDIA_REDIRECT_REJECTED'].includes(error.code)) throw error;
    }
  }
  throw failure;
}
