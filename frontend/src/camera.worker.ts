import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import type { FrameMeasurement } from "./camera-metrics";

let detector: FaceLandmarker | undefined;
self.onmessage = async (event: MessageEvent) => {
  if (event.data.type === "start") {
    try {
      const files = await FilesetResolver.forVisionTasks(
        `${event.data.origin}/vision/wasm`,
        true,
      );
      detector = await FaceLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: `${event.data.origin}/vision/face_landmarker.task`,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numFaces: 2,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      });
      self.postMessage({ type: "ready" });
    } catch {
      self.postMessage({
        type: "error",
        message:
          "The local camera model could not start. Camera tracking is unavailable; your interview still works.",
      });
    }
  } else if (event.data.type === "frame") {
    const bitmap: ImageBitmap = event.data.bitmap;
    try {
      if (!detector) throw new Error("Detector not ready");
      const result = detector.detectForVideo(bitmap, event.data.timestamp);
      const faces = result.faceLandmarks;
      const measurement: FrameMeasurement = { faceCount: faces.length };
      if (faces.length) {
        const points = faces[0];
        const minX = Math.min(...points.map((p) => p.x)),
          maxX = Math.max(...points.map((p) => p.x));
        const minY = Math.min(...points.map((p) => p.y)),
          maxY = Math.max(...points.map((p) => p.y));
        measurement.centerX = (minX + maxX) / 2;
        measurement.centerY = (minY + maxY) / 2;
        measurement.width = maxX - minX;
        measurement.noseOffset =
          (points[1].x - measurement.centerX) /
          Math.max(0.01, measurement.width);
      }
      // Raw images, landmarks and identity data never leave this local worker.
      self.postMessage({ type: "measurement", measurement });
    } catch {
      self.postMessage({
        type: "error",
        message:
          "Camera measurement stopped because the local model failed. No answer was graded from video.",
      });
    } finally {
      bitmap.close();
    }
  }
};
