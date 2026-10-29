import * as Icons from '@optiaxiom/icons';
import {IconXmark} from '@optiaxiom/icons';
import {register, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {type ComponentType, useEffect, useMemo, useState} from 'react';

type IconComponent = ComponentType<{size?: number; 'aria-hidden'?: boolean}>;

const ALL_ICONS = Object.entries(Icons)
  .filter(([name]) => name.startsWith('Icon'))
  .map(([name, Component]) => ({name, Component: Component as IconComponent}));

function IconPicker({context}: {context: ExtensionContext}) {
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const [readonly, setReadonly] = useState(false);

  useEffect(() => {
    const init = async () => {
      const state = await context.property.get();
      setSelected((state.value as string) ?? '');
      setReadonly(state.readonly);
      await context.extension.setReady();
    };
    const unsubscribe = context.property.subscribe((state) => {
      setSelected((state.value as string) ?? '');
      setReadonly(state.readonly);
    });
    init();
    return unsubscribe;
  }, [context]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().replace(/^icon/, '');
    return ALL_ICONS.filter(({name}) => name.toLowerCase().includes(q));
  }, [search]);

  const handleSelect = (name: string) => {
    if (readonly) return;
    setSelected(name);
    context.property.set(name);
  };

  const handleClear = () => {
    if (readonly) {
      return;
    }
    setSelected('');
    context.property.set('');
  };

  return (
    <div style={{display: 'flex', flexDirection: 'column', minHeight: '100%', fontFamily: 'sans-serif'}}>
      <div style={{position: 'sticky', top: 0, zIndex: 1, background: '#fff', padding: '6px 8px', borderBottom: '1px solid #eee', display: 'flex', gap: '6px', alignItems: 'center'}}>
        {selected && (() => {
          const entry = ALL_ICONS.find(({name}) => name === selected);
          return (
            <span style={{display: 'inline-flex', alignItems: 'center', gap: '4px', maxWidth: '45%', padding: '1px 3px 1px 6px', border: '2px solid #3b82f6', borderRadius: '4px', color: '#333', fontSize: '12px'}}>
              {entry && <entry.Component size={16} aria-hidden />}
              <span style={{overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{selected.replace(/^Icon/, '')}</span>
              {!readonly && (
                <button
                  type="button"
                  onClick={handleClear}
                  title="Clear icon"
                  aria-label="Clear icon"
                  style={{display: 'flex', alignItems: 'center', flexShrink: 0, padding: '3px', border: 'none', borderRadius: '50%', background: 'transparent', cursor: 'pointer', color: 'inherit'}}
                >
                  <IconXmark size={12} aria-hidden />
                </button>
              )}
            </span>
          );
        })()}
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search icons..."
          disabled={readonly}
          style={{flex: 1, padding: '3px 6px', fontSize: '12px', boxSizing: 'border-box', border: '1px solid #ccc', borderRadius: '3px'}}
        />
      </div>
      <div style={{flex: 1, padding: '4px'}}>
        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(36px, 1fr))', gap: '2px'}}>
          {filtered.map(({name, Component}) => (
            <button
              key={name}
              onClick={() => handleSelect(name)}
              disabled={readonly}
              title={name.replace('Icon', '')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '5px',
                border: 'none',
                borderRadius: '4px',
                cursor: readonly ? 'not-allowed' : 'pointer',
                background: selected === name ? '#dbeafe' : 'transparent',
                outline: selected === name ? '2px solid #3b82f6' : 'none',
                outlineOffset: '-2px',
                color: '#333',
              }}
            >
              <Component size={18} aria-hidden />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

register((context) => <IconPicker context={context} />);
