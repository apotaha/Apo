import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  getAssistantLiveSnapshot,
  subscribeAssistantLiveSnapshot,
  type AssistantLiveSnapshot,
} from '../../services/assistantLiveBridge';

interface SpeechOverlayGeometry {
  x: number;
  y: number;
  fontSize: number;
}

const STORAGE_KEY = 'madar_live_speech_overlay_v2';
const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 60;
const DEFAULT_FONT_SIZE = 22;

function clampGeometry(raw: SpeechOverlayGeometry): SpeechOverlayGeometry {
  if (typeof window === 'undefined') return raw;
  const maxX = Math.max(16, window.innerWidth - 72);
  const maxY = Math.max(64, window.innerHeight - 56);
  return {
    x: Math.min(Math.max(Math.round(raw.x), 8), maxX),
    y: Math.min(Math.max(Math.round(raw.y), 54), maxY),
    fontSize: Math.min(Math.max(Math.round(raw.fontSize), MIN_FONT_SIZE), MAX_FONT_SIZE),
  };
}

function loadInitialGeometry(): SpeechOverlayGeometry {
  const fallback: SpeechOverlayGeometry = {
    x: typeof window !== 'undefined' ? Math.max(24, Math.round(window.innerWidth * 0.5)) : 180,
    y: typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.72) : 480,
    fontSize: DEFAULT_FONT_SIZE,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SpeechOverlayGeometry>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.fontSize === 'number'
    ) {
      return clampGeometry({
        x: parsed.x,
        y: parsed.y,
        fontSize: parsed.fontSize,
      });
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export function triggerSpeechOverlayPreviewToggle(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('madar-speech-overlay-toggle-preview'));
}

