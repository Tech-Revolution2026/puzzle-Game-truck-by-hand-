// MediaPipe Tasks Vision HandLandmarker wrapper with smooth cursor filtering,
// pinch + fist grab detection with hysteresis, and neon AR skeleton drawing.

const TASKS_VISION_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';
const WASM_PATH =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// MediaPipe 21 hand landmark bone connections
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [5, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [9, 13], [13, 14], [14, 15], [15, 16],// Ring
  [13, 17], [17, 18], [18, 19], [19, 20],// Pinky
  [0, 17],
];

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerCurled(lm, tipIdx, pipIdx, mcpIdx) {
  const wrist = lm[0];
  const dTip = dist2D(lm[tipIdx], wrist);
  const dPip = dist2D(lm[pipIdx], wrist);
  const dMcp = dist2D(lm[mcpIdx], wrist);
  return dTip < dPip * 0.98 || dTip < dMcp * 1.08;
}

/**
 * Rejects obvious false positive detections (eyes, eyebrows, tiny noise blobs)
 * while still reliably accepting real hands that are tilted, pinched, or making a fist.
 */
function isPlausibleHand(lm) {
  if (!lm || lm.length < 21) return false;

  const palmLen = dist2D(lm[0], lm[9]);
  const palmWidth = dist2D(lm[5], lm[17]);

  // Must be a realistic hand size in frame (works near or slightly far from webcam)
  if (palmLen < 0.045 || palmLen > 0.72) return false;
  if (palmWidth < palmLen * 0.24 || palmWidth > palmLen * 1.9) return false;

  // Bounding box check (rejects tiny noise & flat horizontal eye/eyebrow strips)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < 21; i++) {
    const p = lm[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const bw = maxX - minX;
  const bh = maxY - minY;
  if (bw < 0.04 || bh < 0.04) return false;
  const aspect = bw / bh;
  if (aspect < 0.22 || aspect > 3.2) return false;

  // Ensure knuckle span (index-middle-ring-pinky MCP joints) has real hand geometry
  const kSpan = dist2D(lm[5], lm[9]) + dist2D(lm[9], lm[13]) + dist2D(lm[13], lm[17]);
  if (kSpan < palmLen * 0.28) return false;

  // Ensure thumb has plausible span even when pinched/curled
  const thumbLen = dist2D(lm[1], lm[2]) + dist2D(lm[2], lm[3]) + dist2D(lm[3], lm[4]);
  if (thumbLen < palmLen * 0.28 || thumbLen > palmLen * 2.4) return false;

  return true;
}

export class HandTracker {
  constructor(videoEl) {
    this.video = videoEl;
    this.handLandmarker = null;
    this.stream = null;
    this.ready = false;
    this.loading = false;
    this.lastVideoTime = -1;
    this.onStatus = null;

    // Persistent smoothed hand states (up to 2 detected, filtered by handFilter)
    this.handStates = [];
    this.pendingHands = []; // Temporal confirmation buffer to reject eye/face flickers
    this.handFilter = 'right'; // strictly single hand: 'right' | 'left'
    this.isMobile =
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    this.mirrorCamera = true;
    this.lastDetectMs = 0;
    this.lastStatusHint = '';
    this.wrongHandFrames = 0;
    this.delegate = 'GPU';
  }

  setHandFilter(mode) {
    this.handFilter = mode === 'left' ? 'left' : 'right';
    this.handStates = [];
    this.pendingHands = [];
  }

  _emit(state, message) {
    if (this.onStatus) this.onStatus(state, message);
  }

  async init() {
    if (this.ready || this.loading) return this.ready;
    this.loading = true;
    this._emit('loading', 'Kamera açılıyor…');

    try {
      const isSecure =
        window.isSecureContext ||
        location.hostname === 'localhost' ||
        location.hostname === '127.0.0.1';

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!isSecure) {
          throw new Error('INSECURE_CONTEXT');
        }
        throw new Error('Tarayıcı kamera API’sini desteklemiyor.');
      }

      // 1. Capture at crisp 640x480@30fps on BOTH desktop & mobile for huge FPS boost!
      // MediaPipe internally resizes to 224x224 anyway, so 1280x720 only wastes GPU upload bandwidth.
      const videoConstraints = {
        facingMode: 'user',
        width: { ideal: 640, max: 640 },
        height: { ideal: 480, max: 480 },
        frameRate: { ideal: 30, max: 30 },
      };

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
      this.video.srcObject = this.stream;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Kamera zaman aşımı')), 6000);
        this.video.onloadedmetadata = () => {
          clearTimeout(timer);
          this.video.play().then(resolve).catch(resolve);
        };
      });

      this._emit('loading', 'El algılama modeli yükleniyor…');

      // 2. Load MediaPipe Tasks Vision
      const visionModule = await import(TASKS_VISION_URL);
      const { FilesetResolver, HandLandmarker } = visionModule;
      const vision = await FilesetResolver.forVisionTasks(WASM_PATH);

      try {
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_PATH,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 1, // Strictly single hand = 2x faster inference!
          minHandDetectionConfidence: 0.58,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.55,
        });
        this.delegate = 'GPU';
      } catch {
        // CPU fallback if WebGL GPU delegate unavailable
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_PATH,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.58,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.55,
        });
        this.delegate = 'CPU';
      }

      this.ready = true;
      this.loading = false;
      this._emit('ok', this._readyMessage());
      return true;
    } catch (err) {
      this.loading = false;
      this.ready = false;
      const msg =
        err?.message === 'INSECURE_CONTEXT'
          ? 'Telefonda kamera için HTTPS gerekir (dokunmatik aktif)'
          : err?.name === 'NotAllowedError'
            ? 'Kamera izni verilmedi (dokunmatik/fare aktif)'
            : err?.name === 'NotFoundError'
              ? 'Kamera bulunamadı (dokunmatik/fare aktif)'
              : 'El takibi başlatılamadı (dokunmatik/fare aktif)';
      this._emit('err', msg);
      console.warn('[HandTracker]', err);
      return false;
    }
  }

  _readyMessage() {
    if (this.handFilter === 'right') return 'Sağ el takibi aktif — sağ elini göster!';
    if (this.handFilter === 'left') return 'Sol el takibi aktif — sol elini göster!';
    return 'El takibi aktif — elini göster!';
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.ready = false;
    this.handStates = [];
  }

  /**
   * Maps a normalized video landmark (0..1) to mirrored screen pixel coordinates
   * matching CSS `object-fit: cover; transform: scaleX(-1)`.
   */
  _mapPoint(lm, vw, vh, cw, ch) {
    const videoAspect = vw / vh;
    const canvasAspect = cw / ch;
    let drawW = cw;
    let drawH = ch;
    let offsetX = 0;
    let offsetY = 0;

    if (videoAspect > canvasAspect) {
      drawH = ch;
      drawW = ch * videoAspect;
      offsetX = (cw - drawW) / 2;
    } else {
      drawW = cw;
      drawH = cw / videoAspect;
      offsetY = (ch - drawH) / 2;
    }

    // Mirror X because webcam video is mirrored horizontally
    const sx = (this.mirrorCamera ? 1 - lm.x : lm.x) * drawW + offsetX;
    const sy = lm.y * drawH + offsetY;
    return { x: sx, y: sy };
  }

  /**
   * Detects hands and returns smoothed interaction states:
   * [{ id, x, y, prevX, prevY, grabbing, justGrabbed, justReleased, pinchRatio, isFist, landmarksScreen }]
   */
  detect(nowMs, canvasW, canvasH) {
    if (!this.ready || !this.handLandmarker || !this.video || this.video.readyState < 2) {
      return this.handStates;
    }

    // Smooth inference throttle (~30fps on GPU, ~18fps on CPU fallback) while canvas runs at 60fps!
    const minInterval = this.delegate === 'CPU' ? 52 : 33;
    if (nowMs - this.lastDetectMs < minInterval) {
      return this.handStates.map((s) => ({
        ...s,
        justGrabbed: false,
        justReleased: false,
        justThreePinched: false,
        justThreeReleased: false,
      }));
    }

    const vTime = this.video.currentTime;
    if (vTime === this.lastVideoTime) {
      return this.handStates.map((s) => ({
        ...s,
        justGrabbed: false,
        justReleased: false,
        justThreePinched: false,
        justThreeReleased: false,
      }));
    }
    this.lastVideoTime = vTime;
    // Strictly monotonic timestamp required by MediaPipe VIDEO mode
    const safeTs = Math.max(nowMs, this.lastDetectMs + 1);
    this.lastDetectMs = safeTs;

    let result;
    try {
      result = this.handLandmarker.detectForVideo(this.video, safeTs);
    } catch {
      return this.handStates;
    }

    const vw = this.video.videoWidth || 640;
    const vh = this.video.videoHeight || 480;
    const detectedHands = result?.landmarks || [];
    const handednesses = result?.handednesses || [];

    const nextStates = [];
    const nextPending = [];
    const usedPrev = new Set();
    let sawWrongHand = false;

    for (let i = 0; i < detectedHands.length; i++) {
      // Raw un-mirrored <video> pixels are passed to MediaPipe (CSS mirrors only visually).
      // MediaPipe assumes mirrored selfie input, so raw "Left" == user's physical RIGHT hand.
      const handInfo = handednesses[i]?.[0];
      const rawLabel = handInfo?.categoryName || '';
      const handScore = typeof handInfo?.score === 'number' ? handInfo.score : 1;

      if (handScore < 0.55) continue;

      const lm = detectedHands[i];
      if (!isPlausibleHand(lm)) continue;

      const physicalHand =
        rawLabel === 'Left' ? 'right' : rawLabel === 'Right' ? 'left' : 'unknown';

      if (this.handFilter === 'right' && physicalHand === 'left') {
        sawWrongHand = true;
        continue;
      }
      if (this.handFilter === 'left' && physicalHand === 'right') {
        sawWrongHand = true;
        continue;
      }

      const screenLm = lm.map((p) => this._mapPoint(p, vw, vh, canvasW, canvasH));

      // Gesture metrics
      const palmSize = Math.max(dist2D(lm[0], lm[9]), 0.05);
      const dThumbIndex = dist2D(lm[4], lm[8]);
      const dThumbMiddle = dist2D(lm[4], lm[12]);
      const dIndexMiddle = dist2D(lm[8], lm[12]);

      const pinchRatio = dThumbIndex / palmSize;
      const thumbMiddleRatio = dThumbMiddle / palmSize;
      const indexMiddleRatio = dIndexMiddle / palmSize;

      const curledCount =
        (isFingerCurled(lm, 8, 6, 5) ? 1 : 0) +
        (isFingerCurled(lm, 12, 10, 9) ? 1 : 0) +
        (isFingerCurled(lm, 16, 14, 13) ? 1 : 0) +
        (isFingerCurled(lm, 20, 18, 17) ? 1 : 0);
      const isFist = curledCount >= 3;

      // Match to nearest previous hand state early so hysteresis can check prev.threePinch
      const rawPinchMid = {
        x: (screenLm[4].x + screenLm[8].x) * 0.5,
        y: (screenLm[4].y + screenLm[8].y) * 0.5,
      };
      let prev = null;
      let prevIdx = -1;
      let minD = 260;
      for (let j = 0; j < this.handStates.length; j++) {
        if (usedPrev.has(j)) continue;
        const d = Math.hypot(
          rawPinchMid.x - this.handStates[j].x,
          rawPinchMid.y - this.handStates[j].y
        );
        if (d < minD) {
          minD = d;
          prev = this.handStates[j];
          prevIdx = j;
        }
      }
      if (prevIdx >= 0) usedPrev.add(prevIdx);

      // 3-Finger Pinch (Baş + İşaret/Şahadet + Orta parmak birleşince): smooth LEFT/RIGHT slide!
      const wasThreePinch = prev ? Boolean(prev.threePinch) : false;
      let threePinch = wasThreePinch;
      let threeReleaseFrames = prev ? prev.threeReleaseFrames || 0 : 0;
      if (!isFist) {
        if (!wasThreePinch) {
          threePinch =
            pinchRatio < 0.56 && thumbMiddleRatio < 0.65 && indexMiddleRatio < 0.6;
          threeReleaseFrames = 0;
        } else {
          const stillThree =
            pinchRatio < 0.8 && thumbMiddleRatio < 0.88 && indexMiddleRatio < 0.82;
          if (stillThree) {
            threePinch = true;
            threeReleaseFrames = 0;
          } else {
            threeReleaseFrames++;
            // Require 4 consecutive clearly-open frames before leaving 3-finger mode
            threePinch = threeReleaseFrames < 4;
          }
        }
      } else {
        threePinch = false;
        threeReleaseFrames = 0;
      }

      // Cursor point: steady 3-finger centroid for 3-finger slide, palm for fist, index-thumb blend otherwise
      const cursorRaw = threePinch
        ? {
            x: (screenLm[4].x + screenLm[8].x + screenLm[12].x) / 3,
            y: (screenLm[4].y + screenLm[8].y + screenLm[12].y) / 3,
          }
        : isFist
          ? screenLm[9]
          : {
              x: screenLm[8].x * 0.55 + rawPinchMid.x * 0.45,
              y: screenLm[8].y * 0.55 + rawPinchMid.y * 0.45,
            };

      // Temporal confirmation gate: 2 consecutive frames confirms a real hand almost instantly
      // while still filtering out 1-frame eye/shadow flickers!
      if (!prev) {
        const matchPending = this.pendingHands.find(
          (ph) => Math.hypot(cursorRaw.x - ph.x, cursorRaw.y - ph.y) < 240
        );
        const count = matchPending ? matchPending.count + 1 : 1;
        if (count < 2) {
          nextPending.push({ x: cursorRaw.x, y: cursorRaw.y, count });
          continue;
        }
      }

      // Adaptive smoothing: extra calm for slow movements, smooth & jitter-free when moving fast
      let sx = cursorRaw.x;
      let sy = cursorRaw.y;
      if (prev) {
        const moveDist = Math.hypot(cursorRaw.x - prev.x, cursorRaw.y - prev.y);
        // Ignore tiny landmark noise (< 4px) so cursor & piece stay rock steady!
        if (moveDist < 4) {
          sx = prev.x;
          sy = prev.y;
        } else {
          const alpha = threePinch
            ? Math.min(0.72, Math.max(0.18, moveDist / 95))
            : Math.min(0.76, Math.max(0.22, moveDist / 95));
          sx = prev.x + (cursorRaw.x - prev.x) * alpha;
          sy = prev.y + (cursorRaw.y - prev.y) * alpha;
        }
      }

      // Debounced grab hysteresis:
      // - Enters grab crisply when fingers join (pinch/3-finger/fist)
      // - Requires 5 CONSECUTIVE clearly open frames (~160ms) to release (kills grab/drop flicker!)
      const wasGrabbing = prev ? prev.grabbing : false;
      let grabFrames = prev ? prev.grabFrames || 0 : 0;
      let releaseFrames = prev ? prev.releaseFrames || 0 : 0;
      let grabbing = wasGrabbing;

      const rawClosed = threePinch || pinchRatio < 0.48 || isFist;
      const rawClearlyOpen = !threePinch && !isFist && pinchRatio > 0.78;

      if (!wasGrabbing) {
        releaseFrames = 0;
        if (rawClosed) {
          grabFrames++;
          // Tight pinch grabs instantly; borderline pinch waits 2 frames
          if (grabFrames >= 2 || pinchRatio < 0.36 || threePinch) {
            grabbing = true;
          }
        } else {
          grabFrames = 0;
        }
      } else {
        grabFrames = 0;
        if (rawClearlyOpen) {
          releaseFrames++;
          if (releaseFrames >= 5) {
            grabbing = false;
          }
        } else {
          releaseFrames = 0;
        }
      }

      // Detect the early finger-opening transition (BEFORE release completes!)
      // so the game can freeze the piece position & lock the target slot with zero drift.
      const isReleasing =
        grabbing &&
        (releaseFrames > 0 ||
          threeReleaseFrames > 0 ||
          (!isFist && !threePinch && pinchRatio > 0.6));

      const id = prev ? prev.id : `hand_${Math.random().toString(36).slice(2, 7)}`;

      nextStates.push({
        id,
        x: sx,
        y: sy,
        prevX: prev ? prev.x : sx,
        prevY: prev ? prev.y : sy,
        grabbing,
        isReleasing,
        justGrabbed: grabbing && !wasGrabbing,
        justReleased: !grabbing && wasGrabbing,
        threePinch,
        justThreePinched: threePinch && !wasThreePinch,
        justThreeReleased: !threePinch && wasThreePinch,
        grabFrames,
        releaseFrames,
        threeReleaseFrames,
        lostFrames: 0,
        pinchRatio,
        isFist,
        physicalHand,
        landmarksScreen: screenLm,
      });

      // Strictly allow only ONE hand at a time (never both hands)
      break;
    }

    // Brief 4-frame tracking persistence if a confirmed hand blurs out momentarily
    if (nextStates.length === 0 && this.handStates.length > 0) {
      const last = this.handStates[0];
      if ((last.lostFrames || 0) < 4) {
        nextStates.push({
          ...last,
          lostFrames: (last.lostFrames || 0) + 1,
          justGrabbed: false,
          justReleased: false,
          justThreePinched: false,
          justThreeReleased: false,
        });
      }
    }

    // Helpful live status hint if user accidentally shows the opposite hand
    if (nextStates.length === 0 && sawWrongHand) {
      this.wrongHandFrames++;
      if (this.wrongHandFrames >= 4) {
        const hint =
          this.handFilter === 'right'
            ? 'Sol el görünüyor — sağ elini göster (veya Sol El seç)'
            : 'Sağ el görünüyor — sol elini göster (veya Sağ El seç)';
        if (hint !== this.lastStatusHint) {
          this.lastStatusHint = hint;
          this._emit('loading', hint);
        }
      }
    } else if (nextStates.length > 0) {
      this.wrongHandFrames = 0;
      const okMsg =
        this.handFilter === 'right'
          ? 'Sağ el algılandı ✓'
          : 'Sol el algılandı ✓';
      if (okMsg !== this.lastStatusHint) {
        this.lastStatusHint = okMsg;
        this._emit('ok', okMsg);
      }
    } else if (this.wrongHandFrames > 0) {
      this.wrongHandFrames = 0;
      const readyMsg = this._readyMessage();
      if (readyMsg !== this.lastStatusHint) {
        this.lastStatusHint = readyMsg;
        this._emit('ok', readyMsg);
      }
    }

    this.pendingHands = nextPending;
    this.handStates = nextStates;
    return nextStates;
  }

  /**
   * Draws a sleek translucent neon hand skeleton + pinch ring cursor onto canvas.
   */
  drawOverlay(ctx, hands, timeSec) {
    for (const h of hands) {
      const lm = h.landmarksScreen;
      if (!lm || lm.length < 21) continue;

      ctx.save();

      // Subtle bone glow
      ctx.strokeStyle = h.grabbing
        ? 'rgba(251, 191, 36, 0.55)'
        : 'rgba(34, 211, 238, 0.38)';
      ctx.lineWidth = h.grabbing ? 2.6 : 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(lm[a].x, lm[a].y);
        ctx.lineTo(lm[b].x, lm[b].y);
      }
      ctx.stroke();

      // Landmark joints
      for (let i = 0; i < lm.length; i++) {
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip
          ? h.grabbing
            ? 'rgba(253, 224, 71, 0.95)'
            : 'rgba(103, 232, 249, 0.9)'
          : 'rgba(255, 255, 255, 0.45)';
        ctx.beginPath();
        ctx.arc(lm[i].x, lm[i].y, isTip ? 4.2 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }

      // Highlight 3-finger pinch triangle (Thumb 4 + Index 8 + Middle 12) when sliding left/right!
      // Zero shadowBlur = instant 60fps glow!
      if (h.threePinch) {
        ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
        ctx.strokeStyle = '#6ee7b7';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(lm[4].x, lm[4].y);
        ctx.lineTo(lm[8].x, lm[8].y);
        ctx.lineTo(lm[12].x, lm[12].y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Main glowing hand cursor ring (layered alpha ring instead of expensive shadowBlur!)
      const pulse = 1 + Math.sin(timeSec * 8) * 0.08;
      const baseR = h.threePinch
        ? 22 * pulse
        : h.grabbing
          ? 17 * pulse
          : 24 + Math.max(0, Math.min(1, h.pinchRatio - 0.3)) * 12;

      const cursorColor = h.threePinch ? '#34d399' : h.grabbing ? '#fbbf24' : '#22d3ee';
      const outerGlow = h.threePinch
        ? 'rgba(52, 211, 153, 0.28)'
        : h.grabbing
          ? 'rgba(251, 191, 36, 0.28)'
          : 'rgba(34, 211, 238, 0.24)';

      ctx.strokeStyle = outerGlow;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(h.x, h.y, baseR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = cursorColor;
      ctx.lineWidth = h.grabbing ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.arc(h.x, h.y, baseR, 0, Math.PI * 2);
      ctx.stroke();

      // Left / Right slide chevrons during 3-finger pinch!
      if (h.threePinch) {
        ctx.font = '900 15px system-ui, sans-serif';
        ctx.fillStyle = '#a7f3d0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('◀', h.x - baseR - 14, h.y);
        ctx.fillText('▶', h.x + baseR + 14, h.y);
      }

      // Inner dot
      ctx.fillStyle = h.threePinch ? '#d1fae5' : h.grabbing ? '#fef08a' : '#e0f2fe';
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.grabbing ? 6.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Short Turkish gesture tag next to hand
      ctx.font = '700 11px Outfit, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = h.threePinch
        ? '#6ee7b7'
        : h.grabbing
          ? '#fde68a'
          : 'rgba(224, 242, 254, 0.9)';
      const handTag =
        h.physicalHand === 'right' ? 'SAĞ EL' : h.physicalHand === 'left' ? 'SOL EL' : 'EL';
      ctx.fillText(
        h.threePinch
          ? `${handTag} • 3 PARMAK KAYDIR`
          : h.grabbing
            ? `${handTag} • ${h.isFist ? 'TUTULDU (YUMRUK)' : 'TUTULDU'}`
            : `${handTag} • 3 PARMAK / KISTIR`,
        h.x,
        h.y + baseR + 18
      );

      ctx.restore();
    }
  }
}
