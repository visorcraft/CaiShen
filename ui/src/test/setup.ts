import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// Provide ResizeObserver & viewport geometry for jsdom + @tanstack/react-virtual
if (typeof globalThis.ResizeObserver === "undefined") {
  class MockResizeObserver {
    private cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      this.cb(
        [
          {
            target,
            contentRect: {
              width: 1200,
              height: 600,
              top: 0,
              left: 0,
              bottom: 600,
              right: 1200,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            } as DOMRectReadOnly,
            borderBoxSize: [{ inlineSize: 1200, blockSize: 600 }],
            contentBoxSize: [{ inlineSize: 1200, blockSize: 600 }],
            devicePixelContentBoxSize: [{ inlineSize: 1200, blockSize: 600 }],
          },
        ],
        this as unknown as ResizeObserver,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
}

// Vitest 5 + jsdom 31: jsdom's own `URL.createObjectURL` throws
// "Vitest cannot read the bytes of a jsdom Blob" when Vitest inspects the blob, which breaks
// every download/export flow (attachments, backup CSV). Install a deterministic stub so those
// flows stay exercisable; tests that need to observe calls install their own spy on top.
if (typeof URL !== "undefined") {
  let objectUrlSeq = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: (): string => {
      objectUrlSeq += 1;
      return `blob:caishen-test/${objectUrlSeq}`;
    },
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: (): void => {},
  });
}

if (typeof HTMLElement !== "undefined") {
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: () => {},
  });

  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return this.classList?.contains("grid-scroll") ? 1200 : 0;
    },
  });

  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("grid-scroll") ? 600 : 0;
    },
  });

  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return this.classList?.contains("grid-scroll") ? 1200 : 0;
    },
  });

  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("grid-scroll") ? 600 : 0;
    },
  });
}
