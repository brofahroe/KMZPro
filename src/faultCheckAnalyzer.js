const { distMeters, lineLengthMeters, pointToLineProj } = require('./geo');
const {
  parseNetworkFile,
  deduplicatePoints,
  segmentToSegmentClosest,
  locateOpticalDistance,
} = require('./oltFdtCalculator');

const CONNECTION_GAP_THRESHOLD_M = 50.0;
const MAX_COMPONENT_MATCH_DISTANCE_M = 100.0;
const MAX_TAP_SNAP_DISTANCE_M = 100.0;
const MIN_SPLIT_OFFSET_M = 5.0;

function round1(n) {
  return Math.round(n * 10) / 10;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function toLatLonObj(pt) {
  if (Array.isArray(pt)) {
    return { lat: Number(pt[0]), lon: Number(pt[1]) };
  }
  return { lat: Number(pt.lat), lon: Number(pt.lng ?? pt.lon) };
}

function toLatLonArr(pt) {
  return [round6(pt.lat), round6(pt.lon)];
}

function pointOnPolyline(points, distance) {
  if (!points || points.length === 0) return null;
  if (distance <= 0.0 || points.length === 1) {
    return { lat: points[0].lat, lon: points[0].lon };
  }
  let rem = distance;
  for (let i = 1; i < points.length; i++) {
    const segLen = distMeters(points[i - 1], points[i]);
    if (rem <= segLen) {
      const frac = segLen <= 0.0 ? 0.0 : rem / segLen;
      return {
        lat: points[i - 1].lat + (points[i].lat - points[i - 1].lat) * frac,
        lon: points[i - 1].lon + (points[i].lon - points[i - 1].lon) * frac,
      };
    }
    rem -= segLen;
  }
  const last = points[points.length - 1];
  return { lat: last.lat, lon: last.lon };
}

function slicePolyline(points, startOffset, endOffset) {
  if (endOffset <= startOffset || !points || points.length < 2) {
    return [];
  }
  const sliced = [pointOnPolyline(points, startOffset)];
  let cumulative = 0.0;
  for (let i = 1; i < points.length; i++) {
    const segLen = distMeters(points[i - 1], points[i]);
    const vertexOffset = cumulative + segLen;
    if (vertexOffset > startOffset && vertexOffset < endOffset) {
      sliced.push({ lat: points[i].lat, lon: points[i].lon });
    }
    cumulative = vertexOffset;
  }
  const endPoint = pointOnPolyline(points, endOffset);
  if (distMeters(sliced[sliced.length - 1], endPoint) > 0.01) {
    sliced.push(endPoint);
  }
  return sliced;
}

function hopPenalty(gapMeters) {
  if (gapMeters > CONNECTION_GAP_THRESHOLD_M) {
    return [1, gapMeters - CONNECTION_GAP_THRESHOLD_M, gapMeters];
  }
  return [0, 0.0, gapMeters];
}

function addCost(base, penalty, segmentLength) {
  return [
    base[0] + penalty[0],
    base[1] + penalty[1],
    base[2] + penalty[2] + segmentLength,
  ];
}

function compareCost(a, b) {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (Math.abs(a[1] - b[1]) > 1e-6) return a[1] - b[1];
  return a[2] - b[2];
}

function chainSequentially(candidates, origin) {
  const segments = [];
  for (const candidate of candidates) {
    let points = candidate.points.map((p) => ({ ...p }));
    const referencePoint =
      segments.length === 0
        ? origin
        : segments[segments.length - 1].points[segments[segments.length - 1].points.length - 1];

    const startDistance = distMeters(referencePoint, points[0]);
    const endDistance = distMeters(referencePoint, points[points.length - 1]);
    const gapBefore = Math.min(startDistance, endDistance);

    if (endDistance < startDistance) {
      points = points.reverse();
    }

    segments.push({
      cableId: candidate.cableId,
      cableName: candidate.cableName,
      sourceFile: candidate.sourceFile,
      pathIndex: candidate.pathIndex,
      points,
      fullPoints: candidate.fullPoints,
      cableAllPaths: candidate.cableAllPaths,
      nominalLengthMeters: candidate.nominalLengthMeters ?? null,
      geoLengthM: lineLengthMeters(points),
      gapBeforeM: gapBefore,
    });
  }
  return segments;
}

function computePolylineMeta(pts) {
  const chainages = [0];
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
    if (i > 0) {
      chainages.push(chainages[i - 1] + distMeters(pts[i - 1], p));
    }
  }
  return { chainages, bbox: { minLat, maxLat, minLon, maxLon } };
}

