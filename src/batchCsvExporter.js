const { parseKmzBuffer } = require('./kmzParser');
const { distMeters, pointToLineProj } = require('./geo');
const { segmentToSegmentClosest } = require('./oltFdtCalculator');

/**
 * Extract cable type / core count from cable name (e.g. "-024-" -> "24C", "-036-" -> "36C").
 */
function extractCableType(cableName, cableKind) {
  const name = (cableName || '').trim();
  const coreMatch =
    name.match(/[-_\s](0?\d{2,3})[-_\s]S\d+/i) ||
    name.match(/(\d{2,3})\s*C\b/i) ||
    name.match(/[-_\s](012|024|036|048|072|096|144|288)[-_\s]/i);

  if (coreMatch) {
    const cores = parseInt(coreMatch[1], 10);
    return cableKind === 'feeder' ? `Feeder ${cores}C` : `ADSS ${cores}C`;
  }
  return cableKind === 'feeder' ? 'Feeder' : 'ADSS';
}

/**
 * Resolve the single FDT object matching a cable by name/line, or nearest fallback.
 */
function resolveCableFdtObj(cable, fdts) {
  if (!fdts || fdts.length === 0) return null;
  if (fdts.length === 1) return fdts[0];

  const upperCab = (cable.name || '').toUpperCase();
  const upperLine = (cable.line || '').toUpperCase();
  const sortedFdts = [...fdts].sort((a, b) => b.name.length - a.name.length);
  for (const f of sortedFdts) {
    const fn = f.name.toUpperCase();
    if (upperCab.includes(fn) || (upperLine && upperLine !== 'MAIN' && upperLine.includes(fn))) {
      return f;
    }
  }
  // Geometric fallback: FDT closest to this cable
  let bestFdt = null;
  let bestDist = Infinity;
  for (const f of fdts) {
    const d = pointToLineProj(f.coord, cable.pts).dist;
    if (d < bestDist) {
      bestDist = d;
      bestFdt = f;
    }
  }
  return bestFdt;
}

/**
 * Match a cable to its FDT name by prefix, or fallback to the single FDT in cluster.
 */
function matchCableFdt(cableName, fdts) {
  if (!fdts || fdts.length === 0) return '-';
  const upperCab = (cableName || '').toUpperCase();
  const sortedFdts = [...fdts].sort((a, b) => b.name.length - a.name.length);
  for (const f of sortedFdts) {
    if (upperCab.includes(f.name.toUpperCase())) {
      return f.name;
    }
  }
  if (fdts.length === 1) return fdts[0].name;
  return fdts.map((f) => f.name).join(' / ');
}

