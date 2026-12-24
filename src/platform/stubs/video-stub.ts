// Compile-time dead-code elimination stub for video-only engines in `image` variant builds.
class NoopEngine {
  start(): void {}
  stop(): void {}
  destroy(): void {}
  rescan(): void {}
  clearCacheAndRescan(): void {}
}

export class VideoProbeManager extends NoopEngine {
  getVideos(): HTMLVideoElement[] { return []; }
}

export class LuminanceDetector extends NoopEngine {}

export const timelineLearner = {
  reload(): void {},
  lookup(): null { return null; },
  record(): void {},
  clear(): void {},
};

export class HILStateMachine extends NoopEngine {
  onUserToggleInvert(): void {}
  refreshFilter(): void {}
}

export class VideoFxEngine extends NoopEngine {
  available = false;
  unavailableReason = 'variant-image-only';
}

export class VideoPrefetchScanner extends NoopEngine {}

export function mediaDominanceActive(): boolean {
  return false;
}
