# Strategies for Improving Rectangle (Paper) Detection

The current implementation in `src/composables/useOpenCV.ts` relies on contour approximation (`approxPolyDP`) after trying to isolate the paper using either hardcoded HSV thresholds or Canny edge detection. While this works in ideal conditions, it is brittle against varying lighting, different backgrounds, and partially occluded corners.

Here are several strategies to make the detection more robust, ordered from easiest to most advanced:

## 1. Dynamic Thresholding (Improve Current Strategies)
Currently, Strategy A uses hardcoded HSV thresholds (`V > 130`, `S < 80`) and Strategy B uses hardcoded Canny thresholds (`20`, `80`).
- **Adaptive Canny:** Instead of hardcoding `20` and `80`, calculate the median pixel intensity of the blurred grayscale image. Set the Canny thresholds as a percentage of this median (e.g., `lower = 0.66 * median`, `upper = 1.33 * median`).
- **Otsu's Thresholding:** For luminance masking, use Otsu's method (`cv.THRESH_OTSU`) which automatically calculates the optimal threshold value based on the image histogram, rather than relying on a fixed `130`.
- **Adaptive Thresholding:** Use `cv.adaptiveThreshold` which calculates thresholds for small regions of the image, making it highly robust to uneven lighting (e.g., shadows cast across the paper).

## 2. Robust Corner Resolution (Fixing `approxPolyDP`)
The current code iterates through epsilon values looking for a polygon with exactly 4 vertices. If a paper corner is slightly rounded, dog-eared, or covered, `approxPolyDP` might return 5 or 6 vertices and fail the check.
- **Min Area Rect:** Instead of forcing exactly 4 vertices from `approxPolyDP`, take the best contour (e.g., largest area) and use `cv.minAreaRect()`. This guarantees a 4-point rectangle that tightly bounds the contour, even if the contour itself has missing or rounded corners.
- **Extreme Points:** Find the convex hull of the largest contour, then calculate the 4 extreme points (top-leftmost, top-rightmost, etc.) by minimizing/maximizing combinations of `x` and `y` coordinates (e.g., `x+y`, `x-y`).

## 3. Line Detection via Hough Transform
Instead of relying on continuous contours, use the edge mask to find straight lines.
- Run `cv.HoughLinesP` on the Canny edge mask to find line segments.
- Group the line segments into 4 main clusters (top, bottom, left, right) based on their angle and position.
- Calculate the mathematical intersections of these 4 dominant lines to find the true corners.
- **Why it's better:** This can find the paper even if the edges are broken or a corner is completely occluded, because the mathematical lines will still intersect at the correct location.

## 4. Advanced Segmentation (GrabCut / Watershed)
If the background is complex (e.g., a white table with a white piece of paper), simple color masking fails.
- You can use the `cv.grabCut` algorithm. You provide a rough bounding box (e.g., the center 80% of the image) as the "probable foreground", and GrabCut uses a Gaussian Mixture Model to iteratively segment the paper from the background based on color distributions.

## 5. Machine Learning (The Modern Approach)
Traditional computer vision (OpenCV heuristics) requires constant tuning for different environments. Deep learning models are inherently robust to lighting, shadows, and varying backgrounds.
- **Document Scanner Models:** Integrate a lightweight TensorFlow.js or ONNX model specifically trained for document corner detection (like MobileNetV2-based pose estimators or MIDV-500 trained networks). These models take an image and directly output 4 `(x, y)` coordinates for the document corners. They run entirely in the browser and are extremely reliable.

## 6. Fallback UI Mechanism
No auto-detection is 100% perfect.
- The UI should always have a "Manual Mode" fallback. If detection fails or is slightly off, draw the 4 detected corners on a canvas and allow the user to drag them to the correct physical corners of the paper. This ensures the user is never blocked.
