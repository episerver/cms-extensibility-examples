import {IconXmark} from '@optiaxiom/icons';
import {register, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {useEffect, useState} from 'react';

type OEmbedData = {title: string; thumbnail_url?: string; author_name?: string};
type Platform = 'youtube' | 'vimeo' | 'spotify' | 'soundcloud' | 'tiktok';
type AspectRatio = '16:9' | '4:3' | '1:1' | '9:16';

type EmbedValue = {
  url: string;
  aspectRatio: AspectRatio;
  autoplay: boolean;
  loop: boolean;
  muted: boolean;
  controls: boolean;
  privacyMode: boolean;
};

const DEFAULT_SETTINGS: Omit<EmbedValue, 'url'> = {
  aspectRatio: '16:9',
  autoplay: false,
  loop: false,
  muted: false,
  controls: false,
  privacyMode: false,
};

const PROVIDERS: Record<Platform, {label: string; color: string; oembed: (url: string, privacy?: boolean) => string}> = {
  youtube:    {label: 'YouTube',    color: '#ff0000', oembed: (u, p) => `https://${p ? 'www.youtube-nocookie.com' : 'www.youtube.com'}/oembed?url=${encodeURIComponent(u)}&format=json`},
  vimeo:      {label: 'Vimeo',      color: '#1ab7ea', oembed: (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`},
  spotify:    {label: 'Spotify',    color: '#1db954', oembed: (u) => `https://open.spotify.com/oembed?url=${encodeURIComponent(u)}`},
  soundcloud: {label: 'SoundCloud', color: '#ff5500', oembed: (u) => `https://soundcloud.com/oembed?url=${encodeURIComponent(u)}&format=json`},
  tiktok:     {label: 'TikTok',     color: '#000000', oembed: (u) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}`},
};

function detectPlatform(url: string): Platform | null {
  if (/youtube\.com|youtu\.be/.test(url)) return 'youtube';
  if (/vimeo\.com/.test(url)) return 'vimeo';
  if (/spotify\.com/.test(url)) return 'spotify';
  if (/soundcloud\.com/.test(url)) return 'soundcloud';
  if (/tiktok\.com/.test(url)) return 'tiktok';
  return null;
}

function parseValue(raw: unknown): EmbedValue | null {
  try {
    const parsed = JSON.parse(raw as string);
    if (parsed?.url) return {...DEFAULT_SETTINGS, ...parsed};
  } catch {}
  return null;
}

function EmbedPreview({context}: {context: ExtensionContext}) {
  const [urlInput, setUrlInput] = useState('');
  const [embedValue, setEmbedValue] = useState<EmbedValue | null>(null);
  const [preview, setPreview] = useState<OEmbedData | null>(null);
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [error, setError] = useState('');
  const [readonly, setReadonly] = useState(false);

  useEffect(() => {
    const init = async () => {
      const state = await context.property.get();
      const parsed = parseValue(state.value);
      if (parsed) { setEmbedValue(parsed); setUrlInput(parsed.url); fetchPreview(parsed); }
      setReadonly(state.readonly);
      await context.extension.setReady();
    };
    const unsubscribe = context.property.subscribe((state) => {
      const parsed = parseValue(state.value);
      if (parsed) { setEmbedValue(parsed); setUrlInput(parsed.url); fetchPreview(parsed); }
      setReadonly(state.readonly);
    });
    init();
    return unsubscribe;
  }, [context]);

  const fetchPreview = async (val: EmbedValue) => {
    const detected = detectPlatform(val.url);
    if (!detected) { setError('Unsupported URL.'); setPreview(null); return; }
    setError('');
    setPlatform(detected);
    try {
      const res = await fetch(PROVIDERS[detected].oembed(val.url, detected === 'youtube' && val.privacyMode));
      if (!res.ok) throw new Error();
      setPreview(await res.json());
    } catch {
      setError('Could not load preview.');
      setPreview(null);
    }
  };

  const handleClear = () => {
    setEmbedValue(null);
    setUrlInput('');
    setPreview(null);
    setPlatform(null);
    setError('');
    context.property.set('');
  };

  const save = (next: EmbedValue) => {
    setEmbedValue(next);
    if (!readonly) context.property.set(JSON.stringify(next));
  };

  const handleApply = async () => {
    if (!urlInput.trim()) return;
    const next = embedValue ? {...embedValue, url: urlInput} : {url: urlInput, ...DEFAULT_SETTINGS};
    await fetchPreview(next);
    save(next);
  };

  const handleSetting = <K extends keyof Omit<EmbedValue, 'url'>>(key: K, value: EmbedValue[K]) => {
    save({...(embedValue ?? {url: urlInput, ...DEFAULT_SETTINGS}), [key]: value});
  };

  const provider = platform ? PROVIDERS[platform] : null;
  const s = embedValue ?? {url: '', ...DEFAULT_SETTINGS};
  const [rw, rh] = s.aspectRatio.split(':').map(Number);
  const thumbH = 56;
  const thumbW = Math.round(thumbH * rw / rh);

  return (
    <article style={{display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden'}}>
      <header style={{display: 'flex', gap: 4, padding: '6px 8px', borderBottom: '1px solid #eee'}}>
        <span style={{position: 'relative', display: 'inline-flex', alignItems: 'center'}}>
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleApply()}
            placeholder="https://"
            disabled={readonly}
            style={{paddingRight: 24}}
          />
          {urlInput && !readonly && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear embed"
              aria-label="Clear embed"
              style={{position: 'absolute', right: 2, display: 'flex', alignItems: 'center', padding: '3px', border: 'none', borderRadius: '50%', background: 'transparent', cursor: 'pointer', color: '#333'}}
            >
              <IconXmark size={12} aria-hidden />
            </button>
          )}
        </span>
        <button type="button" onClick={handleApply} disabled={readonly}>Embed</button>
      </header>

      <section style={{flex: 1, overflow: 'hidden', display: 'flex', alignItems: 'center'}}>
        {preview && provider ? (
          <figure style={{display: 'flex', gap: 10, padding: '6px 8px', width: '100%', alignItems: 'center', margin: 0}}>
            {preview.thumbnail_url && (
              <img src={preview.thumbnail_url} alt="" width={thumbW} height={thumbH} style={{objectFit: 'cover', borderRadius: 4, flexShrink: 0}} />
            )}
            <figcaption style={{flex: 1, overflow: 'hidden'}}>
              <strong style={{display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{preview.title}</strong>
              {preview.author_name && <small>{preview.author_name}</small>}
              <br />
              <mark style={{color: '#fff', background: provider.color, padding: '1px 6px', borderRadius: 3}}>{provider.label}</mark>
            </figcaption>
          </figure>
        ) : error ? (
          <p role="alert" style={{padding: 8, color: '#dc2626'}}>{error}</p>
        ) : (
          <p style={{padding: 8}}>Paste YouTube, Vimeo, Spotify, SoundCloud URL and press Embed</p>
        )}
      </section>

      <footer style={{borderTop: '1px solid #eee', padding: '4px 8px', display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap'}}>
        <label>
          <small>Ratio:&nbsp;</small>
          <select value={s.aspectRatio} onChange={(e) => handleSetting('aspectRatio', e.target.value as AspectRatio)} disabled={readonly || !embedValue}>
            {(['16:9', '4:3', '1:1', '9:16'] as AspectRatio[]).map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        {(['autoplay', 'loop', 'muted'] as const).map((key) => (
          <button key={key} type="button" onClick={() => handleSetting(key, !s[key])} disabled={readonly || !embedValue}
            style={{background: s[key] ? '#dbeafe' : undefined}}>
            <small>{key.charAt(0).toUpperCase() + key.slice(1)}</small>
          </button>
        ))}
        <button type="button" onClick={() => handleSetting('controls', !s.controls)} disabled={readonly || !embedValue}
          style={{background: s.controls ? '#dbeafe' : undefined}}>
          <small>Controls</small>
        </button>
        {platform === 'youtube' && (
          <button type="button" onClick={() => handleSetting('privacyMode', !s.privacyMode)} disabled={readonly || !embedValue}
            style={{background: s.privacyMode ? '#dbeafe' : undefined}}>
            <small>Privacy</small>
          </button>
        )}
      </footer>
    </article>
  );
}

register((context) => <EmbedPreview context={context} />);