function findClusteredCandidateCrossings(ptsA, metaA, ptsB, metaB, maxDistM = CONNECTION_GAP_THRESHOLD_M) {
  const latMid = ((metaA.bbox.minLat + metaA.bbox.maxLat) / 2) * (Math.PI / 180);
  const marginLat = (maxDistM + 5) / 111132.92;
  const marginLon = (maxDistM + 5) / Math.max(1000, 111412.84 * Math.cos(latMid));

  if (
    metaA.bbox.minLat - marginLat > metaB.bbox.maxLat ||
    metaA.bbox.maxLat + marginLat < metaB.bbox.minLat ||
    metaA.bbox.minLon - marginLon > metaB.bbox.maxLon ||
    metaA.bbox.maxLon + marginLon < metaB.bbox.minLon
  ) {
    return [];
  }

  const raw = [];
  for (let a = 0; a < ptsA.length - 1; a++) {
    const a0 = ptsA[a];
    const a1 = ptsA[a + 1];
    const aMinLat = Math.min(a0.lat, a1.lat);
    const aMaxLat = Math.max(a0.lat, a1.lat);
    const aMinLon = Math.min(a0.lon, a1.lon);
    const aMaxLon = Math.max(a0.lon, a1.lon);
    if (
      aMinLat - marginLat > metaB.bbox.maxLat ||
      aMaxLat + marginLat < metaB.bbox.minLat ||
      aMinLon - marginLon > metaB.bbox.maxLon ||
      aMaxLon + marginLon < metaB.bbox.minLon
    ) {
      continue;
    }
    const segLenA = metaA.chainages[a + 1] - metaA.chainages[a];
    for (let b = 0; b < ptsB.length - 1; b++) {
      const b0 = ptsB[b];
      const b1 = ptsB[b + 1];
      if (
        aMinLat - marginLat > Math.max(b0.lat, b1.lat) ||
        aMaxLat + marginLat < Math.min(b0.lat, b1.lat) ||
        aMinLon - marginLon > Math.max(b0.lon, b1.lon) ||
        aMaxLon + marginLon < Math.min(b0.lon, b1.lon)
      ) {
        continue;
      }
      const res = segmentToSegmentClosest(a0, a1, b0, b1);
      if (res.dist <= maxDistM) {
        const segLenB = metaB.chainages[b + 1] - metaB.chainages[b];
        raw.push({
          chA: metaA.chainages[a] + res.u * segLenA,
          chB: metaB.chainages[b] + res.v * segLenB,
          dist: res.dist,
          exactCross: res.exactCross,
          ptA: { lat: a0.lat + (a1.lat - a0.lat) * res.u, lon: a0.lon + (a1.lon - a0.lon) * res.u },
          ptB: { lat: b0.lat + (b1.lat - b0.lat) * res.v, lon: b0.lon + (b1.lon - b0.lon) * res.v },
        });
      }
    }
  }

  if (raw.length === 0) return [];
  raw.sort((x, y) => {
    if (x.exactCross !== y.exactCross) return x.exactCross ? -1 : 1;
    return x.dist - y.dist;
  });

  const clustered = [];
  for (const c of raw) {
    const near = clustered.find(
      (k) => Math.abs(k.chA - c.chA) <= 80.0 && Math.abs(k.chB - c.chB) <= 80.0
    );
    if (!near) clustered.push(c);
  }
  return clustered;
}

