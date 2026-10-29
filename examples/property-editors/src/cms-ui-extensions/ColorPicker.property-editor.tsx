import {register, type ExtensionContext} from '@optimizely/cms-extensibility-sdk';
import {useEffect, useState} from 'react';

function ColorPicker({context}: {context: ExtensionContext}) {
  const [color, setColor] = useState('#000000');
  const [readonly, setReadonly] = useState(false);

  useEffect(() => {
    const loadProperty = async () => {
      const state = await context.property.get();
      const validHex = /^#[0-9A-F]{6}$/i.test(state.value as string);
      setColor(validHex ? (state.value as string) : '#000000');
      setReadonly(state.readonly);
      await context.extension.setReady();
    };

    const unsubscribe = context.property.subscribe((state) => {
      const validHex = /^#[0-9A-F]{6}$/i.test(state.value as string);
      setColor(validHex ? (state.value as string) : '#000000');
      setReadonly(state.readonly);
    });

    loadProperty();

    return unsubscribe;
  }, [context]);

  const handleColorChange = async (newColor: string) => {
    setColor(newColor);
    await context.property.set(newColor);
  };

  return (
    <div style={{display: 'flex', gap: '8px', alignItems: 'center', padding: '8px'}}>
      <input
        type="color"
        value={color}
        onChange={(e) => handleColorChange(e.target.value)}
        disabled={readonly}
        style={{width: '60px', height: '40px', cursor: readonly ? 'not-allowed' : 'pointer'}}
      />
      <input
        type="text"
        value={color}
        onChange={(e) => {
          const val = e.target.value;
          if (/^#[0-9A-F]{0,6}$/i.test(val)) {
            setColor(val);
            if (/^#[0-9A-F]{6}$/i.test(val)) {
              handleColorChange(val);
            }
          }
        }}
        disabled={readonly}
        placeholder="#000000"
        style={{width: '100px', padding: '4px 8px', fontSize: '14px'}}
      />
    </div>
  );
}

register((context) => <ColorPicker context={context} />);