function csvEscape(val) {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function extractSegmentName(cableName, lineFolder, idx) {
  if (lineFolder && lineFolder !== 'MAIN') return lineFolder;
  const m = (cableName || '').match(/[-_\s](S\d{1,3})[-_\s]/i) || (cableName || '').match(/\b(S\d{1,3})\b/i);
  if (m) return m[1].toUpperCase();
  return `Segment ${idx + 1}`;
}

/**
 * Assign each FAT to its corresponding cable index (by folder/name first, else nearest cable).
 */
function assignFatsToCables(cables, fats) {
  const assignments = new Array(fats.length).fill(-1);
  if (cables.length === 0 || fats.length === 0) return assignments;

  const cablesByLine = {};
  cables.forEach((c, idx) => {
    cablesByLine[c.line] = cablesByLine[c.line] || [];
    cablesByLine[c.line].push(idx);
  });

  fats.forEach((fat, fIdx) => {
    let matchedIdx = -1;

    // 1. Exact single-cable line folder match (not MAIN)
    if (fat.line && fat.line !== 'MAIN' && cablesByLine[fat.line]?.length === 1) {
      matchedIdx = cablesByLine[fat.line][0];
    }

    // 2. Match by FDT + Segment code in FAT name vs Cable name
    if (matchedIdx === -1 && fat.name) {
      const upperFat = fat.name.toUpperCase();
      const segMatch = upperFat.match(/[-_](S\d{1,3})[-_]/);
      if (segMatch) {
        const segCode = segMatch[1];
        const fdtPrefix = upperFat.split(segMatch[0])[0];
        matchedIdx = cables.findIndex((c) => {
          const uc = (c.name || '').toUpperCase();
          return uc.includes(segCode) && (!fdtPrefix || uc.includes(fdtPrefix));
        });
      }
    }

    // 3. Geometric nearest cable fallback
    if (matchedIdx === -1) {
      let bestDist = 1e9;
      for (let i = 0; i < cables.length; i++) {
        const d = pointToLineProj(fat.coord, cables[i].pts).dist;
        if (d < bestDist) {
          bestDist = d;
          matchedIdx = i;
        }
      }
    }

    assignments[fIdx] = matchedIdx;
  });

  return assignments;
}

/**
 * Count FATs per cable using shared assignment logic.
 */
function countFatsPerCable(cables, fats) {
  const counts = new Array(cables.length).fill(0);
  const assignments = assignFatsToCables(cables, fats);
  for (const idx of assignments) {
    if (idx !== -1) counts[idx] += 1;
  }
  return counts;
}

function buildChainages(pts) {
  const ch = [0];
  for (let i = 1; i < pts.length; i++) {
    ch.push(ch[i - 1] + distMeters(pts[i - 1], pts[i]));
  }
  return ch;
}

function findCableContacts(ptsA, chA, ptsB, chB, toleranceMeters) {
  const raw = [];
  for (let i = 0; i < ptsA.length - 1; i++) {
    const segLenA = chA[i + 1] - chA[i];
    for (let j = 0; j < ptsB.length - 1; j++) {
      const res = segmentToSegmentClosest(ptsA[i], ptsA[i + 1], ptsB[j], ptsB[j + 1]);
      if (res.dist <= toleranceMeters) {
        const segLenB = chB[j + 1] - chB[j];
        raw.push({
          chA: chA[i] + res.u * segLenA,
          chB: chB[j] + res.v * segLenB,
          dist: res.dist,
        });
      }
    }
  }
  if (raw.length === 0) return [];
  raw.sort((a, b) => a.dist - b.dist);
  const clustered = [];
  for (const c of raw) {
    if (!clustered.some((k) => Math.abs(k.chA - c.chA) <= 20 && Math.abs(k.chB - c.chB) <= 20)) {
      clustered.push(c);
    }
  }
  return clustered;
}

function runCableDijkstra(adj, nodeCount, startNodeIds) {
  const dist = new Float64Array(nodeCount).fill(Infinity);
  const prevNode = new Int32Array(nodeCount).fill(-1);
  const prevEdge = new Array(nodeCount).fill(null);
  const visited = new Uint8Array(nodeCount);

  for (const sId of startNodeIds) {
    dist[sId] = 0;
  }

  for (let step = 0; step < nodeCount; step++) {
    let u = -1;
    let bestD = Infinity;
    for (let i = 0; i < nodeCount; i++) {
      if (!visited[i] && dist[i] < bestD) {
        bestD = dist[i];
        u = i;
      }
    }
    if (u === -1) break;
    visited[u] = 1;
    for (const e of adj[u]) {
      const nd = dist[u] + e.weight;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        prevNode[e.to] = u;
        prevEdge[e.to] = e;
      }
    }
  }
  return { dist, prevNode, prevEdge };
}

/**
 * Solve shortest cable-route distance from a given FDT to a set of FATs across a subset of cables.
 */