function splitCandidatesAtJunctionsAndTarget(candidates, origin, target, allJointClosures = []) {
  const junctionPoints = [origin, target];

  for (const candidate of candidates) {
    const pts = candidate.points;
    junctionPoints.push(pts[0], pts[pts.length - 1]);
  }

  // Clustered mid-line crossings between selected cables (handles X/T intersections without exploding parallel segments)
  const metas = candidates.map((c) => computePolylineMeta(c.points));
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const contacts = findClusteredCandidateCrossings(
        candidates[i].points,
        metas[i],
        candidates[j].points,
        metas[j],
        CONNECTION_GAP_THRESHOLD_M
      );
      for (const ct of contacts) {
        junctionPoints.push(ct.ptA, ct.ptB);
      }
    }
  }

  // Joint Closure (JC) points shared by >= 2 selected cables also act as turn/split junctions
  for (const jc of allJointClosures) {
    if (!jc.coord) continue;
    let touchCount = 0;
    for (const candidate of candidates) {
      if (pointToLineProj(jc.coord, candidate.points).dist <= MAX_TAP_SNAP_DISTANCE_M) {
        touchCount += 1;
        if (touchCount >= 2) {
          junctionPoints.push(jc.coord);
          break;
        }
      }
    }
  }

  const subSegments = [];
  for (const candidate of candidates) {
    const points = candidate.points;
    const totalLen = lineLengthMeters(points);
    const splitDistances = [];

    for (const junction of junctionPoints) {
      const proj = pointToLineProj(junction, points);
      if (
        proj.dist <= MAX_TAP_SNAP_DISTANCE_M &&
        proj.chainage >= MIN_SPLIT_OFFSET_M &&
        proj.chainage <= totalLen - MIN_SPLIT_OFFSET_M
      ) {
        splitDistances.push(proj.chainage);
      }
    }

    splitDistances.sort((a, b) => a - b);
    const deduped = [];
    for (const dist of splitDistances) {
      if (deduped.length === 0 || dist - deduped[deduped.length - 1] >= MIN_SPLIT_OFFSET_M) {
        deduped.push(dist);
      }
    }

    const boundaries = [0.0, ...deduped, totalLen];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const slice = slicePolyline(points, boundaries[i], boundaries[i + 1]);
      const sliceLen = lineLengthMeters(slice);
      if (slice.length >= 2 && sliceLen > 0) {
        subSegments.push({
          cableId: candidate.cableId,
          cableName: candidate.cableName,
          sourceFile: candidate.sourceFile,
          pathIndex: candidate.pathIndex,
          points: slice,
          fullPoints: candidate.fullPoints,
          cableAllPaths: candidate.cableAllPaths,
          nominalLengthMeters: candidate.nominalLengthMeters ?? null,
          geoLengthM: sliceLen,
        });
      }
    }
  }

  return subSegments;
}

