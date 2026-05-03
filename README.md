# PhotoMeasure

Simple app to make measurements using a reference object (A4 or Letter paper), built to fit my workflow but feel free to send pull requests.
I write TypeScript like you would expect a physicist that likes C would: using an AI.
Fully stateless distribution based on a CDN, all the data is stored in your browser.

![PhotoMeasure Interface](screenshot.png)

## Features

- **Automated Detection**: Detects paper corners using [Scanic](https://github.com/marquaye/scanic).
- **Perspective Correction**: Fixes image tilt for accurate measurements.
- **Measurement Tools**: Draggable handles and a real-time magnifier for precise placement.
- **Export**: Save measurements as CSV or export the image as PNG with measurement overlays.
- **Auto-save**: Saves progress to LocalStorage and workspaces to a local IndexedDB.

## Tech Stack

- **Framework**: [Astro](https://astro.build/) + [Vue 3](https://vuejs.org/)
- **State Management**: [Pinia](https://pinia.vuejs.org/)
- **Styling**: [Tailwind CSS](https://tailwindcss.com/)
- **Corner detection**: [Scanic](https://github.com/marquaye/scanic)
- **Computer Vision**: [OpenCV.js](https://docs.opencv.org/4.x/d5/d10/tutorial_js_root.html) (via `scanic`)
- **Typography**: Barlow & JetBrains Mono

## How to Use

1.  **Upload**: Load a photo of an object placed on/near an A4 or Letter document.
2.  **Adjust**: Align the blue corner handles with the edges of the paper.
3.  **Calibrate**: Select the paper size and click **Confirm & Calibrate**.
4.  **Measure**: Click any two points on the corrected image to create a measurement.
5.  **Export**: Download your results via the sidebar buttons.

## TODOS
- [ ] Improve corner detection with custom opencv pipeline. Scanic falls a bit short.
- [ ] Implement anisotropic scaling when editing the paper trapezoid in measurement mode without re-flattening.
- [ ] Implement axis lines to better align measurements. They should feature marker snapping and be visible through the magnifier.
- [ ] Implement a ruler object to do visual rough measurements.
- [ ] Snap rulers to physical objects edges.
- [ ] Add capability to use coins as calibration objects.
- [ ] Add capability to use physical rulers as calibration objects.
- [ ] Add capability to measure radius.
- [ ] Merge two or more scales from different calibration objects.
- [ ] Export workspace fully to a file. 

## License

This project is licensed under the [MIT License](LICENSE).