function solveFdtToFatsOnCables(fdtObj, cableList, fatItems, toleranceMeters = 25.0, fdtSnapMax = 60.0) {
  if (!fdtObj || cableList.length === 0 || fatItems.length === 0) return null;

  const cabLocalMap = new Map();
  const chainagesList = cableList.map((c, lIdx) => {
    cabLocalMap.set(c.idx, lIdx);
    return buildChainages(c.pts);
  });

  const splitSets = chainagesList.map((ch) => [0, ch[ch.length - 1]]);

  // Cable-to-cable intersections
  const intersections = [];
  for (let i = 0; i < cableList.length; i++) {
    for (let j = i + 1; j < cableList.length; j++) {
      const contacts = findCableContacts(
        cableList[i].pts,
        chainagesList[i],
        cableList[j].pts,
        chainagesList[j],
        toleranceMeters
      );
      for (const ct of contacts) {
        splitSets[i].push(ct.chA);
        splitSets[j].push(ct.chB);
        intersections.push({ lIdxA: i, lIdxB: j, chA: ct.chA, chB: ct.chB });
      }
    }
  }

  // Project FDT onto cables
  const fdtMatches = [];
  let bestFdtMatch = null;
  cableList.forEach((c, lIdx) => {
    const pr = pointToLineProj(fdtObj.coord, c.pts);
    const m = { lIdx, chainage: pr.chainage, dist: pr.dist };
    if (!bestFdtMatch || pr.dist < bestFdtMatch.dist) bestFdtMatch = m;
    if (pr.dist <= fdtSnapMax) fdtMatches.push(m);
  });
  if (fdtMatches.length === 0) return null;

  // Keep FDT matches close to the nearest cable (handles FDT sitting right at start of multiple lines)
  const minFdtDist = Math.min(...fdtMatches.map((m) => m.dist));
  const keptFdtMatches = fdtMatches.filter((m) => m.dist <= Math.min(fdtSnapMax, minFdtDist + 25.0));
  for (const m of keptFdtMatches) {
    splitSets[m.lIdx].push(m.chainage);
  }

  // Project FATs onto their assigned cables
  const fatProjs = fatItems.map((item) => {
    const lIdx = cabLocalMap.get(item.cabIdx);
    if (lIdx === undefined) return null;
    const pr = pointToLineProj(item.fat.coord, cableList[lIdx].pts);
    splitSets[lIdx].push(pr.chainage);
    return { lIdx, chainage: pr.chainage, dist: pr.dist };
  });

  // Build graph nodes and edges
  const cableNodes = [];
  const nodeMeta = [];
  const adj = [];

  function addNode(lIdx, ch) {
    const id = nodeMeta.length;
    nodeMeta.push({ lIdx, ch });
    adj.push([]);
    return id;
  }

  function findNode(lIdx, targetCh) {
    const arr = cableNodes[lIdx];
    let bestId = arr[0].nodeId;
    let bestDiff = Infinity;
    for (const item of arr) {
      const diff = Math.abs(item.ch - targetCh);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestId = item.nodeId;
      }
    }
    return bestId;
  }

  for (let lIdx = 0; lIdx < cableList.length; lIdx++) {
    const sorted = splitSets[lIdx].sort((a, b) => a - b);
    const dedup = [];
    for (const ch of sorted) {
      if (dedup.length === 0 || ch - dedup[dedup.length - 1] > 0.1) dedup.push(ch);
    }
    const nodes = dedup.map((ch) => ({ ch, nodeId: addNode(lIdx, ch) }));
    cableNodes.push(nodes);
    for (let k = 0; k < nodes.length - 1; k++) {
      const u = nodes[k].nodeId;
      const v = nodes[k + 1].nodeId;
      const w = nodes[k + 1].ch - nodes[k].ch;
      adj[u].push({ to: v, weight: w, kind: 'cable', lIdx });
      adj[v].push({ to: u, weight: w, kind: 'cable', lIdx });
    }
  }

  for (const ix of intersections) {
    const u = findNode(ix.lIdxA, ix.chA);
    const v = findNode(ix.lIdxB, ix.chB);
    adj[u].push({ to: v, weight: 0, kind: 'junction' });
    adj[v].push({ to: u, weight: 0, kind: 'junction' });
  }

  const startNodes = keptFdtMatches.map((m) => findNode(m.lIdx, m.chainage));
  const dRes = runCableDijkstra(adj, nodeMeta.length, startNodes);

  const solved = new Map();
  fatItems.forEach((item, idx) => {
    const fp = fatProjs[idx];
    if (!fp) return;
    const targetNodeId = findNode(fp.lIdx, fp.chainage);
    const distVal = dRes.dist[targetNodeId];
    if (!Number.isFinite(distVal)) return;

    // Reconstruct per-segment route breakdown
    const edgeChain = [];
    let cur = targetNodeId;
    while (dRes.prevNode[cur] !== -1) {
      edgeChain.push(dRes.prevEdge[cur]);
      cur = dRes.prevNode[cur];
    }
    edgeChain.reverse();

    const steps = [];
    for (const edge of edgeChain) {
      if (edge.kind !== 'cable') continue;
      const cab = cableList[edge.lIdx];
      const last = steps[steps.length - 1];
      if (last && last.cabIdx === cab.idx) {
        last.meters += edge.weight;
      } else {
        steps.push({
          cabIdx: cab.idx,
          segmentName: cab.segmentName,
          cableName: cab.name,
          meters: edge.weight,
        });
      }
    }

    const routeSummary =
      steps.length > 0
        ? steps.map((s) => `${s.segmentName} (${Math.round(s.meters * 10) / 10} m)`).join(' → ')
        : `${cableList[fp.lIdx].segmentName} (0 m)`;

    solved.set(item.fatIdx, {
      distanceMeters: Math.round(distVal * 10) / 10,
      fdtSnapMeters: Math.round(minFdtDist * 10) / 10,
      fatSnapMeters: Math.round(fp.dist * 10) / 10,
      connected: true,
      routeSummary,
    });
  });

  return solved;
}