function solveRouteToTarget(candidates, origin, target, allJointClosures = []) {
  const subSegments = splitCandidatesAtJunctionsAndTarget(candidates, origin, target, allJointClosures);
  const count = subSegments.length;
  if (count === 0) return [];

  const nodeCount = count * 2;
  const costs = new Array(nodeCount).fill(null);
  const parents = new Array(nodeCount).fill(null);
  const visited = new Array(nodeCount).fill(false);
  const usedSubSegments = Array.from({ length: nodeCount }, () => new Set());

  for (let idx = 0; idx < count; idx++) {
    const sub = subSegments[idx];
    const entryForward = sub.points[0];
    const entryReverse = sub.points[sub.points.length - 1];

    costs[idx * 2] = addCost([0, 0.0, 0.0], hopPenalty(distMeters(origin, entryForward)), sub.geoLengthM);
    usedSubSegments[idx * 2] = new Set([idx]);

    costs[idx * 2 + 1] = addCost([0, 0.0, 0.0], hopPenalty(distMeters(origin, entryReverse)), sub.geoLengthM);
    usedSubSegments[idx * 2 + 1] = new Set([idx]);
  }

  for (let step = 0; step < nodeCount; step++) {
    let current = null;
    for (let node = 0; node < nodeCount; node++) {
      if (visited[node] || costs[node] === null) continue;
      if (current === null || compareCost(costs[node], costs[current]) < 0) {
        current = node;
      }
    }
    if (current === null) break;

    visited[current] = true;
    const currentSubIdx = Math.floor(current / 2);
    const currentDir = current % 2;
    const currentSub = subSegments[currentSubIdx];
    const exitPoint =
      currentDir === 0 ? currentSub.points[currentSub.points.length - 1] : currentSub.points[0];

    for (let nextIdx = 0; nextIdx < count; nextIdx++) {
      if (usedSubSegments[current].has(nextIdx)) continue;
      const nextSub = subSegments[nextIdx];

      for (const nextDir of [0, 1]) {
        const nextNode = nextIdx * 2 + nextDir;
        if (visited[nextNode]) continue;

        const entryPoint =
          nextDir === 0 ? nextSub.points[0] : nextSub.points[nextSub.points.length - 1];
        const gap = distMeters(exitPoint, entryPoint);
        const candidateCost = addCost(costs[current], hopPenalty(gap), nextSub.geoLengthM);

        if (costs[nextNode] === null || compareCost(candidateCost, costs[nextNode]) < 0) {
          costs[nextNode] = candidateCost;
          parents[nextNode] = current;
          const nextSet = new Set(usedSubSegments[current]);
          nextSet.add(nextIdx);
          usedSubSegments[nextNode] = nextSet;
        }
      }
    }
  }

  let bestNode = null;
  let bestTotalCost = null;
  for (let node = 0; node < nodeCount; node++) {
    if (costs[node] === null) continue;
    const subIdx = Math.floor(node / 2);
    const dir = node % 2;
    const sub = subSegments[subIdx];
    const exitPoint = dir === 0 ? sub.points[sub.points.length - 1] : sub.points[0];
    const totalCost = addCost(costs[node], hopPenalty(distMeters(exitPoint, target)), 0.0);

    if (bestTotalCost === null || compareCost(totalCost, bestTotalCost) < 0) {
      bestTotalCost = totalCost;
      bestNode = node;
    }
  }

  if (bestNode === null) {
    return chainSequentially(candidates, origin);
  }

  const chain = [];
  let cursor = bestNode;
  while (cursor !== null) {
    const subIdx = Math.floor(cursor / 2);
    const dir = cursor % 2;
    const sub = subSegments[subIdx];
    const points = dir === 0 ? sub.points.map((p) => ({ ...p })) : [...sub.points].reverse().map((p) => ({ ...p }));

    chain.unshift({
      cableId: sub.cableId,
      cableName: sub.cableName,
      sourceFile: sub.sourceFile,
      pathIndex: sub.pathIndex,
      points,
      fullPoints: sub.fullPoints,
      cableAllPaths: sub.cableAllPaths,
      nominalLengthMeters: sub.nominalLengthMeters,
      geoLengthM: sub.geoLengthM,
    });

    cursor = parents[cursor];
  }

  // Merge consecutive sub-segments belonging to the same cableId & pathIndex
  const merged = [];
  for (const segment of chain) {
    const lastIdx = merged.length - 1;
    if (
      lastIdx >= 0 &&
      merged[lastIdx].cableId === segment.cableId &&
      merged[lastIdx].pathIndex === segment.pathIndex &&
      distMeters(
        merged[lastIdx].points[merged[lastIdx].points.length - 1],
        segment.points[0]
      ) <= 1.0
    ) {
      const mergedPoints = [...merged[lastIdx].points, ...segment.points.slice(1)];
      merged[lastIdx].points = mergedPoints;
      merged[lastIdx].geoLengthM = lineLengthMeters(mergedPoints);
    } else {
      merged.push(segment);
    }
  }

  for (let idx = 0; idx < merged.length; idx++) {
    const ref = idx === 0 ? origin : merged[idx - 1].points[merged[idx - 1].points.length - 1];
    merged[idx].gapBeforeM = distMeters(ref, merged[idx].points[0]);
  }

  return merged;
}

