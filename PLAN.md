# Build plan — The Mirror PoC

Work through these milestones in order. Stop after each one so I can test.

## M1 — Mirror
- Vite + TypeScript project, HTTPS dev server reachable from the phone
- Full-screen mirrored webcam video
- Camera denied → selfie upload fallback screen
- **Test:** I see myself on laptop and phone

## M2 — Tracking
- MediaPipe Face Landmarker running in the browser
- Debug overlay (toggle with `D`): landmarks, head pose axes, fps
- Pose smoothing
- **Test:** overlay follows my face smoothly at 30 fps or more

## M3 — One frame on my face
- Three.js scene over the video, mirrored to match
- One procedural frame (square-52) placed from the transformation matrix
  and refined with nose bridge and eye corner landmarks
- Head occluder so temples hide behind the head
- **Test:** frame stays on my face when I turn and tilt my head

## M3.5 — One real-looking frame
- Buy one ready-made eyeglasses model (glTF/GLB) and load it with Three.js's
  GLTFLoader (ships with three, no new dependency)
- Normalise it to real millimetres and our frame axes; split temples so the
  far one can hide and the tail tucks behind the ear
- Realism basics: soft contact shadow on the nose and cheeks, lens
  reflections, material tuning
- **Test:** side by side with a procedural frame: does it stop looking like a sticker?

## M4 — All frames and the swipe
- The 4 procedural frames from CLAUDE.md
- Swipe left/right, mouse drag, arrow keys
- Slide transition, fade if reduced motion
- **Test:** switching feels instant, each frame looks distinct

## M5 — Measure and advise
- Face width in mm using iris scale, averaged over about 1 second
- Reorder frames: best fit next
- Fit line per frame, appears 600ms after the frame settles
- Show measured face width in the debug overlay
- **Test:** compare with a ruler, read the fit lines, do they feel honest?

## M6 — Polish for the demo
- Warm, calm visual style: soft vignette, one typeface, no UI chrome
- Frame name and price, small, bottom of the screen
- First-run hint without text: a subtle swipe animation once
- **Test:** show it to someone who knows nothing about it and watch