/**
 * Compute FDT -> FAT cable route distances for every FAT in a parsed KMZ cluster.
 */
function computeFdtToFatDistances(kmz, filename, cableEntries) {
  const fats = kmz.fats || [];
  const cables = kmz.cables || [];
  const fdts = kmz.fdts || [];
  if (fats.length === 0) return [];

  const indexedCables = cables.map((c, idx) => ({
    ...c,
    idx,
    segmentName: cableEntries[idx]?.line || extractSegmentName(c.name, c.line, idx),
    cableType: cableEntries[idx]?.cableType || extractCableType(c.name, c.cableKind),
    fdtObj: resolveCableFdtObj(c, fdts),
    fdtId: cableEntries[idx]?.fdtId || '-',
  }));

  const fatAssignments = assignFatsToCables(cables, fats);

  // Group FAT items by their resolved FDT object
  const itemsByFdt = new Map();
  const fatItemsAll = fats.map((fat, fatIdx) => {
    const cabIdx = fatAssignments[fatIdx];
    const cab = cabIdx >= 0 ? indexedCables[cabIdx] : null;
    const fdtObj = cab?.fdtObj || resolveCableFdtObj({ name: fat.name, line: fat.line, pts: [fat.coord, fat.coord] }, fdts);
    const item = { fatIdx, fat, cabIdx, cab, fdtObj };
    const fKey = fdtObj ? fdtObj.name : '__NO_FDT__';
    if (!itemsByFdt.has(fKey)) itemsByFdt.set(fKey, { fdtObj, items: [] });
    itemsByFdt.get(fKey).items.push(item);
    return item;
  });

  const solvedByFatIdx = new Map();

  // Pass 1: Solve within each FDT's own cable subset (prevents accidental cross-FDT shortcuts)
  for (const [fKey, group] of itemsByFdt.entries()) {
    if (!group.fdtObj) continue;
    const fdtCables = indexedCables.filter(
      (c) => (c.fdtObj && c.fdtObj.name === fKey) || indexedCables.length === 1
    );
    const solved = solveFdtToFatsOnCables(group.fdtObj, fdtCables, group.items, 25.0, 60.0);
    if (solved) {
      for (const [fatIdx, res] of solved.entries()) {
        solvedByFatIdx.set(fatIdx, res);
      }
    }
  }

  // Pass 2: For any FAT not solved in Pass 1 (e.g. cable bridges across cluster or FDT gap > 60m), try cluster-wide graph
  const unsolvedByFdt = new Map();
  for (const item of fatItemsAll) {
    if (solvedByFatIdx.has(item.fatIdx) || !item.fdtObj) continue;
    const fKey = item.fdtObj.name;
    if (!unsolvedByFdt.has(fKey)) unsolvedByFdt.set(fKey, { fdtObj: item.fdtObj, items: [] });
    unsolvedByFdt.get(fKey).items.push(item);
  }
  for (const [, group] of unsolvedByFdt.entries()) {
    const solved = solveFdtToFatsOnCables(group.fdtObj, indexedCables, group.items, 35.0, 120.0);
    if (solved) {
      for (const [fatIdx, res] of solved.entries()) {
        solvedByFatIdx.set(fatIdx, res);
      }
    }
  }

  // Build final rows with geometric fallback if a line is totally disconnected from FDT
  const FAT_CABLE_EXTRA_METERS = 20;
  const out = fatItemsAll.map((item) => {
    const { fatIdx, fat, cab, fdtObj } = item;
    const res = solvedByFatIdx.get(fatIdx);
    const fdtName = fdtObj?.name || cab?.fdtId || '-';

    if (res) {
      const routeDist = Math.round(res.distanceMeters * 10) / 10;
      const totalDist = Math.round((routeDist + FAT_CABLE_EXTRA_METERS) * 10) / 10;
      return {
        filename,
        clusterName: kmz.clusterTitle,
        fdtId: fdtName,
        fatId: fat.name || `FAT ${fatIdx + 1}`,
        line: cab?.segmentName || fat.line || '-',
        cableName: cab?.name || '-',
        cableType: cab?.cableType || '-',
        routeDistanceMeters: routeDist,
        extraMeters: FAT_CABLE_EXTRA_METERS,
        distanceMeters: totalDist,
        connected: true,
        fdtSnapMeters: res.fdtSnapMeters,
        fatSnapMeters: res.fatSnapMeters,
        routeSummary: res.routeSummary,
      };
    }

    // Disconnected fallback: measure along matched cable from the end nearest to FDT (or FDT projection)
    let fallbackDist = 0;
    let fdtSnap = null;
    let fatSnap = null;
    if (cab && cab.pts && cab.pts.length >= 2) {
      const ch = buildChainages(cab.pts);
      const totalLen = ch[ch.length - 1];
      const fatProj = pointToLineProj(fat.coord, cab.pts);
      fatSnap = Math.round(fatProj.dist * 10) / 10;
      if (fdtObj) {
        const fdtProj = pointToLineProj(fdtObj.coord, cab.pts);
        fdtSnap = Math.round(fdtProj.dist * 10) / 10;
        if (fdtProj.dist <= 150) {
          fallbackDist = Math.abs(fatProj.chainage - fdtProj.chainage);
        } else {
          const dStart = distMeters(fdtObj.coord, cab.pts[0]);
          const dEnd = distMeters(fdtObj.coord, cab.pts[cab.pts.length - 1]);
          fallbackDist = dStart <= dEnd ? fatProj.chainage : totalLen - fatProj.chainage;
        }
      } else {
        fallbackDist = fatProj.chainage;
      }
    } else if (fdtObj) {
      fallbackDist = distMeters(fdtObj.coord, fat.coord);
    }

    const routeDist = Math.round(fallbackDist * 10) / 10;
    const totalDist = Math.round((routeDist + FAT_CABLE_EXTRA_METERS) * 10) / 10;
    return {
      filename,
      clusterName: kmz.clusterTitle,
      fdtId: fdtName,
      fatId: fat.name || `FAT ${fatIdx + 1}`,
      line: cab?.segmentName || fat.line || '-',
      cableName: cab?.name || '-',
      cableType: cab?.cableType || '-',
      routeDistanceMeters: routeDist,
      extraMeters: FAT_CABLE_EXTRA_METERS,
      distanceMeters: totalDist,
      connected: false,
      fdtSnapMeters: fdtSnap,
      fatSnapMeters: fatSnap,
      routeSummary: cab ? `${cab.segmentName} (terputus dari FDT)` : 'Tidak ada jalur kabel',
    };
  });

  out.sort((a, b) => {
    const c1 = a.fdtId.localeCompare(b.fdtId);
    if (c1 !== 0) return c1;
    const c2 = a.line.localeCompare(b.line);
    if (c2 !== 0) return c2;
    return a.distanceMeters - b.distanceMeters;
  });

  return out;
}

