import '@testing-library/jest-dom/vitest';

// Axiom v3 is built on Radix, which reaches for browser APIs jsdom does not implement. Without
// these, mounting anything inside AxiomProvider throws before a single assertion runs. Guarded so
// this file stays harmless for the Node-environment backend tests, which share it.
//
// The checks go through a loosely-typed alias because lib.dom declares all of these as always
// present on Window, so `'X' in window` would narrow the negative branch to `never`.
if (typeof window !== 'undefined') {
  const win = window as unknown as Record<string, unknown>;

  // React only treats `act` as supported when this is set; without it every state update warns.
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  win.ResizeObserver ??= class {
    public observe(): void { /* no layout in jsdom */ }
    public unobserve(): void { /* no layout in jsdom */ }
    public disconnect(): void { /* no layout in jsdom */ }
  };

  win.matchMedia ??= (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });

  // Radix's popper positioning measures its trigger, which needs a DOMRect to hand back.
  win.DOMRect ??= class {
    public top = 0;
    public left = 0;
    public right = 0;
    public bottom = 0;
    public constructor(
      public x = 0,
      public y = 0,
      public width = 0,
      public height = 0,
    ) {}
    public toJSON(): object {
      return this;
    }
    public static fromRect(rect?: {x?: number; y?: number; width?: number; height?: number}): unknown {
      return new (win.DOMRect as new (
        x?: number, y?: number, width?: number, height?: number,
      ) => unknown)(rect?.x, rect?.y, rect?.width, rect?.height);
    }
  };

  // Radix calls these on pointer interaction; jsdom ships no Pointer Events implementation.
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
}
