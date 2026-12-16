// Longitude and latitude to the Service Atlas's scene coordinates, and back.
//
// The scene is a local Web Mercator plane: x runs east, z runs south, and the
// numbers come from the terrain files (site/vendor/atlas-geo-1/scene.json,
// `projection`). One unit is about 92 meters at this latitude. The terrain
// images, the roads and every bus, route and stop drawn on them go through
// this one function, so they always line up.

const WORLD = 2048;

function mercator(lon, lat) {
  return [(180 + lon) / 360 * WORLD,
          (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * (WORLD / 2)];
}

// makeProjection(scene.projection) -> {project(lon, lat) -> [x, z], unproject(x, z) -> [lon, lat], metersPerUnit}
export function makeProjection({center, zoom_units: zoom, size}) {
  const [cx, cy] = mercator(center[0], center[1]);
  const k = zoom / WORLD * 360;
  const project = (lon, lat) => {
    const [x, y] = mercator(lon, lat);
    return [(x - cx) * k + size[0] / 2, (y - cy) * k + size[1] / 2];
  };
  const unproject = (x, z) => {
    const mx = (x - size[0] / 2) / k + cx, my = (z - size[1] / 2) / k + cy;
    return [mx / WORLD * 360 - 180, Math.atan(Math.sinh((1 - my / (WORLD / 2)) * Math.PI)) * 180 / Math.PI];
  };
  // Meters on the ground for one scene unit, at the center's latitude.
  const metersPerUnit = 40_075_016.686 * Math.cos(center[1] * Math.PI / 180) / (WORLD * k);
  return {project, unproject, metersPerUnit};
}

// A line with fewer points: no dropped point lies more than `tolerance`
// from the line that is kept (Douglas-Peucker). Points are [x, z].
export function simplify(points, tolerance = 0.57) {
  if (points.length <= 2) return points;
  const [x, y] = points[0], dx = points.at(-1)[0] - x, dy = points.at(-1)[1] - y;
  const len = Math.hypot(dx, dy) || 1;
  let far = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.abs((points[i][0] - x) * dy - (points[i][1] - y) * dx) / len;
    if (d > far) { far = d; at = i; }
  }
  if (far <= tolerance) return [points[0], points.at(-1)];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}