/**
 * Process multiple KMZ/KML files into a unified batch summary and CSV buffer.
 */
async function processBatchKmzToCsv(files) {
  const rows = [];
  const fatRows = [];
  const clusterSummaries = [];

  for (const file of files) {
    const kmz = await parseKmzBuffer(file.buffer, file.originalname);

    const totalPoles = kmz.poles.length;
    const newPoles = kmz.poles.filter((p) => p.isNew).length;
    const existingPoles = totalPoles - newPoles;
    const np7m2 = kmz.poles.filter((p) => p.label === 'NP7m2').length;
    const np7m3 = kmz.poles.filter((p) => p.label === 'NP7m3').length;
    const np7m4 = kmz.poles.filter((p) => p.label === 'NP7m4').length;
    const np9m4 = kmz.poles.filter((p) => p.label === 'NP9m4').length;
    const fdtCount = kmz.fdts.length;

    const fatCounts = countFatsPerCable(kmz.cables, kmz.fats);
    const cableEntries = kmz.cables.map((c, idx) => {
      const fdtId = matchCableFdt(c.name, kmz.fdts);
      const cableType = extractCableType(c.name, c.cableKind);
      const segmentName = extractSegmentName(c.name, c.line, idx);

      return {
        fdtId,
        line: segmentName,
        cableName: c.name,
        cableType,
        length2D: c.length2D,
        nominalLength: c.nominalLength,
        fatCount: fatCounts[idx],
      };
    });

    // Count how many lines belong to each FDT
    const linesPerFdt = {};
    for (const ce of cableEntries) {
      linesPerFdt[ce.fdtId] = (linesPerFdt[ce.fdtId] || 0) + 1;
    }

    clusterSummaries.push({
      filename: file.originalname,
      clusterName: kmz.clusterTitle,
      totalPoles,
      newPoles,
      existingPoles,
      fdtCount,
      totalLines: cableEntries.length,
      totalFats: kmz.fats.length,
    });

    if (cableEntries.length === 0) {
      rows.push({
        filename: file.originalname,
        clusterName: kmz.clusterTitle,
        totalPoles,
        newPoles,
        np7m2,
        np7m3,
        np7m4,
        np9m4,
        existingPoles,
        fdtCount,
        fdtId: kmz.fdts.map((f) => f.name).join(' / ') || '-',
        linesInFdt: 0,
        line: '-',
        cableName: '-',
        cableType: '-',
        length2D: 0,
        fatCount: kmz.fats.length,
      });
    } else {
      for (const ce of cableEntries) {
        rows.push({
          filename: file.originalname,
          clusterName: kmz.clusterTitle,
          totalPoles,
          newPoles,
          np7m2,
          np7m3,
          np7m4,
          np9m4,
          existingPoles,
          fdtCount,
          fdtId: ce.fdtId,
          linesInFdt: linesPerFdt[ce.fdtId] || 1,
          line: ce.line,
          cableName: ce.cableName,
          cableType: ce.cableType,
          length2D: ce.length2D,
          fatCount: ce.fatCount,
        });
      }
    }

    const clusterFatRows = computeFdtToFatDistances(kmz, file.originalname, cableEntries);
    fatRows.push(...clusterFatRows);
  }

  const headers = [
    'FILE KMZ',
    'NAMA CLUSTER',
    'TOTAL POLE',
    'NEW POLE',
    'NP 7-2.5"',
    'NP 7-3"',
    'NP 7-4"',
    'NP 9-4"',
    'EXISTING POLE',
    'JUMLAH FDT',
    'FDT ID',
    'JUMLAH SEGMENT/LINE PER FDT',
    'SEGMENT / LINE',
    'NAMA KABEL',
    'JENIS KABEL',
    'PANJANG RUTE (m)',
    'JUMLAH FAT PER SEGMENT/LINE',
  ];

  const csvLines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    csvLines.push(
      [
        r.filename,
        r.clusterName,
        r.totalPoles,
        r.newPoles,
        r.np7m2,
        r.np7m3,
        r.np7m4,
        r.np9m4,
        r.existingPoles,
        r.fdtCount,
        r.fdtId,
        r.linesInFdt,
        r.line,
        r.cableName,
        r.cableType,
        r.length2D,
        r.fatCount,
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  // Add UTF-8 BOM so Excel opens Indonesian characters/headers cleanly
  const csvBuffer = Buffer.from('\uFEFF' + csvLines.join('\r\n'), 'utf8');

  const fatHeaders = [
    'FILE KMZ',
    'NAMA CLUSTER',
    'FDT ID',
    'FAT ID',
    'SEGMENT / LINE',
    'NAMA KABEL',
    'JENIS KABEL',
    'JARAK JALUR (m)',
    'TAMBAHAN KABEL FAT (m)',
    'JARAK FDT KE FAT +20m (m)',
    'STATUS',
    'RUTE KABEL',
    'SNAP FDT (m)',
    'SNAP FAT (m)',
  ];

  const fatCsvLines = [fatHeaders.map(csvEscape).join(',')];
  for (const r of fatRows) {
    fatCsvLines.push(
      [
        r.filename,
        r.clusterName,
        r.fdtId,
        r.fatId,
        r.line,
        r.cableName,
        r.cableType,
        r.routeDistanceMeters ?? r.distanceMeters,
        r.extraMeters ?? 20,
        r.distanceMeters,
        r.connected ? 'TERHUBUNG' : 'ESTIMASI',
        r.routeSummary,
        r.fdtSnapMeters ?? '',
        r.fatSnapMeters ?? '',
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  const fatCsvBuffer = Buffer.from('\uFEFF' + fatCsvLines.join('\r\n'), 'utf8');
  return { clusterSummaries, rows, fatRows, csvBuffer, fatCsvBuffer };
}

module.exports = { processBatchKmzToCsv, computeFdtToFatDistances };
