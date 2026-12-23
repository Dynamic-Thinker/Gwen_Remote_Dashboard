import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

type RefreshButtonProps = {
  onRefresh: () => Promise<unknown> | void;
  title?: string;
};

export function RefreshButton({ onRefresh, title = 'Refresh status' }: RefreshButtonProps) {
  const [rotation, setRotation] = useState(0);
  const [decelerating, setDecelerating] = useState(false);
  const refreshingRef = useRef(false);
  const intervalRef = useRef<number | null>(null);
  const finishTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (intervalRef.current !== null) window.clearInterval(intervalRef.current);
    if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
  }, []);

  async function handleClick() {
    if (refreshingRef.current) return;
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }

    refreshingRef.current = true;
    setDecelerating(false);
    setRotation(r => r + 360);

    intervalRef.current = window.setInterval(() => {
      if (refreshingRef.current) {
        setRotation(r => r + 360);
      }
    }, 550);

    try {
      await onRefresh();
    } finally {
      refreshingRef.current = false;
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      setDecelerating(true);
      finishTimerRef.current = window.setTimeout(() => {
        setDecelerating(false);
      }, 650);
    }
  }

  return (
    <button className="icon-button" onClick={() => void handleClick()} title={title} aria-label={title}>
      <RefreshCw
        size={17}
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: decelerating
            ? 'transform 650ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'transform 550ms linear',
        }}
      />
    </button>
  );
}
