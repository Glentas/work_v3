import { capitalCode } from './atlas';
import type { District, Territory } from './atlas';

type MapRegion = Pick<Territory, 'code' | 'name'> & { path: string };
const minskOblastCode = '919072';

function outerBoundary(paths: string[]) {
  const edges = new Map<string, Set<string>>();

  function toggle(from: string, to: string) {
    const adjacent = edges.get(from) ?? new Set<string>();
    if (!adjacent.delete(to)) adjacent.add(to);
    if (adjacent.size) edges.set(from, adjacent);
    else edges.delete(from);
  }

  // Cancel shared district edges before tracing the regional outline.
  for (const path of paths) {
    for (const [, ring] of path.matchAll(/M([^Z]+)Z/g)) {
      const points = ring!.trim().split(/\s+/);
      points.forEach((from, index) => {
        const to = points[(index + 1) % points.length]!;
        if (from === to) return;
        toggle(from, to);
        toggle(to, from);
      });
    }
  }

  let largestContour: string[] = [];
  let largestArea = 0;
  while (edges.size) {
    const start = edges.keys().next().value!;
    const points = [start];
    let from = start;
    do {
      const to = edges.get(from)?.values().next().value;
      if (to == null) throw new Error('Regional boundary is open');
      toggle(from, to);
      toggle(to, from);
      from = to;
      if (from !== start) points.push(from);
    } while (from !== start);
    const vertices = points.map(point => point.split(',').map(Number));
    const area = Math.abs(vertices.reduce((sum, [x, y], i) => {
      const [nextX, nextY] = vertices[(i + 1) % vertices.length]!;
      return sum + x! * nextY! - nextX! * y!;
    }, 0));
    if (area > largestArea) {
      largestArea = area;
      largestContour = points;
    }
  }
  // Discard interior gaps left by simplified district paths.
  return `M${largestContour.join(' ')}Z`;
}

export function regionShapes(districts: District[], territories: Territory[]): MapRegion[] {
  const pathsByRegion = new Map<string, string[]>();
  const key = (name: string) => name.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, '');
  const capitalPath = districts.find(district => district.code === capitalCode)?.path ?? '';
  for (const district of districts) {
    const region = key(district.region);
    const paths = pathsByRegion.get(region) ?? [];
    paths.push(district.path);
    pathsByRegion.set(region, paths);
  }
  return territories.flatMap(({ code, name, level }) => {
    const paths = pathsByRegion.get(key(name));
    if (level !== 1 || !paths) return [];
    const outline = code === capitalCode ? capitalPath : outerBoundary(paths);
    // Both sides of the capital's border use the same path with even-odd fill.
    const path = code === minskOblastCode ? outline + capitalPath : outline;
    return [{ code, name, path }];
  });
}