function matchComponentToSegments(location, segments) {
  let bestMatch = null;
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const segment = segments[segIdx];
    if (!segment.points || segment.points.length < 2) continue;
    const projKept = pointToLineProj(location, segment.points);
    const projFull = pointToLineProj(location, segment.fullPoints);
    if (
      projKept.dist <= MAX_COMPONENT_MATCH_DISTANCE_M &&
      projKept.dist - projFull.dist <= 10.0
    ) {
      if (!bestMatch || projKept.dist < bestMatch.distanceM) {
        bestMatch = {
          segmentIndex: segIdx,
          distanceM: projKept.dist,
          offsetM: projKept.chainage,
        };
      }
    }
  }
  return bestMatch;
}

function enrichSegmentsWithSparesAndComponents(segments, allSlacks, allJointClosures) {
  // Compute per-cable full geo length and unlocated spare
  const cableAllPathsMap = new Map();
  const cableNominalMap = new Map();
  for (const seg of segments) {
    if (!cableAllPathsMap.has(seg.cableId)) {
      cableAllPathsMap.set(seg.cableId, seg.cableAllPaths || [seg.fullPoints]);
      cableNominalMap.set(seg.cableId, seg.nominalLengthMeters ?? null);
    }
  }

  const cableGeoLengths = new Map();
  const locatedSlackPerCable = new Map();
  for (const [cableId, paths] of cableAllPathsMap.entries()) {
    let totalGeo = 0;
    for (const path of paths) {
      if (path && path.length >= 2) totalGeo += lineLengthMeters(path);
    }
    cableGeoLengths.set(cableId, totalGeo);
    locatedSlackPerCable.set(cableId, 0);
  }

  // Attribute each slack to its single closest cable among selected cables for unlocatedSpare calculation
  for (const slack of allSlacks) {
    let bestCableId = null;
    let bestDist = Infinity;
    for (const [cableId, paths] of cableAllPathsMap.entries()) {
      for (const path of paths) {
        if (!path || path.length < 2) continue;
        const pr = pointToLineProj(slack.coord, path);
        if (pr.dist <= MAX_COMPONENT_MATCH_DISTANCE_M && pr.dist < bestDist) {
          bestDist = pr.dist;
          bestCableId = cableId;
        }
      }
    }
    if (bestCableId !== null) {
      locatedSlackPerCable.set(
        bestCableId,
        (locatedSlackPerCable.get(bestCableId) || 0) + slack.spareMeters
      );
    }
  }

  const cableUnlocatedSpare = new Map();
  for (const [cableId, totalGeo] of cableGeoLengths.entries()) {
    const nominal = cableNominalMap.get(cableId);
    let unlocated = 0;
    if (nominal != null && nominal > 0) {
      unlocated = Math.max(0, nominal - totalGeo - (locatedSlackPerCable.get(cableId) || 0));
      if (unlocated <= 1.0) unlocated = 0;
    }
    cableUnlocatedSpare.set(cableId, unlocated);
  }

  const segmentSlacks = segments.map(() => []);
  const segmentJointClosures = segments.map(() => []);

  for (const slack of allSlacks) {
    const best = matchComponentToSegments(slack.coord, segments);
    if (best) {
      segmentSlacks[best.segmentIndex].push({
        name: slack.name || 'Slack',
        lat: round6(slack.coord.lat),
        lon: round6(slack.coord.lon),
        spareMeters: slack.spareMeters,
        geoOffsetM: round2(best.offsetM),
      });
    }
  }

  for (const jc of allJointClosures) {
    const best = matchComponentToSegments(jc.coord, segments);
    if (best) {
      segmentJointClosures[best.segmentIndex].push({
        name: jc.name || 'JC',
        lat: round6(jc.coord.lat),
        lon: round6(jc.coord.lon),
        geoOffsetM: round2(best.offsetM),
      });
    }
  }

  return segments.map((seg, segIdx) => {
    const slacks = segmentSlacks[segIdx].sort((a, b) => a.geoOffsetM - b.geoOffsetM);
    const jointClosures = segmentJointClosures[segIdx].sort((a, b) => a.geoOffsetM - b.geoOffsetM);
    const totalGeo = cableGeoLengths.get(seg.cableId) || 0;
    const unlocated = cableUnlocatedSpare.get(seg.cableId) || 0;
    const extraSpareM = totalGeo > 0 ? unlocated * (seg.geoLengthM / totalGeo) : 0.0;
    const slackSpareM = slacks.reduce((sum, s) => sum + s.spareMeters, 0);
    const opticalLengthM = seg.geoLengthM + slackSpareM + extraSpareM;

    return {
      cableId: seg.cableId,
      cableName: seg.cableName,
      sourceFile: seg.sourceFile,
      pathIndex: seg.pathIndex,
      geoLengthM: round1(seg.geoLengthM),
      slackSpareM: round1(slackSpareM),
      extraSpareM: round1(extraSpareM),
      opticalLengthM: round1(opticalLengthM),
      gapBeforeM: round1(seg.gapBeforeM),
      slacks,
      jointClosures,
      points: seg.points.map(toLatLonArr),
    };
  });
}

