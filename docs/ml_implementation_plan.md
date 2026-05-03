# Machine Learning Implementation Plan for Paper Detection

Traditional Computer Vision (CV) techniques like Canny edge detection and HSV color thresholding often struggle with varying lighting, shadows, and complex backgrounds. Machine Learning (ML) approaches, specifically Deep Learning models trained for document localization, offer significantly higher robustness.

This document outlines a complete plan for integrating an ML-based document corner detection system directly into the browser.

## 1. Goal

Replace or supplement the OpenCV heuristics with a lightweight, browser-based Machine Learning model capable of detecting the 4 corners of a rectangular document regardless of lighting, background clutter, or minor occlusions.

## 2. Research & Model Selection

Running ML models in the browser requires them to be lightweight (small download size) and fast (low inference time via WebGL or WebGPU).

### Option A: MediaPipe Document Scanner (Recommended)
Google's MediaPipe offers a highly optimized, ready-to-use document scanner pipeline that runs entirely in the browser.
- **Pros:** Extremely fast, specifically trained for document tracking and corner detection, handles complex backgrounds perfectly, maintained by Google.
- **Cons:** Pulls in the MediaPipe library (adds a few MBs to the bundle size), though only loaded on demand.
- **Output:** Returns normalized coordinates `[x, y]` for the 4 corners.

### Option B: TensorFlow.js + Custom MobileNetV2 (Pose Estimation Approach)
Using TensorFlow.js to run a lightweight model (e.g., MobileNetV2) trained to regress 8 values (4 pairs of x,y coordinates).
- **Pros:** Highly customizable. We can fine-tune a model on the exact types of photos users take (e.g., paper on wood).
- **Cons:** Requires us to train or find a pre-trained model (like MIDV-500 trained models) and convert it to TFJS format. Higher initial setup overhead.

### Option C: ONNX Runtime Web + Edge-Computing Models
Running an ONNX exported model (like YOLOv8-pose or a dedicated document corner model) using `onnxruntime-web`.
- **Pros:** Excellent performance (supports WebGPU), allows using state-of-the-art models exported from PyTorch.
- **Cons:** Similar to Option B, requires finding a specific pre-trained model for document corners. YOLOv8 is powerful but slightly heavy for a simple web app.

### Decision
**Option A (MediaPipe)** is the most logical first step. It is an off-the-shelf solution designed exactly for this problem, avoiding the need for custom model training while delivering exceptional robustness.

## 3. Implementation Steps

### Phase 1: Integration & Setup
1. **Dependencies:** Install `@mediapipe/tasks-vision`.
2. **Lazy Loading:** Create a new composable (e.g., `useMLScanner.ts`) that lazy-loads the MediaPipe WASM and model files only when the user opens the measuring tool, keeping the initial app load fast.

### Phase 2: Processing Logic
1. **Image Preparation:** The model expects an `HTMLImageElement` or `HTMLCanvasElement`. We will pass the loaded `imageEl.value` directly to the ML pipeline.
2. **Inference:** Run the MediaPipe Document Scanner.
3. **Coordinate Mapping:** The ML model returns normalized coordinates (0.0 to 1.0). We will map these back to the original image's pixel dimensions.
4. **Integration with `MeasureStore`:** The resulting 4 points will be fed into the existing `store.setCorners()`, meaning the rest of the application (perspective correction, distance calculation) requires **zero changes**.

### Phase 3: UI & Fallback Mechanics
1. **Strategy Selector:** Update the UI to include a "Strategy" dropdown:
   - `Auto (ML + OpenCV Fallback)`
   - `ML Only`
   - `OpenCV Dynamic`
   - `OpenCV Static`
2. **Performance Metrics:** Continue using the timing metrics we implemented to show the user how fast the ML inference is compared to OpenCV.
3. **Fallback:** If the ML model returns a low confidence score or fails to find a document, the system will automatically fall back to the dynamic OpenCV strategy we just implemented.

## 4. Resource Impact

- **Bundle Size:** MediaPipe core is small, but the WASM payload and model file (`.task`) will be around 2-5MB. We will load these assets asynchronously from a CDN (or our `public` folder) so it doesn't block the main thread or initial page load.
- **Inference Time:** Expected to be ~30-100ms depending on the user's device (WebGL acceleration). This is comparable to, or faster than, the multi-stage OpenCV approach.

## 5. Verification Plan

1. **Accuracy Test:** Feed the system challenging images (e.g., white paper on a white desk, dim lighting, shadows) where OpenCV currently fails. The ML model should detect the corners accurately.
2. **Performance Test:** Compare the `timings` output. Ensure the ML inference doesn't cause UI freezing (since it runs via WebGL/WASM workers).
3. **Bundle Test:** Verify that the ML assets are only downloaded when the user enters the Measure Tool mode.
