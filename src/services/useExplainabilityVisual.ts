import { useEffect, useState } from 'react';
import { loadExplainabilityVisual, ExplainabilityVisual } from './explainabilityCache';

export function useExplainabilityVisual(
  screeningId: string | undefined,
  imageToken: string | undefined,
  targetClass: number | null | undefined
): ExplainabilityVisual | null {
  const requestedKey = screeningId && imageToken && targetClass !== null && targetClass !== undefined
    ? `${screeningId}:${imageToken}:${targetClass}`
    : '';
  const [loaded, setLoaded] = useState<{ key: string; visual: ExplainabilityVisual | null }>({
    key: '',
    visual: null
  });

  useEffect(() => {
    let current = true;
    if (!requestedKey || !screeningId || !imageToken || targetClass === null || targetClass === undefined) {
      return () => { current = false; };
    }

    void loadExplainabilityVisual(screeningId, imageToken, targetClass).then((loaded) => {
      if (current) setLoaded({ key: requestedKey, visual: loaded });
    });
    return () => { current = false; };
  }, [screeningId, imageToken, targetClass, requestedKey]);

  return loaded.key === requestedKey ? loaded.visual : null;
}
