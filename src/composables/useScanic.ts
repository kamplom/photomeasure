import { ref } from 'vue';
import type { Point } from '../stores/measureStore';

export interface ScanOptions {
  maxProcessingDimension?: number;
  minArea?: number;
  lowThreshold?: number;
  highThreshold?: number;
}

export function useScanic() {
  const loading = ref(false);
  let scannerFallback: any = null;

  async function detectInMainThread(
    imageElement: HTMLImageElement,
    options: ScanOptions
  ): Promise<Point[] | null> {
    try {
      const { Scanner } = await import('scanic');
      if (!scannerFallback) {
        scannerFallback = new Scanner();
        await scannerFallback.initialize();
      }

      const bitmap = await createImageBitmap(imageElement);
      const scanOptions = {
        mode: 'detect',
        maxProcessingDimension: 1024,
        minArea: 10000,
        lowThreshold: 50,
        highThreshold: 150,
        ...options,
      };

      const result = await scannerFallback.scan(bitmap, scanOptions);
      bitmap.close?.();

      if (result?.success && result.corners) {
        const c = result.corners;
        return [
          { x: c.topLeft.x, y: c.topLeft.y },
          { x: c.topRight.x, y: c.topRight.y },
          { x: c.bottomRight.x, y: c.bottomRight.y },
          { x: c.bottomLeft.x, y: c.bottomLeft.y },
        ];
      }
    } catch (err) {
      console.warn('Scanic fallback failed:', err);
    }

    return null;
  }

  async function detectDocumentCorners(
    imageElement: HTMLImageElement, 
    options: ScanOptions = {}
  ): Promise<Point[] | null> {
    if (!imageElement || imageElement.width === 0) return null;
    
    loading.value = true;
    
    try {
      // Convert Image to ImageBitmap for zero-copy transfer to worker
      const bitmap = await createImageBitmap(imageElement);

      return new Promise((resolve) => {
        let settled = false;
        const worker = new Worker(
          new URL('../workers/scanic.worker.ts', import.meta.url),
          { type: 'module' }
        );

        worker.onmessage = (e) => {
          if (settled) return;
          settled = true;
          loading.value = false;
          if (e.data.success) {
            resolve(e.data.corners);
          } else {
            console.warn('Scanic detection failed:', e.data.error);
            resolve(null);
          }
          worker.terminate();
        };

        worker.onerror = (err) => {
          if (settled) return;
          settled = true;
          console.error('Scanic Worker error:', err);
          worker.terminate();

          void (async () => {
            const fallbackCorners = await detectInMainThread(imageElement, options);
            loading.value = false;
            resolve(fallbackCorners);
          })();
        };

        worker.postMessage({ bitmap, options }, [bitmap]);
      });
    } catch (err) {
      console.error('Failed to create ImageBitmap or start worker:', err);
      loading.value = false;
      return null;
    }
  }

  return { 
    loading, 
    detectDocumentCorners 
  };
}
