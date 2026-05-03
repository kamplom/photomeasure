import { Scanner } from 'scanic';

let scanner: any = null;

async function initScanner() {
  if (scanner) return;
  scanner = new Scanner();
  await scanner.initialize();
}

self.onmessage = async (e: MessageEvent) => {
  const { bitmap, options = {} } = e.data;
  
  try {
    await initScanner();
    
    // Default optimized parameters for performance & precision
    const scanOptions = {
      mode: 'detect',
      maxProcessingDimension: 1024, // Better precision than default 800
      minArea: 10000,               // Ignore small noise
      lowThreshold: 50,             // More sensitive to edges
      highThreshold: 150,           // More sensitive to edges
      ...options
    };

    // Scan the bitmap
    const result = await scanner.scan(bitmap, scanOptions);
    
    if (result?.success && result.corners) {
      const c = result.corners;
      const corners = [
        { x: c.topLeft.x, y: c.topLeft.y },
        { x: c.topRight.x, y: c.topRight.y },
        { x: c.bottomRight.x, y: c.bottomRight.y },
        { x: c.bottomLeft.x, y: c.bottomLeft.y }
      ];
      
      self.postMessage({ success: true, corners });
    } else {
      self.postMessage({ success: false, error: 'No document found' });
    }
  } catch (err: any) {
    self.postMessage({ success: false, error: err.message });
  } finally {
    if (bitmap && bitmap.close) bitmap.close();
  }
};
