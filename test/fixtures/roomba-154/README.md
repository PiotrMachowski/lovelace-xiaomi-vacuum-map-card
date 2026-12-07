# Roomba (roomba_v4) map, issue #154

The map a reporter's `roomba_v4` camera published (`map.png`, 1499 x 1354, the PNG taken out of the
MJPEG frame it was attached as) and its `rooms` and `calibration_points` attributes (`camera.json`,
access token removed). Every room is a pastel fill (saturation 10-18 on a 0-255 scale) on a
near-white background, walls are thin grey-blue lines, and two no-go zones are opaque pink
rectangles with a red outline, one over the Living Room's lower edge. The pink is the most
saturated large fill on the map, so a detector that only took saturated colours as room fills
traced the Living Room as that zone (`test/regressions/roomba-pastel-rooms.test.ts`).
