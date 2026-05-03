import { ref } from 'vue';
import type { Point } from '../stores/measureStore';
const cv = ref<any>(null);
const ready = ref(false);
const loading = ref(false);
let loadPromise: Promise<void> | null = null;

export function useOpenCV() {

  async function loadOpenCV(): Promise<void> {
    if (ready.value) return;
    if (loadPromise) return loadPromise;

    loading.value = true;
    loadPromise = (async () => {
      try {
        if (typeof window === 'undefined') {
          throw new Error('window is not defined');
        }

        if (!(window as any).cv) {
          await new Promise<void>((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/opencv.js';
            script.async = true;
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('Failed to load OpenCV.js'));
            document.head.appendChild(script);
          });
        }

        cv.value = (window as any).cv;
        await new Promise<void>((resolve) => {
          if (cv.value?.Mat) {
            resolve();
          } else {
            const checkReady = setInterval(() => {
              if ((window as any).cv?.Mat) {
                clearInterval(checkReady);
                cv.value = (window as any).cv;
                resolve();
              }
            }, 100);
          }
        });

        ready.value = true;
      } catch (error) {
        console.error('Failed to load OpenCV:', error);
        throw error;
      } finally {
        loading.value = false;
      }
    })();

    return loadPromise;
  }


  // ---------------------------------------------------------------------------
  // Helper: extract a quad (4 Point[]) from a contour using iterative epsilon
  // Returns null if no valid 4-corner poly found in epsilon range.
  // ---------------------------------------------------------------------------
  function contourToQuad(
    cvLib: any,
    contour: any,
    imgArea: number,
    minAreaRatio = 0.05,
    maxAreaRatio = 0.98
  ): Point[] | null {
    const peri = cvLib.arcLength(contour, true);
    if (peri < 20) return null;

    // Try a range of epsilon values from tight → loose
    const epsilons = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.10, 0.12, 0.15];
    for (const epsFactor of epsilons) {
      const approx = new cvLib.Mat();
      cvLib.approxPolyDP(contour, approx, epsFactor * peri, true);

      if (approx.rows === 4 && cvLib.isContourConvex(approx)) {
        const area = cvLib.contourArea(approx);
        const ratio = area / imgArea;
        if (ratio >= minAreaRatio && ratio <= maxAreaRatio) {
          const pts: Point[] = [];
          const data = approx.data32S;
          for (let i = 0; i < 4; i++) pts.push({ x: data[i * 2], y: data[i * 2 + 1] });
          approx.delete();
          return pts;
        }
      }
      approx.delete();
    }
    return null;
  }


  // ---------------------------------------------------------------------------
  // Paper detection: Color / luminance isolation
  //   White/off-white paper against a wood background → threshold on HSV Value
  //   (paper is bright, wood is darker/more saturated).
  // Returns a binary mask (CV_8UC1).
  // ---------------------------------------------------------------------------
  function buildLuminanceMask(cvLib: any, img: any): any {
    const hsv = new cvLib.Mat();
    cvLib.cvtColor(img, hsv, cvLib.COLOR_RGBA2RGB, 0);
    const hsvColor = new cvLib.Mat();
    cvLib.cvtColor(hsv, hsvColor, cvLib.COLOR_RGB2HSV, 0);
    hsv.delete();

    // Split into H, S, V channels
    const channels = new cvLib.MatVector();
    cvLib.split(hsvColor, channels);
    hsvColor.delete();

    const vChannel = channels.get(2); // Value channel (brightness)
    const sChannel = channels.get(1); // Saturation channel

    // Paper: moderately bright V, low-ish S (not richly coloured)
    // Wood:  lower V, higher S
    const brightMask = new cvLib.Mat();
    const lowSatMask = new cvLib.Mat();

    cvLib.threshold(vChannel, brightMask, 130, 255, cvLib.THRESH_BINARY);
    cvLib.threshold(sChannel, lowSatMask, 80, 255, cvLib.THRESH_BINARY_INV);

    // Combine: bright AND low-saturation
    const mask = new cvLib.Mat();
    cvLib.bitwise_and(brightMask, lowSatMask, mask);

    vChannel.delete();
    sChannel.delete();
    channels.delete();
    brightMask.delete();
    lowSatMask.delete();

    return mask;
  }

  // ---------------------------------------------------------------------------
  // Lens distortion helpers
  // ---------------------------------------------------------------------------

  /**
   * Iteratively undistort a single pixel using the Brown–Conrady radial model
   * (k1 only).  Converges in ~8 iterations for |k1| < 1.
   */
  function undistortPt(
    x: number, y: number,
    cx: number, cy: number, f: number,
    k1: number
  ): Point {
    let xn = (x - cx) / f;
    let yn = (y - cy) / f;
    for (let i = 0; i < 8; i++) {
      const r2 = xn * xn + yn * yn;
      const d = 1 + k1 * r2;
      xn = ((x - cx) / f) / d;
      yn = ((y - cy) / f) / d;
    }
    return { x: cx + xn * f, y: cy + yn * f };
  }

  /**
   * Apply a 3×3 perspective homography (row-major, 9 values) to a pixel.
   * Used in pure-JS inner loops where OpenCV Mat ops would be too slow.
   */
  function applyHomography(H: number[], x: number, y: number): Point {
    const w = H[6] * x + H[7] * y + H[8];
    if (Math.abs(w) < 1e-10) return { x: 0, y: 0 };
    return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
  }

  /** Perpendicular distance from point p to the infinite line through a and b. */
  function ptLineDist(p: Point, a: Point, b: Point): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-6) return 0;
    return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
  }

  /** Max perpendicular deviation of an array of points from the segment a→b. */
  function edgeSag(pts: Point[], a: Point, b: Point): number {
    return pts.reduce((max, p) => Math.max(max, ptLineDist(p, a, b)), 0);
  }

  /**
   * Given raw contour points and 4 sorted corner points, assign each contour
   * point to the nearest edge and return 4 arrays of interior edge points
   * (excluding the corners themselves).
   */
  function assignToEdges(contourPts: Point[], corners: Point[]): Point[][] {
    const edges: Point[][] = [[], [], [], []];
    for (const p of contourPts) {
      let bestEdge = 0;
      let bestDist = Infinity;
      for (let e = 0; e < 4; e++) {
        const a = corners[e];
        const b = corners[(e + 1) % 4];
        const d = ptLineDist(p, a, b);
        if (d < bestDist) { bestDist = d; bestEdge = e; }
      }
      edges[bestEdge].push(p);
    }
    return edges;
  }

  // ---------------------------------------------------------------------------
  // Public: calibrate lens distortion from a single photo of flat paper
  // ---------------------------------------------------------------------------
  /**
   * Estimates the primary radial distortion coefficient k1 by finding the
   * value that makes the detected paper edges as straight as possible.
   *
   * Positive k1 → barrel distortion (edges bow outward).
   * Negative k1 → pincushion (edges bow inward).
   *
   * Returns k1 and the per-edge sag values (px) for diagnostics.
   * Typical phone cameras: k1 ∈ [-0.3, 0.3].
   */
  function calibrateLensFromPaper(
    imageElement: HTMLImageElement
  ): { k1: number } {
    if (!cv.value || !ready.value) throw new Error('OpenCV not ready');
    const cvLib = cv.value;

    const img = cvLib.imread(imageElement);
    const W = img.cols;
    const H = img.rows;
    const area = W * H;
    // Focal-length estimate: works well for typical ~60–90° FOV cameras.
    const f = Math.max(W, H);
    const cx = W / 2;
    const cy = H / 2;

    // ── 1. Build color mask and find the full paper contour ──────────────────
    const mask = buildLuminanceMask(cvLib, img);
    const kernelClose = cvLib.Mat.ones(25, 25, cvLib.CV_8U);
    const cleaned = new cvLib.Mat();
    cvLib.morphologyEx(mask, cleaned, cvLib.MORPH_CLOSE, kernelClose);
    kernelClose.delete();
    mask.delete();

    const contours = new cvLib.MatVector();
    const hierarchy = new cvLib.Mat();
    // CHAIN_APPROX_NONE preserves every contour point — needed for sag measurement
    cvLib.findContours(cleaned, contours, hierarchy, cvLib.RETR_EXTERNAL, cvLib.CHAIN_APPROX_NONE);
    cleaned.delete();
    hierarchy.delete();

    // Pick the largest contour
    let bestContour: any = null;
    let bestArea = 0;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const a = cvLib.contourArea(c);
      if (a > bestArea && a / area > 0.03) {
        bestArea = a;
        if (bestContour) bestContour.delete();
        bestContour = c.clone();
      }
      c.delete();
    }
    contours.delete();

    if (!bestContour) {
      img.delete();
      return { k1: 0 };
    }

    // ── 2. Get the 4 corner quad from the full contour ───────────────────────
    const corners4 = contourToQuad(cvLib, bestContour, area, 0.03);
    if (!corners4 || corners4.length !== 4) {
      bestContour.delete();
      img.delete();
      return { k1: 0 };
    }
    const sortedCorners = sortCorners(corners4);

    // ── 3. Extract all contour points ────────────────────────────────────────
    const rawData = bestContour.data32S;
    const contourPts: Point[] = [];
    for (let i = 0; i < bestContour.rows; i++) {
      contourPts.push({ x: rawData[i * 2], y: rawData[i * 2 + 1] });
    }
    bestContour.delete();

    // ── 4. Assign points to edges ────────────────────────────────────────────
    // Subsample to every 5th point — dramatically reduces binary-search cost
    // (1000-pt contour → 200 pts, 40-iteration search goes from ~7s to ~1s)
    // while keeping more than enough points for accurate sag measurement.
    const sampledPts = contourPts.filter((_, i) => i % 5 === 0);
    const edgePoints = assignToEdges(sampledPts, sortedCorners);

    // ── 4b. Build de-skewing homography (quad → canonical rectangle) ─────────
    // This eliminates perspective distortion from the sag measurement so that
    // off-axis photos don't corrupt the k1 estimate.
    //
    // Canonical size = average of opposite edge-pair lengths (preserves aspect).
    const eTop = Math.hypot(sortedCorners[1].x - sortedCorners[0].x, sortedCorners[1].y - sortedCorners[0].y);
    const eBottom = Math.hypot(sortedCorners[2].x - sortedCorners[3].x, sortedCorners[2].y - sortedCorners[3].y);
    const eLeft = Math.hypot(sortedCorners[3].x - sortedCorners[0].x, sortedCorners[3].y - sortedCorners[0].y);
    const eRight = Math.hypot(sortedCorners[2].x - sortedCorners[1].x, sortedCorners[2].y - sortedCorners[1].y);
    const cW = (eTop + eBottom) / 2;
    const cH = (eLeft + eRight) / 2;

    const srcPts = cvLib.matFromArray(4, 1, cvLib.CV_32FC2, [
      sortedCorners[0].x, sortedCorners[0].y,
      sortedCorners[1].x, sortedCorners[1].y,
      sortedCorners[2].x, sortedCorners[2].y,
      sortedCorners[3].x, sortedCorners[3].y,
    ]);
    const dstPts = cvLib.matFromArray(4, 1, cvLib.CV_32FC2, [0, 0, cW, 0, cW, cH, 0, cH]);
    const Hmat = cvLib.getPerspectiveTransform(srcPts, dstPts);
    // getPerspectiveTransform returns CV_64F in OpenCV; convert to CV_32F so
    // data32F gives 9 reliable floats instead of 18 half-garbage values.
    const Hf32 = new cvLib.Mat();
    Hmat.convertTo(Hf32, cvLib.CV_32F);
    const Hdata: number[] = Array.from(Hf32.data32F as Float32Array);
    Hf32.delete();
    srcPts.delete(); dstPts.delete(); Hmat.delete();

    // Basic sanity check: bottom-right of a valid H should be ≈1
    const hValid = Hdata.length === 9 && Math.abs(Hdata[8]) > 0.01 && isFinite(Hdata[0]);
    if (!hValid) {
      console.warn('[calibrateLens] Homography sanity check failed — skipping perspective correction');
    }

    // ── 5. Perspective-aware sag scorer ─────────────────────────────────────
    // For each candidate k1:
    //   1. Undistort every edge pixel in original-image coords
    //   2. Project through H into canonical (flat-rectangle) space
    //   3. Measure perpendicular deviation from the ideal straight edge
    // This decouples lens distortion from perspective, making k1 accurate
    // even for strongly off-axis photos.
    function sagWithPerspective(k1: number): number {
      let total = 0;
      for (let e = 0; e < 4; e++) {
        const ca = sortedCorners[e];
        const cb = sortedCorners[(e + 1) % 4];
        const ua = undistortPt(ca.x, ca.y, cx, cy, f, k1);
        const ub = undistortPt(cb.x, cb.y, cx, cy, f, k1);
        if (hValid) {
          const ha = applyHomography(Hdata, ua.x, ua.y);
          const hb = applyHomography(Hdata, ub.x, ub.y);
          const hPts = edgePoints[e].map(p => {
            const u = undistortPt(p.x, p.y, cx, cy, f, k1);
            return applyHomography(Hdata, u.x, u.y);
          });
          total += edgeSag(hPts, ha, hb);
        } else {
          // Fallback: measure sag in original image space (no perspective correction)
          const undistPts = edgePoints[e].map(p => undistortPt(p.x, p.y, cx, cy, f, k1));
          total += edgeSag(undistPts, ua, ub);
        }
      }
      return total;
    }

    const sagBefore = sagWithPerspective(0);

    // ── 6. Binary-search k1 over barrel and pincushion ranges ───────────────
    function binarySearch(lo: number, hi: number): number {
      for (let iter = 0; iter < 40; iter++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        if (sagWithPerspective(m1) < sagWithPerspective(m2)) {
          hi = m2;
        } else {
          lo = m1;
        }
      }
      return (lo + hi) / 2;
    }

    const k1Barrel = binarySearch(0, 0.8);
    const k1Pinch = binarySearch(-0.8, 0);
    const sagBarrel = sagWithPerspective(k1Barrel);
    const sagPinch = sagWithPerspective(k1Pinch);
    const k1Best = sagBarrel < sagPinch ? k1Barrel : k1Pinch;
    const sagAfter = Math.min(sagBarrel, sagPinch);

    img.delete();
    return { k1: k1Best };
  }

  function sortCorners(points: Point[]): Point[] {
    // Sort into [top-left, top-right, bottom-right, bottom-left] order
    // First sort by Y (top vs bottom), then by X within each pair.
    const sorted = [...points].sort((a, b) => a.y - b.y);
    const top = sorted.slice(0, 2).sort((a, b) => a.x - b.x);    // [TL, TR]
    const bottom = sorted.slice(2, 4).sort((a, b) => a.x - b.x); // [BL, BR]
    return [top[0], top[1], bottom[1], bottom[0]]; // TL, TR, BR, BL
  }


  /**
   * Applies perspective correction to the ENTIRE image (same output size as input).
   * The paper is placed centred in the output with a small margin so the
   * background (wood, table, etc.) remains visible around it — just viewed
   * from a corrected angle.
   */
  function applyPerspectiveCorrectionFull(
    imageElement: HTMLImageElement,
    corners: Point[],   // [TL, TR, BR, BL] in image-pixel space
    margin = 0.08,      // fraction of image to leave as padding around paper
    paperWidthMm = 210,
    paperHeightMm = 297,
    k1 = 0              // Radial distortion k1
  ): { imageData: ImageData, matrix: number[], invMatrix: number[], pxPerMm: number } {
    if (!cv.value || !ready.value) throw new Error('OpenCV not ready');
    const cvLib = cv.value;

    // 1. Prepare Source Image
    let src = cvLib.imread(imageElement);
    const W = src.cols;
    const H = src.rows;
    const f = Math.max(W, H);
    const cx = W / 2;
    const cy = H / 2;

    // 2. STAGE 1: Lens Undistortion
    // If k1 is provided, we undistort the image AND the corners first
    let activeCorners = [...corners];
    if (k1 !== 0) {
      // Undistort the corners
      activeCorners = corners.map(p => undistortPt(p.x, p.y, cx, cy, f, k1));

      // Undistort the image
      const dstUndistort = new cvLib.Mat();
      const camMat = cvLib.matFromArray(3, 3, cvLib.CV_64F, [f, 0, cx, 0, f, cy, 0, 0, 1]);
      const distCoeffs = cvLib.matFromArray(1, 4, cvLib.CV_64F, [k1, 0, 0, 0]);
      cvLib.undistort(src, dstUndistort, camMat, distCoeffs);
      src.delete();
      src = dstUndistort;
      camMat.delete();
      distCoeffs.delete();
    }

    // 3. STAGE 2: Perspective Calculation
    // Estimate paper pixel dimensions from average opposite-edge lengths (on undistorted corners)
    const pW = (
      Math.hypot(activeCorners[1].x - activeCorners[0].x, activeCorners[1].y - activeCorners[0].y) +
      Math.hypot(activeCorners[2].x - activeCorners[3].x, activeCorners[2].y - activeCorners[3].y)
    ) / 2;
    const pH = (
      Math.hypot(activeCorners[3].x - activeCorners[0].x, activeCorners[3].y - activeCorners[0].y) +
      Math.hypot(activeCorners[2].x - activeCorners[1].x, activeCorners[2].y - activeCorners[1].y)
    ) / 2;

    // Decide orientation
    const isLandscape = pW > pH;
    const realW = isLandscape ? Math.max(paperWidthMm, paperHeightMm) : Math.min(paperWidthMm, paperHeightMm);
    const realH = isLandscape ? Math.min(paperWidthMm, paperHeightMm) : Math.max(paperWidthMm, paperHeightMm);

    // Isotropic target: force output paper rectangle to real paper aspect ratio
    // so one px/mm value is valid for both axes.
    const targetAspect = realW / realH;
    const availableW = W * (1 - 2 * margin);
    const availableH = H * (1 - 2 * margin);

    let outPW: number;
    let outPH: number;
    if (availableW / availableH >= targetAspect) {
      outPH = availableH;
      outPW = outPH * targetAspect;
    } else {
      outPW = availableW;
      outPH = outPW / targetAspect;
    }
    const ox = (W - outPW) / 2;
    const oy = (H - outPH) / 2;

    const srcMat = cvLib.matFromArray(4, 1, cvLib.CV_32FC2, [
      activeCorners[0].x, activeCorners[0].y,
      activeCorners[1].x, activeCorners[1].y,
      activeCorners[2].x, activeCorners[2].y,
      activeCorners[3].x, activeCorners[3].y,
    ]);
    const dstMat = cvLib.matFromArray(4, 1, cvLib.CV_32FC2, [
      ox, oy,
      ox + outPW, oy,
      ox + outPW, oy + outPH,
      ox, oy + outPH,
    ]);

    const M = cvLib.getPerspectiveTransform(srcMat, dstMat);
    const dst = new cvLib.Mat();
    cvLib.warpPerspective(src, dst, M, new cvLib.Size(W, H));

    // 4. Export Results
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    cvLib.imshow(canvas, dst);
    const ctx = canvas.getContext('2d')!;
    const imageData = ctx.getImageData(0, 0, W, H);

    const M64 = new cvLib.Mat();
    M.convertTo(M64, cvLib.CV_64F);
    const Minv = new cvLib.Mat();
    cvLib.invert(M64, Minv);

    const matrix = Array.from(M64.data64F);
    const invMatrix = Array.from(Minv.data64F);

    // Cleanup
    src.delete(); dst.delete(); M.delete();
    srcMat.delete(); dstMat.delete(); M64.delete(); Minv.delete();
    const scaleX = outPW / realW;
    const scaleY = outPH / realH;
    console.log("Width scale: ", scaleX);
    console.log("Height scale: ", scaleY);

    const scale = (scaleX + scaleY) / 2;
    console.log("Scale: ", scale);

    return {
      imageData,
      matrix: matrix as number[],
      invMatrix: invMatrix as number[],
      pxPerMm: scale // Correct scale for the final warped image
    };
  }

  /**
   * Applies a 3x3 homography matrix to a 2D point.
   */
  function transformPoint(pt: Point, matrix: number[]): Point {
    const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix;
    const x = pt.x, y = pt.y;
    const w = m20 * x + m21 * y + m22;
    return {
      x: (m00 * x + m01 * y + m02) / w,
      y: (m10 * x + m11 * y + m12) / w,
    };
  }

  return {
    loadOpenCV,
    calibrateLensFromPaper,
    applyPerspectiveCorrectionFull,
    transformPoint,
  };
}
