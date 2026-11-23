// Types for the parts of `gifenc` 1.x that the GIF export uses. The package has no types.
declare module "gifenc" {
  export type Palette = number[][];

  export interface WriteFrameOptions {
    palette?: Palette;
    /** Milliseconds. The encoder rounds to 1/100 s. */
    delay?: number;
    /** -1 = once, 0 = forever, n > 0 = n more times. */
    repeat?: number;
  }

  export interface Encoder {
    writeFrame(index: Uint8Array, width: number, height: number, options?: WriteFrameOptions): void;
    finish(): void;
    bytes(): Uint8Array;
  }

  export type Format = "rgb565" | "rgb444" | "rgba4444";

  export interface Gifenc {
    GIFEncoder(): Encoder;
    quantize(rgba: Uint8Array, maxColors: number, options?: { format?: Format }): Palette;
    applyPalette(rgba: Uint8Array, palette: Palette, format?: Format): Uint8Array;
  }
}
