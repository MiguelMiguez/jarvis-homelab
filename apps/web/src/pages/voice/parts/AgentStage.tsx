import { useState } from 'react';
import type { AgentAnimationConfig, AgentAnimationState } from '../agentAnimations';

interface AgentStageProps {
  state: AgentAnimationState;
  config: AgentAnimationConfig;
}

/**
 * Full-stage background layer for the voice conversation screen (`/voice`).
 * Renders the configured local animation asset (video or image) when provided in
 * `agentAnimations.ts`, otherwise falls back to a calm ambient CSS animated orb.
 */
export const AgentStage = ({ state, config }: AgentStageProps) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const asset = config.asset && config.asset.src !== failedSrc ? config.asset : null;

  return (
    <div className="voice-stage" data-state={state} aria-hidden="true">
      {asset?.kind === 'video' && (
        <video
          key={asset.src}
          className="voice-stage__media"
          src={asset.src}
          poster={asset.poster}
          autoPlay
          loop={asset.loop ?? true}
          muted
          playsInline
          onError={() => setFailedSrc(asset.src)}
        />
      )}
      {asset?.kind === 'image' && (
        <img
          key={asset.src}
          className="voice-stage__media"
          src={asset.src}
          alt={asset.alt}
          onError={() => setFailedSrc(asset.src)}
        />
      )}
      {!asset && (
        <div className="voice-stage__orb-scene">
          <div className="voice-stage__aura" />
          <div className="voice-stage__ring voice-stage__ring--outer" />
          <div className="voice-stage__ring voice-stage__ring--inner" />
          <div className="voice-stage__core" />
        </div>
      )}
      <div className="voice-stage__vignette" />
    </div>
  );
};
