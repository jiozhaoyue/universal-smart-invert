// Compile-time dead-code elimination stub for image-only engines in `video` variant builds.
class NoopImageEngine {
  decisionBySrc = new Map<string, unknown>();
  start(): void {}
  stop(): void {}
  destroy(): void {}
  rescan(): void {}
  clearCacheAndRescan(): void {}
  clearFor(): void {}
  restoreSessionHidden(): number { return 0; }
}

export class ImageInvertEngine extends NoopImageEngine {}
export class ImageFxEngine extends NoopImageEngine {
  gpuMatteAvailable(): boolean { return false; }
  enqueueGpuMatte(): boolean { return false; }
}
export class BgImageEngine extends NoopImageEngine {}
