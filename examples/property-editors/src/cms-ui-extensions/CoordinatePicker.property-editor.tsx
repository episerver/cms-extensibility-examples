import {IconXmark} from '@optiaxiom/icons';
import {register, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {useEffect, useRef, useState} from 'react';
import {GOOGLE_MAPS_CONFIG_FUNCTION_ID} from '@shared/constants';

type Coords = {lat: number; lng: number};
type Suggestion = {label: string; lat: number; lng: number};
type StoredLocation = Coords & {label?: string};

const DEFAULT_COORDS: Coords = {lat: 59.332787, lng: 18.064634};

function parseCoords(value: unknown): StoredLocation | null {
  try {
    const parsed = JSON.parse(value as string);
    if (typeof parsed?.lat === 'number' && typeof parsed?.lng === 'number') {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        label: typeof parsed.label === 'string' ? parsed.label : undefined
      };
    }
  } catch {}
  return null;
}

function CoordinatePicker({context}: {context: ExtensionContext}) {
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastValueRef = useRef<unknown>(undefined);
  // Null until the stored value is read, so no map is fetched for the default location first.
  const [coords, setCoords] = useState<Coords | null>(null);
  const [search, setSearch] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [readonly, setReadonly] = useState(false);
  const [mapImage, setMapImage] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    const init = async () => {
      const state = await context.property.get();
      const stored = parseCoords(state.value);
      lastValueRef.current = state.value;
      setCoords(stored ?? DEFAULT_COORDS);
      if (stored?.label) {
        setSearch(stored.label);
      }
      setReadonly(state.readonly);
      await context.extension.setReady();
    };
    const unsubscribe = context.property.subscribe((state) => {
      // Skip unchanged values so a readonly toggle does not overwrite what the user is typing.
      if (state.value !== lastValueRef.current) {
        lastValueRef.current = state.value;
        const next = parseCoords(state.value);
        if (next) {
          setCoords(next);
          if (next.label) {
            setSearch(next.label);
          }
        }
      }
      setReadonly(state.readonly);
    });
    init();
    return () => {
      unsubscribe();
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [context]);

  // The backend fetches the map image, so the Google API key never reaches the browser.
  const lat = coords?.lat;
  const lng = coords?.lng;
  useEffect(() => {
    if (lat === undefined || lng === undefined) {
      return;
    }
    let cancelled = false;
    setMapError(null);
    context.extension
      .invokeFunction(GOOGLE_MAPS_CONFIG_FUNCTION_ID, {action: 'staticMap', lat, lng})
      .then((res) => {
        const data = res.data as {ok?: boolean; image?: string; error?: string} | undefined;
        if (cancelled) {
          return;
        }
        if (data?.ok && data.image) {
          setMapImage(data.image);
        } else {
          setMapError(data?.error ?? 'Could not load the map preview.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMapError('Could not load the map preview.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [context, lat, lng]);

  const applyCoords = (next: Coords) => {
    setCoords(next);
    setSuggestions([]);
    setActiveIndex(-1);
    if (!readonly) context.property.set(JSON.stringify(next));
  };

  const handleClear = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    setCoords(DEFAULT_COORDS);
    setSearch('');
    setSuggestions([]);
    setActiveIndex(-1);
    context.property.set('');
  };

  const fetchSuggestions = (q: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!q.trim()) { setSuggestions([]); return; }
    debounceRef.current = setTimeout(async () => {
      const res = await context.extension.invokeFunction(GOOGLE_MAPS_CONFIG_FUNCTION_ID, {action: 'geocode', q});
      const data = res.data as any;
      if (data?.ok) setSuggestions(data.features ?? []);
      setActiveIndex(-1);
    }, 1000);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1)); }
    else if (e.key === 'ArrowUp') { setActiveIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') {
      const pick = activeIndex >= 0 ? suggestions[activeIndex] : suggestions[0];
      if (pick) { setSearch(pick.label); applyCoords(pick); }
    } else if (e.key === 'Escape') { setSuggestions([]); }
  };

  return (
    <article style={{display: 'flex', flexDirection: 'column', minHeight: '100%', width: '100%'}}>
      <div style={{position: 'sticky', top: 0, zIndex: 1000, background: '#fff', padding: '6px 8px', borderBottom: '1px solid #eee'}}>
        <div style={{position: 'relative', display: 'flex', alignItems: 'center'}}>
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); fetchSuggestions(e.target.value); }}
            onKeyDown={handleKeyDown}
            onBlur={() => setTimeout(() => setSuggestions([]), 150)}
            placeholder="Search place..."
            disabled={readonly}
            style={{width: '100%', padding: '4px 28px 4px 8px', boxSizing: 'border-box', background: '#fff', border: '1px solid #ccc', borderRadius: 4}}
          />
          {search && !readonly && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear location"
              aria-label="Clear location"
              style={{position: 'absolute', right: 4, display: 'flex', alignItems: 'center', padding: '3px', border: 'none', borderRadius: '50%', background: 'transparent', cursor: 'pointer', color: '#333'}}
            >
              <IconXmark size={14} aria-hidden />
            </button>
          )}
        </div>
        {suggestions.length > 0 && (
          <ul style={{position: 'absolute', top: '100%', left: 8, right: 8, margin: 0, padding: 0, listStyle: 'none', background: '#fff', border: '1px solid #ccc', borderTop: 'none', borderRadius: '0 0 4px 4px', maxHeight: 120, overflowY: 'auto'}}>
            {suggestions.map((s, i) => (
              <li key={i} onMouseDown={() => { setSearch(s.label); applyCoords(s); }}
                style={{padding: '5px 8px', cursor: 'pointer', background: i === activeIndex ? '#f0f0f0' : '#fff'}}>
                <small>{s.label}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div style={{position: 'relative', flex: 1, minHeight: 200}}>
        {mapImage && (
          <img
            src={mapImage}
            alt="Map preview"
            style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block'}}
          />
        )}
        {mapError && (
          <p role="alert" style={{position: 'absolute', bottom: 8, left: 8, margin: 0, color: '#dc2626'}}>
            <small>{mapError}</small>
          </p>
        )}
      </div>
    </article>
  );
}

register(async (context) => {
  const res = await context.extension.invokeFunction(GOOGLE_MAPS_CONFIG_FUNCTION_ID);
  const data = res.data as any;
  if (!data?.ok) {
    return <p role="alert" style={{padding: 8, color: '#dc2626'}}><small>{data?.error ?? 'Google Maps not configured.'}</small></p>;
  }
  return <CoordinatePicker context={context} />;
});