export function FloatingLiveSpeechOverlay() {
  const [liveState, setLiveState] = useState<AssistantLiveSnapshot>(() =>
    getAssistantLiveSnapshot()
  );
  const [geometry, setGeometry] = useState<SpeechOverlayGeometry>(() => loadInitialGeometry());
  const [recentFinalSpeech, setRecentFinalSpeech] = useState('');
  const [dismissedForText, setDismissedForText] = useState(false);
  const [previewPinned, setPreviewPinned] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;

  const hideControlsTimerRef = useRef<number | null>(null);
  const recentClearTimerRef = useRef<number | null>(null);

  const dragSessionRef = useRef<{
    mode: 'idle' | 'move' | 'scale';
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    originFontSize: number;
  }>({
    mode: 'idle',
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    originFontSize: DEFAULT_FONT_SIZE,
  });

  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    originFontSize: number;
  }>({
    active: false,
    startDist: 0,
    originFontSize: DEFAULT_FONT_SIZE,
  });

  useEffect(() => {
    return subscribeAssistantLiveSnapshot(setLiveState);
  }, []);

  useEffect(() => {
    if (liveState.interimTranscript) {
      setDismissedForText(false);
    }
  }, [liveState.interimTranscript]);

  useEffect(() => {
    if (!liveState.lastTranscript) return;
    setDismissedForText(false);
    setRecentFinalSpeech(liveState.lastTranscript);
    if (recentClearTimerRef.current !== null) {
      window.clearTimeout(recentClearTimerRef.current);
    }
    recentClearTimerRef.current = window.setTimeout(() => {
      setRecentFinalSpeech('');
    }, 18000);
    return () => {
      if (recentClearTimerRef.current !== null) {
        window.clearTimeout(recentClearTimerRef.current);
      }
    };
  }, [liveState.lastTranscript]);

  useEffect(() => {
    if (liveState.micMuted) {
      setRecentFinalSpeech('');
    }
  }, [liveState.micMuted]);

  useEffect(() => {
    const onPreviewToggle = () => {
      setDismissedForText(false);
      setPreviewPinned((prev) => !prev);
      setControlsVisible(true);
    };
    window.addEventListener('madar-speech-overlay-toggle-preview', onPreviewToggle);
    return () => {
      window.removeEventListener('madar-speech-overlay-toggle-preview', onPreviewToggle);
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(geometry));
    } catch {
      // ignore storage errors
    }
  }, [geometry]);

  useEffect(() => {
    const onResize = () => setGeometry((prev) => clampGeometry(prev));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const bumpControlsVisibility = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 2400);
  }, []);

  const handleTextPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-speech-action="true"]')) return;

    bumpControlsVisibility();
    const cur = geometryRef.current;
    dragSessionRef.current = {
      mode: 'move',
      startX: e.clientX,
      startY: e.clientY,
      originX: cur.x,
      originY: cur.y,
      originFontSize: cur.fontSize,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleTextPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pinchRef.current.active) return;
    const sess = dragSessionRef.current;
    if (sess.mode !== 'move') return;
    const dx = e.clientX - sess.startX;
    const dy = e.clientY - sess.startY;
    setGeometry((prev) =>
      clampGeometry({
        ...prev,
        x: sess.originX + dx,
        y: sess.originY + dy,
      })
    );
  };

  const handleTextPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragSessionRef.current.mode === 'move') {
      dragSessionRef.current.mode = 'idle';
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const handleScalePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    bumpControlsVisibility();
    setIsResizing(true);
    const cur = geometryRef.current;
    dragSessionRef.current = {
      mode: 'scale',
      startX: e.clientX,
      startY: e.clientY,
      originX: cur.x,
      originY: cur.y,
      originFontSize: cur.fontSize,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleScalePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const sess = dragSessionRef.current;
    if (sess.mode !== 'scale') return;
    e.stopPropagation();
    bumpControlsVisibility();
    // Smart scaling: dragging outward (left or down) enlarges font smoothly; inward shrinks
    const dx = sess.startX - e.clientX;
    const dy = e.clientY - sess.startY;
    const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
    const nextSize = sess.originFontSize + Math.round(delta * 0.28);
    setGeometry((prev) =>
      clampGeometry({
        ...prev,
        fontSize: nextSize,
      })
    );
  };

  const handleScalePointerEnd = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragSessionRef.current.mode === 'scale') {
      dragSessionRef.current.mode = 'idle';
      setIsResizing(false);
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      dragSessionRef.current.mode = 'idle';
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        active: true,
        startDist: Math.hypot(dx, dy) || 1,
        originFontSize: geometryRef.current.fontSize,
      };
      setIsResizing(true);
      bumpControlsVisibility();
    }
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (pinchRef.current.active && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const currentDist = Math.hypot(dx, dy);
      const scaleFactor = currentDist / pinchRef.current.startDist;
      const nextSize = Math.round(pinchRef.current.originFontSize * scaleFactor);
      setGeometry((prev) =>
        clampGeometry({
          ...prev,
          fontSize: nextSize,
        })
      );
      bumpControlsVisibility();
    }
  };

  const handleTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2 && pinchRef.current.active) {
      pinchRef.current.active = false;
      setIsResizing(false);
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    const step = e.deltaY < 0 ? 2 : -2;
    setGeometry((prev) =>
      clampGeometry({
        ...prev,
        fontSize: prev.fontSize + step,
      })
    );
    bumpControlsVisibility();
  };

  const spokenText = (liveState.interimTranscript || recentFinalSpeech || '').trim();
  const displayText =
    spokenText ||
    (previewPinned
      ? 'الكلام المباشر يظهر هنا — اسحب للنقل أو اسحب الزاوية لتكبير وتصغير الخط'
      : '');

  if (!displayText || dismissedForText) {
    return null;
  }

  const node = (
    <div
      dir="rtl"
      data-live-speech-overlay="true"
      aria-live="polite"
      style={{
        position: 'fixed',
        left: `${geometry.x}px`,
        top: `${geometry.y}px`,
        transform: 'translate(-50%, -50%)',
        zIndex: 9999,
        maxWidth: 'min(92vw, 760px)',
      }}
      onPointerEnter={bumpControlsVisibility}
      onPointerDown={handleTextPointerDown}
      onPointerMove={handleTextPointerMove}
      onPointerUp={handleTextPointerEnd}
      onPointerCancel={handleTextPointerEnd}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onWheel={handleWheel}
      onDoubleClick={() => {
        setDismissedForText(true);
        setPreviewPinned(false);
      }}
      className="pointer-events-auto cursor-grab active:cursor-grabbing select-none touch-none bg-transparent border-0 shadow-none"
    >
      <p
        style={{
          fontSize: `${geometry.fontSize}px`,
          lineHeight: 1.38,
        }}
        className="font-sans font-extrabold text-center break-words madar-speech-blue-yellow-text bg-transparent border-0 p-1"
      >
        {displayText}
      </p>

      {/* Ultra-minimal floating smart resize dot & dismiss trigger: visible ONLY while interacting */}
      <div
        className={`flex items-center justify-center gap-2 mt-0.5 transition-opacity duration-200 ${
          controlsVisible || isResizing ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <button
          type="button"
          data-plain-btn="true"
          data-speech-action="true"
          onPointerDown={handleScalePointerDown}
          onPointerMove={handleScalePointerMove}
          onPointerUp={handleScalePointerEnd}
          onPointerCancel={handleScalePointerEnd}
          title="اسحب لتكبير أو تصغير الخط بذكاء"
          aria-label="اسحب لتكبير أو تصغير حجم الخط"
          className="cursor-ns-resize touch-none bg-transparent px-1.5 py-0.5 text-[11px] font-extrabold text-yellow-300 drop-shadow-[0_1px_3px_rgba(2,6,23,0.95)]"
        >
          ⇵ {geometry.fontSize}px
        </button>
        <button
          type="button"
          data-plain-btn="true"
          data-speech-action="true"
          onClick={(e) => {
            e.stopPropagation();
            setDismissedForText(true);
            setPreviewPinned(false);
          }}
          title="إخفاء النص مؤقتاً"
          aria-label="إخفاء النص الحالي"
          className="bg-transparent px-1.5 py-0.5 text-[11px] font-extrabold text-sky-300 drop-shadow-[0_1px_3px_rgba(2,6,23,0.95)]"
        >
          ✕
        </button>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(node, document.body);
  }
  return node;
}