function buildSegments(candidates, origin, target = null, allSlacks = [], allJointClosures = []) {
  if (!candidates || candidates.length === 0) return [];
  const ordered =
    target !== null
      ? solveRouteToTarget(candidates, origin, target, allJointClosures)
      : chainSequentially(candidates, origin);
  return enrichSegmentsWithSparesAndComponents(ordered, allSlacks, allJointClosures);
}

/**
 * Parse uploaded KMZ/KML files into FaultCheck form data (cables with paths, OLTs, FDTs, slacks, JCs, poles).
 */
async function loadFaultCheckNetwork(files) {
  if (!files || files.length === 0) {
    throw new Error('Unggah minimal 1 file KMZ/KML.');
  }

  let allOlts = [];
  let allFdts = [];
  let allSlacks = [];
  let allJointClosures = [];
  const allPoles = [];
  const cableGroups = new Map();

  for (const f of files) {
    const parsed = await parseNetworkFile(f.buffer, f.originalname);
    allOlts.push(...parsed.olts);
    allFdts.push(...parsed.fdts);
    allSlacks.push(...parsed.slacks);
    allJointClosures.push(...parsed.jointClosures);

    if (allPoles.length < 12000) {
      for (const p of parsed.poles) {
        if (allPoles.length >= 12000) break;
        allPoles.push([p.lat, p.lon, p.name]);
      }
    }

    for (const c of parsed.cables) {
      const key = `${c.sourceFile}::${c.name}`;
      if (!cableGroups.has(key)) {
        cableGroups.set(key, {
          id: `cab_${cableGroups.size}`,
          name: c.name,
          sourceFile: c.sourceFile,
          nominalLengthMeters: c.nominalLengthMeters ?? null,
          paths: [],
        });
      }
      const group = cableGroups.get(key);
      if (group.paths.length > 0) {
        // Multi-path cable: individual path nominal wouldn't represent whole cable unless total matches
        group.nominalLengthMeters = null;
      }
      group.paths.push({
        pathIndex: group.paths.length,
        pointCount: c.pts.length,
        length2D: c.length2D,
        points: c.pts.map(toLatLonArr),
      });
    }
  }

  allOlts = deduplicatePoints(allOlts);
  allFdts = deduplicatePoints(allFdts);
  allSlacks = deduplicatePoints(allSlacks, 3.0);
  allJointClosures = deduplicatePoints(allJointClosures, 3.0);

  const cables = Array.from(cableGroups.values()).sort((a, b) =>
    `${a.name} ${a.sourceFile}`.localeCompare(`${b.name} ${b.sourceFile}`)
  );
  cables.forEach((c, idx) => {
    c.id = `cab_${idx}`;
  });

  const olts = allOlts
    .map((o, idx) => ({
      id: `olt_${idx}`,
      name: o.name,
      sourceFile: o.sourceFile,
      lat: round6(o.coord.lat),
      lon: round6(o.coord.lon),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const fdts = allFdts
    .map((f, idx) => ({
      id: `fdt_${idx}`,
      name: f.name,
      sourceFile: f.sourceFile,
      lat: round6(f.coord.lat),
      lon: round6(f.coord.lon),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    cables,
    olts,
    fdts,
    slacks: allSlacks.map((s) => ({
      name: s.name,
      sourceFile: s.sourceFile,
      spareMeters: s.spareMeters,
      lat: round6(s.coord.lat),
      lon: round6(s.coord.lon),
    })),
    jointClosures: allJointClosures.map((jc) => ({
      name: jc.name,
      sourceFile: jc.sourceFile,
      lat: round6(jc.coord.lat),
      lon: round6(jc.coord.lon),
    })),
    poles: allPoles,
    summary: {
      fileCount: files.length,
      cableCount: cables.length,
      pathCount: cables.reduce((sum, c) => sum + c.paths.length, 0),
      oltCount: olts.length,
      fdtCount: fdts.length,
      slackCount: allSlacks.length,
      jointClosureCount: allJointClosures.length,
    },
  };
}

/**
 * Analyze SOR events against user-selected cables/paths, origin device, and optional target device (FTTHMap FaultCheck).
 */
function analyzeFaultCheck({
  network,
  selections,
  endpointType,
  endpointId,
  targetType,
  targetId,
  sorData,
  launchOffset = 0,
  timeMode = 'roundtrip',
}) {
  if (!network || !Array.isArray(network.cables)) {
    throw new Error('Data jaringan KMZ/KML belum dimuat.');
  }
  const cablesById = new Map(network.cables.map((c) => [c.id, c]));

  const endpointList = endpointType === 'fdt' ? network.fdts : network.olts;
  const endpoint = (endpointList || []).find((d) => d.id === endpointId);
  if (!endpoint) {
    throw new Error('Perangkat acuan awal (OLT/FDT) tidak ditemukan.');
  }
  const origin = { lat: Number(endpoint.lat), lon: Number(endpoint.lon) };

  let target = null;
  let targetCoord = null;
  if (targetId) {
    if (targetType === endpointType && targetId === endpointId) {
      throw new Error('Perangkat tujuan tidak boleh sama dengan perangkat awal.');
    }
    const targetList = targetType === 'olt' ? network.olts : network.fdts;
    target = (targetList || []).find((d) => d.id === targetId) || null;
    if (!target) {
      throw new Error('Perangkat tujuan (OLT/FDT) tidak ditemukan.');
    }
    targetCoord = { lat: Number(target.lat), lon: Number(target.lon) };
  }

  if (!Array.isArray(selections) || selections.length === 0) {
    throw new Error('Pilih minimal 1 kabel dan 1 path untuk analisis.');
  }
  if (selections.length > 30) {
    throw new Error('Maksimal 30 kabel dapat dipilih untuk satu analisis.');
  }

  const candidates = [];
  for (const sel of selections) {
    const cable = cablesById.get(sel.cableId);
    if (!cable) {
      throw new Error(`Kabel "${sel.cableId}" tidak ditemukan.`);
    }
    const pathIndices = Array.isArray(sel.pathIndices) ? sel.pathIndices : [];
    if (pathIndices.length === 0) {
      throw new Error(`Pilih sedikitnya satu path untuk kabel ${cable.name}.`);
    }
    const uniqueIndices = [...new Set(pathIndices.map(Number))];
    const cableAllPaths = cable.paths.map((p) => p.points.map(toLatLonObj));

    for (const pathIndex of uniqueIndices) {
      const pathObj = cable.paths[pathIndex];
      if (!pathObj || !Array.isArray(pathObj.points) || pathObj.points.length < 2) {
        throw new Error(`Path ${pathIndex + 1} pada kabel ${cable.name} tidak valid.`);
      }
      const pts = pathObj.points.map(toLatLonObj);
      if (lineLengthMeters(pts) <= 0) {
        throw new Error(`Panjang path ${pathIndex + 1} untuk kabel ${cable.name} harus lebih dari nol.`);
      }
      candidates.push({
        cableId: cable.id,
        cableName: cable.name,
        sourceFile: cable.sourceFile,
        pathIndex,
        points: pts,
        fullPoints: pts,
        cableAllPaths,
        nominalLengthMeters: cable.nominalLengthMeters ?? null,
      });
    }
  }

  if (candidates.length > 100) {
    throw new Error('Maksimal 100 path dapat dianalisis sekaligus.');
  }

  const allSlacks = (network.slacks || []).map((s) => ({
    ...s,
    coord: { lat: Number(s.lat), lon: Number(s.lon) },
    spareMeters: Number(s.spareMeters ?? 20),
  }));
  const allJointClosures = (network.jointClosures || []).map((jc) => ({
    ...jc,
    coord: { lat: Number(jc.lat), lon: Number(jc.lon) },
  }));

  const segments = buildSegments(candidates, origin, targetCoord, allSlacks, allJointClosures);

  const routeLengthM = round1(segments.reduce((s, seg) => s + seg.geoLengthM, 0));
  const slackSpareM = round1(segments.reduce((s, seg) => s + seg.slackSpareM, 0));
  const extraSpareM = round1(segments.reduce((s, seg) => s + seg.extraSpareM, 0));
  const totalCableLengthM = round1(segments.reduce((s, seg) => s + seg.opticalLengthM, 0));

  const mapSlacks = [];
  const mapJointClosures = [];
  for (const seg of segments) {
    for (const s of seg.slacks) {
      mapSlacks.push({
        name: s.name,
        cable: seg.cableName,
        spareMeters: s.spareMeters,
        lat: s.lat,
        lon: s.lon,
      });
    }
    for (const jc of seg.jointClosures) {
      mapJointClosures.push({
        name: jc.name,
        cable: seg.cableName,
        lat: jc.lat,
        lon: jc.lon,
      });
    }
  }

  let targetGapM = null;
  if (targetCoord !== null && segments.length > 0) {
    const lastSeg = segments[segments.length - 1];
    const lastPt = toLatLonObj(lastSeg.points[lastSeg.points.length - 1]);
    targetGapM = round1(distMeters(lastPt, targetCoord));
  }

  const endpointGapM = segments.length > 0 ? segments[0].gapBeforeM : 0.0;
  const maxConnectionGapM =
    segments.length > 1 ? round1(Math.max(...segments.slice(1).map((s) => s.gapBeforeM))) : 0.0;

  const launchOff = Math.max(0, Number(launchOffset) || 0);
  const useOneWay = timeMode === 'oneway';
  const sorEvents = Array.isArray(sorData?.events) ? sorData.events : [];

  const events = sorEvents.map((ev, idx) => {
    const rawDist = useOneWay
      ? Number(ev.distanceMetersOneWay ?? ev.distanceMeters * 2)
      : Number(ev.distanceMeters);
    const netDist = rawDist - launchOff;
    let position = null;
    let remainingM = null;
    let outOfRangeNote = '';

    if (netDist < 0) {
      outOfRangeNote = `Masih di Launch Cable (${netDist.toFixed(1)} m)`;
    } else if (netDist <= totalCableLengthM) {
      position = locateOpticalDistance(segments, netDist);
      remainingM = round1(totalCableLengthM - netDist);
    } else {
      outOfRangeNote = `Di luar path (+${(netDist - totalCableLengthM).toFixed(1)} m)`;
    }

    const matchedSeg =
      position && position.segmentIndex != null ? segments[position.segmentIndex] : null;

    return {
      ...ev,
      idx,
      activeDistanceMeters: round2(rawDist),
      netOtdrMeters: round1(netDist),
      routePosition: position?.point
        ? { lat: round6(position.point.lat), lon: round6(position.point.lon) }
        : null,
      routeCable: position?.cableName ?? null,
      routePathIndex: matchedSeg ? matchedSeg.pathIndex : null,
      matchedSlack: position?.matchedSlack ?? null,
      remainingM,
      outOfRangeNote,
    };
  });

  const usedCableIds = new Set(segments.map((s) => s.cableId));

  return {
    cableCount: usedCableIds.size,
    pathCount: segments.length,
    segments,
    mapSlacks,
    mapJointClosures,
    endpoint: { ...endpoint, type: endpointType },
    endpointGapM,
    target: target ? { ...target, type: targetType } : null,
    targetGapM,
    routeLengthM,
    slackCount: mapSlacks.length,
    slackSpareM,
    extraSpareM,
    totalCableLengthM,
    maxConnectionGapM,
    events,
  };
}

module.exports = {
  loadFaultCheckNetwork,
  buildSegments,
  analyzeFaultCheck,
};
