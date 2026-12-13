"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { createParticleScene } from "./landing-particle-scene";

type Props = {
  className: string;
  interactionRef: RefObject<HTMLDivElement | null>;
  reducedMotion: boolean;
  launching: boolean;
};

export default function LandingMotion({ className, interactionRef, reducedMotion, launching }: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof createParticleScene> | null>(null);

  useLayoutEffect(() => {
    if (!surface.current || !interactionRef.current) return;
    const current = createParticleScene(surface.current, interactionRef.current);
    scene.current = current;
    return () => {
      current.dispose();
      scene.current = null;
    };
  }, [interactionRef]);

  useLayoutEffect(() => {
    scene.current?.sync(reducedMotion, launching);
  }, [reducedMotion, launching]);

  return <div className={className} ref={surface} aria-hidden="true" />;
}
